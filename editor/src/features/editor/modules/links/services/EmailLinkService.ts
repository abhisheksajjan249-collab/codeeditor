/**
 * --------------------------------------------------------
 * Module: Links
 * Feature: Email Link Service
 * Description:
 * Manages email link creation, mailto URL composition, email client launching,
 * and pure client-side PDF document generation using jsPDF & native SVG canvas rendering.
 * NO window.print() or browser print dialog is called!
 * --------------------------------------------------------
 */

import { env } from '@/app/config/env';
import { getAuthHeaders } from '@/shared/api/axios';
import type { EmailLinkData } from '../types';
import { buildMailtoUri } from '../utils/emailParser';
import { createHyperlinkHtml } from '../utils/parseHyperlink';
import { collectAllPagesStructuredText } from '../../../utils/exportSnapshotUtil';
import { DEFAULT_PAPER_SIZE, pxToPt } from '../../../utils/documentLayoutConfig';

/**
 * Pure math fallback converter for oklch(L C H / A) -> sRGB HEX / RGBA.
 */
function parseOklchToRgbMath(oklchStr: string): string {
  try {
    const match = oklchStr.match(/oklch\(\s*([\d.%]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.%]+))?\s*\)/i);
    if (!match) return '#2563eb';

    let l = parseFloat(match[1]);
    if (match[1].endsWith('%')) l /= 100;
    const c = parseFloat(match[2]);
    const h = parseFloat(match[3]);
    let a = match[4] !== undefined ? parseFloat(match[4]) : 1;
    if (match[4] && match[4].endsWith('%')) a /= 100;

    // OKLCH -> OKLAB
    const rad = (h * Math.PI) / 180;
    const aLab = c * Math.cos(rad);
    const bLab = c * Math.sin(rad);

    // OKLAB -> Linear sRGB
    const l_ = l + 0.3963377774 * aLab + 0.2158037573 * bLab;
    const m_ = l - 0.1055613458 * aLab - 0.0638541728 * bLab;
    const s_ = l - 0.0894841775 * aLab - 1.291485548 * bLab;

    const lRgb = l_ * l_ * l_;
    const mRgb = m_ * m_ * m_;
    const sRgb = s_ * s_ * s_;

    const rLinear = +4.0767416621 * lRgb - 3.3077115913 * mRgb + 0.2309699292 * sRgb;
    const gLinear = -1.2684380046 * lRgb + 2.6097574011 * mRgb - 0.3413193965 * sRgb;
    const bLinear = -0.0041960863 * lRgb - 0.7034186147 * mRgb + 1.707614701 * sRgb;

    // Linear sRGB -> Gamma sRGB
    const gammaCorrect = (val: number) => {
      const clamped = Math.max(0, Math.min(1, val));
      return clamped <= 0.0031308
        ? Math.round(clamped * 12.92 * 255)
        : Math.round((1.055 * Math.pow(clamped, 1 / 2.4) - 0.055) * 255);
    };

    const r = gammaCorrect(rLinear);
    const g = gammaCorrect(gLinear);
    const b = gammaCorrect(bLinear);

    if (a < 1) {
      return `rgba(${r}, ${g}, ${b}, ${a.toFixed(2)})`;
    }
    return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
  } catch {
    return '#2563eb';
  }
}

/**
 * Converts any unsupported CSS color string (oklch, lab, lch, color) to a PDF-safe RGB/HEX string.
 */
export function convertCssColorToRgb(colorStr: string): string {
  if (!colorStr || typeof colorStr !== 'string') return colorStr;

  const unsupportedRegex = /(?:oklch|lab|lch|color)\([^)]+\)/gi;
  if (!unsupportedRegex.test(colorStr)) {
    return colorStr;
  }

  let ctx: CanvasRenderingContext2D | null = null;
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    ctx = canvas.getContext('2d');
  }

  const replaced = colorStr.replace(unsupportedRegex, (match) => {
    if (ctx) {
      try {
        ctx.fillStyle = '#000000';
        ctx.fillStyle = match;
        const resolved = ctx.fillStyle;
        if (resolved && (resolved !== '#000000' || match.includes('0 0 0') || match.includes('0% 0% 0%'))) {
          return resolved;
        }
      } catch {
        // ignore fallback
      }
    }
    return parseOklchToRgbMath(match);
  });

  return replaced;
}

export class EmailLinkService {
  /**
   * Inserts an email hyperlink at the cursor position.
   */
  insertEmailLink(
    editor: HTMLElement | null,
    data: EmailLinkData,
    savedRange?: Range | null
  ): boolean {
    if (!editor || !data.to.trim()) return false;

    const mailtoUri = buildMailtoUri(data);
    const displayText = data.displayText || data.to;

    const html = createHyperlinkHtml({
      url: mailtoUri,
      displayText,
      tooltip: `Send email to ${data.to}`,
      openInNewTab: false,
      type: 'email',
    });

    editor.focus();

    if (savedRange) {
      const sel = window.getSelection();
      if (sel) {
        sel.removeAllRanges();
        sel.addRange(savedRange);
      }
    }

    document.execCommand('insertHTML', false, html);
    return true;
  }

  /**
   * Opens the system mail client with prefilled fields.
   */
  openMailClient(data: EmailLinkData): void {
    const uri = buildMailtoUri(data);
    window.location.href = uri;
  }

  /**
   * Extracts plain text content from all active document pages in the DOM.
   */
  extractDocumentText(pageHtmlMap?: Record<string, string>): string {
    const structured = collectAllPagesStructuredText(
      pageHtmlMap
        ? ({
            title: 'Document',
            pages: Object.keys(pageHtmlMap).map((id) => ({ id, sectionId: 's1' })),
            sections: [],
            pageHtml: pageHtmlMap,
          } as any)
        : undefined
    );

    const pageTexts = structured.pages
      .map((p) => p.blocks.join('\n'))
      .filter(Boolean);

    if (pageTexts.length > 0) {
      return pageTexts.join('\n\n---\n\n');
    }

    return '';
  }

  /**
   * Generates a multi-page genuine PDF Blob from all live editor pages
   * using a standards-compliant client-side PDF generator without external dependencies.
   */
  async generatePdfBlob(documentTitle = 'Document'): Promise<Blob> {
    const structured = collectAllPagesStructuredText();
    const cleanTitle = (documentTitle || structured.title || 'Document').replace(/[^\x20-\x7E]/g, '') || 'Document';

    const sanitizePdfText = (s: string) =>
      s.replace(/[^\x20-\x7E]/g, ' ').replace(/[()\\]/g, '\\$&');

    // Derive physical paper size and margins from live section DOM or shared defaults
    const liveSections =
      typeof document !== 'undefined'
        ? Array.from(document.querySelectorAll<HTMLElement>('section[data-page-id]'))
        : [];
    const firstSecEl = liveSections[0];
    const firstW = firstSecEl
      ? Number.parseFloat(firstSecEl.style.width) || firstSecEl.offsetWidth || DEFAULT_PAPER_SIZE.width
      : DEFAULT_PAPER_SIZE.width;
    const firstH = firstSecEl
      ? Number.parseFloat(firstSecEl.style.height) || firstSecEl.offsetHeight || DEFAULT_PAPER_SIZE.height
      : DEFAULT_PAPER_SIZE.height;
    const pageWidthPt = Math.round(pxToPt(firstW));
    const pageHeightPt = Math.round(pxToPt(firstH));
    const leftMarginPt = 72; // 1 inch (96px)
    const topStartY = pageHeightPt - 72;
    const maxCharsPerLine = Math.max(48, Math.round((pageWidthPt - leftMarginPt * 2) / 5.4));
    const maxLinesPerPage = Math.max(28, Math.floor((pageHeightPt - 144) / 14));

    const wrapLine = (text: string, maxChars = maxCharsPerLine): string[] => {
      const clean = sanitizePdfText(text.trim());
      if (!clean) return [];
      const words = clean.split(/\s+/);
      const wrapped: string[] = [];
      let current = '';
      for (const word of words) {
        if (!current) {
          current = word;
        } else if (current.length + 1 + word.length <= maxChars) {
          current += ` ${word}`;
        } else {
          wrapped.push(current);
          current = word;
        }
      }
      if (current) wrapped.push(current);
      return wrapped;
    };

    // Paginate live document pages (respecting logical page boundaries and overflowing cleanly onto continuation pages)
    const pdfPageStreams: Array<{ stream: string; widthPt: number; heightPt: number }> = [];

    const sourcePages =
      structured.pages.length > 0 ? structured.pages : [{ pageNumber: 1, blocks: ['(Empty Document)'] }];

    sourcePages.forEach((srcPage, pageIdx) => {
      const secEl = liveSections[pageIdx];
      const wPx = secEl
        ? Number.parseFloat(secEl.style.width) || secEl.offsetWidth || firstW
        : firstW;
      const hPx = secEl
        ? Number.parseFloat(secEl.style.height) || secEl.offsetHeight || firstH
        : firstH;
      const pW = Math.round(pxToPt(wPx));
      const pH = Math.round(pxToPt(hPx));
      const pMaxChars = Math.max(48, Math.round((pW - leftMarginPt * 2) / 5.4));
      const pMaxLines = Math.max(24, Math.floor((pH - 144) / 14));
      const pStartY = pH - 72;

      const wrappedLines: string[] = [];
      srcPage.blocks.forEach((block) => {
        wrappedLines.push(...wrapLine(block, pMaxChars));
      });
      if (wrappedLines.length === 0) {
        wrappedLines.push(' ');
      }

      for (let i = 0; i < wrappedLines.length; i += pMaxLines) {
        const chunk = wrappedLines.slice(i, i + pMaxLines);
        const cmds: string[] = ['BT'];
        if (pageIdx === 0 && i === 0) {
          cmds.push('/F1 15 Tf', `${leftMarginPt} ${pStartY} Td`, `(${sanitizePdfText(cleanTitle)}) Tj`, '/F1 10.5 Tf', '0 -24 Td');
        } else {
          cmds.push('/F1 10.5 Tf', `${leftMarginPt} ${pStartY} Td`);
        }
        chunk.forEach((line, lineIdx) => {
          cmds.push(`(${line}) Tj`);
          if (lineIdx < chunk.length - 1) {
            cmds.push('0 -14 Td');
          }
        });
        cmds.push('ET');
        pdfPageStreams.push({ stream: cmds.join('\n'), widthPt: pW, heightPt: pH });
      }
    });

    if (pdfPageStreams.length === 0) {
      pdfPageStreams.push({
        stream: `BT\n/F1 15 Tf\n${leftMarginPt} ${topStartY} Td\n(${sanitizePdfText(cleanTitle)}) Tj\nET`,
        widthPt: pageWidthPt,
        heightPt: pageHeightPt,
      });
    }

    // Object numbering:
    // 1: Catalog, 2: Pages, 3: Font Helvetica
    // For each page i (0..N-1): pageObjId = 4 + i*2, contentObjId = 5 + i*2
    const pageCount = pdfPageStreams.length;
    const pageRefs = Array.from({ length: pageCount }, (_, i) => `${4 + i * 2} 0 R`).join(' ');
    const objects: string[] = [
      '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj',
      `2 0 obj\n<< /Type /Pages /Kids [${pageRefs}] /Count ${pageCount} >>\nendobj`,
      '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj',
    ];

    pdfPageStreams.forEach(({ stream: streamText, widthPt, heightPt }, i) => {
      const pageObjId = 4 + i * 2;
      const contentObjId = 5 + i * 2;
      const streamLength = new TextEncoder().encode(streamText).length;
      objects.push(
        `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${widthPt} ${heightPt}] /Contents ${contentObjId} 0 R /Resources << /Font << /F1 3 0 R >> >> >>\nendobj`,
        `${contentObjId} 0 obj\n<< /Length ${streamLength} >>\nstream\n${streamText}\nendstream\nendobj`
      );
    });

    const totalObjs = objects.length + 1;
    let xref = `xref\n0 ${totalObjs}\n0000000000 65535 f \n`;
    let body = '%PDF-1.4\n';
    let offset = body.length;

    for (const obj of objects) {
      const padded = ('0000000000' + offset).slice(-10);
      xref += `${padded} 00000 n \n`;
      body += `${obj}\n`;
      offset = body.length;
    }

    const trailer = `trailer\n<< /Size ${totalObjs} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF`;
    const pdfData = `${body}${xref}${trailer}`;

    return new Blob([new TextEncoder().encode(pdfData)], { type: 'application/pdf' });
  }

  /**
   * Downloads a PDF Blob directly in the browser as a .pdf file without opening any print dialog.
   */
  downloadPdfBlob(blob: Blob, documentTitle = 'Document'): void {
    const fileName = documentTitle.endsWith('.pdf') ? documentTitle : `${documentTitle}.pdf`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  /**
   * Generates PDF Blob from current editor content and triggers automatic file download.
   * NO window.print() or browser print dialog is called!
   */
  async exportPdf(documentTitle = 'Document'): Promise<Blob> {
    const blob = await this.generatePdfBlob(documentTitle);
    this.downloadPdfBlob(blob, documentTitle);
    return blob;
  }

  /**
   * Sends email with attached PDF via the backend SMTP API (/api/email/send-gmail).
   * Falls back to Ethereal preview if Gmail credentials are not configured.
   * Returns the API response including previewUrl when using Ethereal.
   */
  async sendGmailWithAttachment(
    data: EmailLinkData,
    pdfBlob: Blob,
    documentTitle = 'Document'
  ): Promise<{ success: boolean; previewUrl?: string | null; isEthereal?: boolean; message?: string }> {
    console.log('[Gmail Service] Gmail send started for recipient:', data.to);

    if (!data.to || !data.to.trim()) {
      throw new Error('Recipient email address is required.');
    }

    if (!pdfBlob || pdfBlob.size === 0) {
      throw new Error('Generated PDF is invalid or empty.');
    }

    const fileName = documentTitle.endsWith('.pdf') ? documentTitle : `${documentTitle}.pdf`;

    // Convert Blob to base64 for transport
    const base64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve((reader.result as string).split(',')[1] || '');
      reader.onerror = () => reject(new Error('Failed to convert PDF to base64.'));
      reader.readAsDataURL(pdfBlob);
    });

    const payload = {
      to: data.to.trim(),
      subject: data.subject || documentTitle,
      body: data.body || `Please find attached the document "${fileName}".`,
      filename: fileName,
      pdfBase64: base64,
    };

    const apiOrigin = (
      import.meta.env?.VITE_API_URL ||
      env.apiUrl ||
      'https://coeditorai.onrender.com'
    ).replace(/\/+$/, '');

    const response = await fetch(`${apiOrigin}/api/email/send-gmail`, {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });

    const result = await response.json();

    if (!response.ok) {
      throw new Error(result?.error || 'Failed to send email.');
    }

    console.log('[Gmail Service] Email dispatched. MessageId:', result.messageId);
    return result;
  }

  /**
   * High level helper: Generates PDF, triggers browser download, and emails it.
   */
  async exportPdfAndEmail(
    data: EmailLinkData,
    documentTitle = 'Document'
  ): Promise<{ success: boolean; previewUrl?: string | null; isEthereal?: boolean; message?: string }> {
    const pdfBlob = await this.generatePdfBlob(documentTitle);
    return this.sendGmailWithAttachment(data, pdfBlob, documentTitle);
  }
}

export const emailLinkService = new EmailLinkService();
