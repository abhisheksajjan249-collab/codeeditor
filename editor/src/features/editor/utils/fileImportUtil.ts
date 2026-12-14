/**
 * fileImportUtil.ts
 * 
 * Comprehensive document file parser for the Document Editor.
 * Supports:
 * - Word documents (.docx) via JSZip and OpenXML parsing
 * - PDF documents (.pdf) rendered page-by-page with PDF.js
 * - HTML documents (.html, .htm) via DOMParser
 * - Markdown files (.md, .markdown)
 * - Structured JSON documents (.json)
 * - Plain text (.txt, .text, .rtf)
 * 
 * Accurately parses and paginates continuous multi-page documents.
 */

import JSZip from "jszip";
import { resolveCanonicalStyleFromDocx } from "../modules/styles/utils/docxStyleMapping";
import { EDITOR_TYPOGRAPHY } from "./documentLayoutConfig";

export interface ImportedPageLayout {
  sectionKey?: string;
  orientation: "portrait" | "landscape";
  paperSize: { name: string; width: number; height: number };
  marginConfig?: { top: number; bottom: number; left: number; right: number };
  gutter?: number;
  headerTopDistance?: number;
  footerBottomDistance?: number;
  mirroredMargins?: boolean;
  headerHtml?: string;
  footerHtml?: string;
  firstHeaderHtml?: string;
  firstFooterHtml?: string;
  evenHeaderHtml?: string;
  evenFooterHtml?: string;
  differentFirstPage?: boolean;
  differentOddEven?: boolean;
}

export interface ParsedDocument {
  title: string;
  html: string;
  pages: string[];
  pageLayout?: ImportedPageLayout;
  pageLayouts?: ImportedPageLayout[];
  pageBreaks?: boolean[];
}

/**
 * Main entry point: parses any uploaded document file into title, full HTML, and individual page HTMLs.
 *
 * Replace BOTH existing `parseUploadedFile` definitions in fileImportUtil.ts
 * (the original near the top and the truncated duplicate at the bottom)
 * with this single function.
 */
export async function parseUploadedFile(file: File): Promise<ParsedDocument> {
  if (!(file instanceof File) || !file.name.trim()) {
    throw new Error("Choose a file to import.");
  }
  if (file.size <= 0) throw new Error("The selected file is empty.");
  if (file.size > 50 * 1024 * 1024) throw new Error("Files larger than 50 MB cannot be imported.");

  const fileName = file.name.trim();
  const cleanTitle = fileName.replace(/\.[^/.]+$/, "") || "Uploaded Document";
  const extension = fileName.toLowerCase().split(".").pop() || "";

  const supported = new Set([
    "pdf", "docx", "doc", "html", "htm", "json", "md", "markdown", "txt", "text", "rtf",
  ]);

  const isPdfByNameOrType =
    extension === "pdf" ||
    ["application/pdf", "application/x-pdf"].includes((file.type || "").toLowerCase());

  if (!supported.has(extension) && !isPdfByNameOrType) {
    throw new Error(`The .${extension || "unknown"} format is not supported.`);
  }

  let isPdf = isPdfByNameOrType;

  try {
    const arrayBuffer = await file.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);

    // PDF magic bytes: %PDF
    if (
      !isPdf &&
      bytes.length >= 4 &&
      bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46
    ) {
      isPdf = true;
    }

    // ---------- PDF ----------
    if (isPdf) {
      const parsedPdf = await parsePdfBuffer(arrayBuffer);
      if (!parsedPdf.pages.length) {
        throw new Error("The PDF contains no readable pages.");
      }
      return {
        title: cleanTitle,
        html: parsedPdf.html,
        pages: parsedPdf.pages,
        pageLayout: parsedPdf.pageLayout,
        pageLayouts: parsedPdf.pageLayouts,
      };
    }

    // 1. Detect ZIP archive (OpenXML DOCX) by magic bytes
    const isZip =
      bytes.length >= 4 &&
      bytes[0] === 0x50 &&
      bytes[1] === 0x4b &&
      (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07);

    // 2. Detect OLE2 Compound Document (Word 97-2003 binary .doc)
    const isOle2 =
      bytes.length >= 8 &&
      bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0 &&
      bytes[4] === 0xa1 && bytes[5] === 0xb1 && bytes[6] === 0x1a && bytes[7] === 0xe1;

    // 3. Detect HTML/XML disguised as doc or html
    const headSnippet = new TextDecoder("utf-8", { fatal: false })
      .decode(bytes.subarray(0, 500))
      .trimStart()
      .toLowerCase();
    const isHtmlOrXml =
      headSnippet.startsWith("<!doctype") ||
      headSnippet.startsWith("<html") ||
      headSnippet.startsWith("<?xml") ||
      headSnippet.includes("<w:worddocument");

    // ---------- DOCX / DOC ----------
    if (extension === "docx" || extension === "doc" || isZip || isOle2) {
      if (isZip || extension === "docx") {
        try {
          const { html, pages, pageLayout, pageLayouts, pageBreaks } = await parseDocxBuffer(arrayBuffer);
          const safeHtml = html.trim() ? html.trim() : "<p><br/></p>";
          const safePages = pages && pages.length > 0 ? pages : [safeHtml];
          if (safeHtml !== "<p><br/></p>") {
            return {
              title: cleanTitle,
              html: safeHtml,
              pages: safePages,
              pageLayout,
              pageLayouts,
              pageBreaks,
            };
          }
        } catch (docxErr) {
          console.warn("Failed parsing as DOCX, trying fallbacks:", docxErr);
        }

        // Fallback: extract text directly from document.xml if full DOCX parse failed or was empty
        try {
          const fallback = await extractDocxTextFallback(arrayBuffer);
          if (fallback.html && fallback.html.trim() && fallback.html !== "<p><br/></p>") {
            return {
              title: cleanTitle,
              html: fallback.html,
              pages: fallback.pages,
            };
          }
        } catch (fbErr) {
          console.warn("DOCX text fallback failed:", fbErr);
        }
      }

      if (isOle2 || extension === "doc") {
        try {
          const { html, pages } = parseLegacyDocBuffer(arrayBuffer);
          if (html && html.trim() && html !== "<p><br/></p>") {
            return {
              title: cleanTitle,
              html,
              pages: pages.length ? pages : [html],
            };
          }
        } catch (oleErr) {
          console.warn("Legacy DOC parse failed, attempting binary scanner fallback:", oleErr);
        }

        // Direct binary run extractor fallback
        const extracted = extractTextRunsFromBinary(bytes);
        if (extracted && extracted.trim()) {
          const paragraphs = extracted.split(/[\r\n\x0c]+/).map((p) => p.trim()).filter(Boolean);
          if (paragraphs.length > 0) {
            const html = paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join("");
            return {
              title: cleanTitle,
              html,
              pages: splitHtmlIntoPages(html),
            };
          }
        }
      }

      if (isHtmlOrXml) {
        const text = new TextDecoder("utf-8").decode(arrayBuffer);
        const { html, pages } = parseHtmlText(text);
        return { title: cleanTitle, html, pages };
      }

      const hasNullBytes = bytes.subarray(0, Math.min(bytes.length, 4096)).includes(0);
      if (!hasNullBytes) {
        const text = new TextDecoder("utf-8").decode(arrayBuffer);
        const { html, pages } = parsePlainText(text);
        return { title: cleanTitle, html, pages };
      }

      // Final fallback for any binary Word document: extract all text sequences
      const extracted = extractTextRunsFromBinary(bytes);
      if (extracted && extracted.trim()) {
        const paragraphs = extracted.split(/[\r\n\x0c]+/).map((p) => p.trim()).filter(Boolean);
        if (paragraphs.length > 0) {
          const html = paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join("");
          return {
            title: cleanTitle,
            html,
            pages: splitHtmlIntoPages(html),
          };
        }
      }

      throw new Error(
        "The Word document could not be read or contains no readable text."
      );
    }

    // ---------- HTML ----------
    if (extension === "html" || extension === "htm") {
      const text = new TextDecoder("utf-8").decode(arrayBuffer);
      const { html, pages } = parseHtmlText(text);
      return { title: cleanTitle, html, pages };
    }

    // ---------- JSON ----------
    if (extension === "json") {
      const text = new TextDecoder("utf-8").decode(arrayBuffer);
      const { html, pages } = parseJsonText(text);
      return { title: cleanTitle, html, pages };
    }

    // ---------- Markdown ----------
    if (extension === "md" || extension === "markdown") {
      const text = new TextDecoder("utf-8").decode(arrayBuffer);
      const { html, pages } = parseMarkdownText(text);
      return { title: cleanTitle, html, pages };
    }

    // ---------- txt, text, rtf ----------
    const hasNullBytes = bytes.subarray(0, Math.min(bytes.length, 4096)).includes(0);
    if (hasNullBytes) {
      throw new Error("The file contains binary data and cannot be read as plain text.");
    }
    const text = new TextDecoder("utf-8").decode(arrayBuffer);
    const { html, pages } = parsePlainText(text);
    return { title: cleanTitle, html, pages };
  } catch (err) {
    console.error("Error parsing uploaded file:", err);
    if (err instanceof Error && err.message.startsWith("The ")) throw err;
    if (isPdf) {
      const errorName = err instanceof Error ? err.name : "PDF parser error";
      throw new Error(
        `Unable to read “${fileName}” (${errorName}). The PDF may be damaged or too complex for the browser. Try opening and re-saving it as a new PDF, then import that copy.`,
        { cause: err },
      );
    }
    throw new Error(`Unable to import “${fileName}”. Check that the file is valid and try again.`, { cause: err });
  }
}

/**
 * Splits HTML content into individual pages (with manual/automatic break metadata) based on
 * explicit page-break markers and accurate height measurement matching the live editor.
 */
export function splitHtmlIntoPagesWithMeta(
  html: string,
  layout?: ImportedPageLayout,
  firstPageManualBreak = false,
): { pages: string[]; pageBreaks: boolean[] } {
  if (!html || !html.trim()) {
    return { pages: ["<p><br/></p>"], pageBreaks: [firstPageManualBreak] };
  }
  const doc = new DOMParser().parseFromString(html, "text/html");

  const isBreak = (element: Element) =>
    element.matches(
      '[data-page-break="true"], [data-page-break], .page-break, hr[class*="page-break"], [style*="page-break-before: always"], [style*="break-before: page"]'
    );

  const getDirectTableRows = (table: Element): Element[] => {
    const out: Element[] = [];
    Array.from(table.children).forEach((child) => {
      const tag = child.localName || child.nodeName.replace(/^.*:/, "").toLowerCase();
      if (tag === "tr") {
        out.push(child);
      } else if (tag === "thead" || tag === "tbody" || tag === "tfoot") {
        Array.from(child.children).forEach((r) => {
          if ((r.localName || r.nodeName.replace(/^.*:/, "").toLowerCase()) === "tr") {
            out.push(r);
          }
        });
      }
    });
    return out;
  };

  const splitTableAtRowBreaks = (table: Element): Element[] => {
    const rows = getDirectTableRows(table);
    if (rows.length === 0) return [table];

    const hasOwnBreakMarker = (row: Element): boolean => {
      if (row.matches('[data-page-break="true"], [data-page-break], .page-break')) return true;
      return Array.from(row.querySelectorAll('[data-page-break="true"], [data-page-break], .page-break')).some(
        (m) => m.closest("table") === table
      );
    };

    const hasAnyBreak = rows.some(hasOwnBreakMarker);
    if (!hasAnyBreak) return [table];

    const segments: Element[] = [];
    let currentTable = table.cloneNode(false) as Element;
    const colgroup = Array.from(table.children).find((c) => c.localName === "colgroup");
    const thead = Array.from(table.children).find((c) => c.localName === "thead");
    if (colgroup) currentTable.appendChild(colgroup.cloneNode(true));
    if (thead) currentTable.appendChild(thead.cloneNode(true));
    let currentTbody = document.createElement("tbody");
    currentTable.appendChild(currentTbody);
    segments.push(currentTable);

    for (let rIdx = 0; rIdx < rows.length; rIdx += 1) {
      const row = rows[rIdx];
      if (thead && row.parentElement === thead) continue;
      const hasBreak = hasOwnBreakMarker(row);

      const cleanRow = row.cloneNode(true) as Element;
      cleanRow.querySelectorAll('[data-page-break="true"], [data-page-break], .page-break').forEach((m) => {
        if (m.closest("table") === table || !m.closest("table")) m.remove();
      });

      if (hasBreak && currentTbody.children.length > 0) {
        currentTable = table.cloneNode(false) as Element;
        currentTable.setAttribute("data-continued-table", "true");
        if (colgroup) currentTable.appendChild(colgroup.cloneNode(true));
        if (thead) currentTable.appendChild(thead.cloneNode(true));
        currentTbody = document.createElement("tbody");
        currentTable.appendChild(currentTbody);
        segments.push(currentTable);
      }
      currentTbody.appendChild(cleanRow);
    }
    return segments.filter((seg) => getDirectTableRows(seg).length > 0);
  };

  const splitElement = (element: Element): Element[] => {
    if (element.localName === "table") return splitTableAtRowBreaks(element);
    const segments: Element[] = [element.cloneNode(false) as Element];
    let olOffset = 0;
    for (const child of Array.from(element.childNodes)) {
      if (child instanceof Element && isBreak(child)) {
        const nextSeg = element.cloneNode(false) as Element;
        const tag = element.localName;
        if (tag === "p" || tag === "blockquote") {
          nextSeg.setAttribute("data-continued-paragraph", "true");
        } else if (tag === "ul" || tag === "ol") {
          nextSeg.setAttribute("data-continued-list", "true");
          if (tag === "ol") {
            const baseStart = parseInt(element.getAttribute("start") || "1", 10) || 1;
            nextSeg.setAttribute("start", String(baseStart + olOffset));
          }
        }
        segments.push(nextSeg);
        continue;
      }

      if (element.localName === "ol" && child instanceof Element && child.localName === "li") {
        olOffset++;
      }

      const childSegments = child instanceof Element ? splitElement(child) : [child.cloneNode(true)];
      for (let index = 0; index < childSegments.length; index += 1) {
        if (index > 0) {
          const nextSeg = element.cloneNode(false) as Element;
          const tag = element.localName;
          if (tag === "p" || tag === "blockquote") {
            nextSeg.setAttribute("data-continued-paragraph", "true");
          } else if (tag === "ul" || tag === "ol") {
            nextSeg.setAttribute("data-continued-list", "true");
            if (tag === "ol") {
              const baseStart = parseInt(element.getAttribute("start") || "1", 10) || 1;
              nextSeg.setAttribute("start", String(baseStart + olOffset));
            }
          }
          segments.push(nextSeg);
        }
        segments[segments.length - 1].appendChild(childSegments[index]);
      }
    }
    return segments;
  };

  type BlockItem = { type: "block"; html: string; el: Element } | { type: "break" };
  const items: BlockItem[] = [];

  for (const node of Array.from(doc.body.childNodes)) {
    if (node instanceof Element && isBreak(node)) {
      items.push({ type: "break" });
    } else if (node.nodeType === Node.COMMENT_NODE && /page[-_ ]?break/i.test(node.textContent || "")) {
      items.push({ type: "break" });
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const element = node as Element;
      const segments = splitElement(element).filter(
        (segment) => segment.innerHTML.trim() || segment.localName === "p"
      );
      segments.forEach((segment, index) => {
        if (index > 0) items.push({ type: "break" });
        const cleanNode = segment.cloneNode(true) as Element;
        cleanNode.querySelectorAll('[data-page-break="true"], [data-page-break], .page-break').forEach((marker) => {
          if (!marker.textContent?.trim()) {
            marker.remove();
          } else {
            marker.removeAttribute("data-page-break");
            marker.classList.remove("page-break");
          }
        });
        const htmlStr = sanitizeImportedHtml(cleanNode.outerHTML);
        if (htmlStr.trim()) {
          items.push({ type: "block", html: htmlStr, el: cleanNode });
        }
      });
    } else if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) {
      const p = document.createElement("p");
      p.innerHTML = escapeHtml(node.textContent);
      items.push({ type: "block", html: `<p>${escapeHtml(node.textContent)}</p>`, el: p });
    }
  }

  // Calculate usable dimensions matching resolveSectionLayout()
  const orientation = layout?.orientation || "portrait";
  const paperWidth = layout?.paperSize?.width ?? 816;
  const paperHeight = layout?.paperSize?.height ?? 1056;
  const pageWidth = orientation === "landscape" ? Math.max(paperWidth, paperHeight) : Math.min(paperWidth, paperHeight);
  const pageHeight = orientation === "landscape" ? Math.min(paperWidth, paperHeight) : Math.max(paperWidth, paperHeight);

  const marginT = layout?.marginConfig?.top ?? 96;
  const marginB = layout?.marginConfig?.bottom ?? 96;
  const marginL = layout?.marginConfig?.left ?? 96;
  const marginR = layout?.marginConfig?.right ?? 96;

  const contentHeight = Math.max(100, pageHeight - marginT - marginB);
  const contentWidth = Math.max(120, pageWidth - marginL - marginR);

  const paginateItems = (maxHeight: number): { pages: string[]; pageBreaks: boolean[] } => {
    const resultPages: string[] = [];
    const resultBreaks: boolean[] = [];
    let currentBlocks: string[] = [];
    let nextPageManualBreak = firstPageManualBreak;

    let measureContainer: HTMLElement | null = null;
    if (typeof document !== "undefined" && document.body) {
      measureContainer = document.createElement("div");
      measureContainer.style.cssText =
        `position:absolute;visibility:hidden;pointer-events:none;left:-99999px;top:0;width:${contentWidth}px;` +
        `box-sizing:border-box;word-break:break-word;overflow-wrap:anywhere;` +
        `font-family:${EDITOR_TYPOGRAPHY.fontFamilyCss};font-size:${EDITOR_TYPOGRAPHY.bodyFontSizePx}px;line-height:${EDITOR_TYPOGRAPHY.bodyLineHeight};`;
      measureContainer.className =
        "text-sm leading-[1.35] [&_p]:mt-0 [&_p]:mb-2 [&_p]:leading-[1.35] " +
        "[&_>_*:first-child]:mt-0 [&_p:first-child]:mt-0 " +
        "[&_h1]:mb-3 [&_h1]:mt-5 [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:leading-tight " +
        "[&_h2]:mb-2.5 [&_h2]:mt-4 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:leading-[1.35] " +
        "[&_h3]:mb-2 [&_h3]:mt-3 [&_h3]:text-lg [&_h3]:font-semibold [&_h3]:leading-[1.35] " +
        "[&_ul]:my-2 [&_ul]:pl-6 [&_ol]:my-2 [&_ol]:pl-6 [&_table]:my-3 " +
        "[&_td]:px-2.5 [&_td]:py-1.5 [&_td_p]:my-0 [&_th]:px-2.5 [&_th]:py-1.5 [&_th_p]:my-0";
      document.body.appendChild(measureContainer);
    }

    const flushPage = (upcomingManualBreak: boolean) => {
      const content = currentBlocks.join("").trim();
      if (content) {
        resultPages.push(content);
        resultBreaks.push(nextPageManualBreak);
      } else if (resultPages.length > 0) {
        resultPages.push("<p><br/></p>");
        resultBreaks.push(nextPageManualBreak);
      }
      currentBlocks = [];
      nextPageManualBreak = upcomingManualBreak;
      if (measureContainer) measureContainer.innerHTML = "";
    };

    for (const item of items) {
      if (item.type === "break") {
        flushPage(true);
        continue;
      }

      if (measureContainer) {
        measureContainer.appendChild(item.el.cloneNode(true));
        const currentH = measureContainer.scrollHeight;

        if (currentH > maxHeight && currentBlocks.length > 0) {
          flushPage(false);
          measureContainer.appendChild(item.el.cloneNode(true));
          currentBlocks.push(item.html);
        } else if (currentH > maxHeight && currentBlocks.length === 0 && item.el.localName === "table") {
          const rows = getDirectTableRows(item.el);
          const thead = Array.from(item.el.children).find((c) => c.localName === "thead");
          const colgroup = Array.from(item.el.children).find((c) => c.localName === "colgroup");
          const bodyRows = rows.filter((r) => !thead || r.parentElement !== thead);

          if (bodyRows.length > 1) {
            measureContainer.innerHTML = "";
            let tableSeg = item.el.cloneNode(false) as Element;
            if (colgroup) tableSeg.appendChild(colgroup.cloneNode(true));
            if (thead) tableSeg.appendChild(thead.cloneNode(true));
            let tbodySeg = document.createElement("tbody");
            tableSeg.appendChild(tbodySeg);

            for (let rIdx = 0; rIdx < bodyRows.length; rIdx += 1) {
              const rowClone = bodyRows[rIdx].cloneNode(true);
              tbodySeg.appendChild(rowClone);
              measureContainer.innerHTML = "";
              measureContainer.appendChild(tableSeg.cloneNode(true));

              if (measureContainer.scrollHeight > maxHeight && tbodySeg.children.length > 1) {
                (rowClone as Element).remove();
                resultPages.push(sanitizeImportedHtml(tableSeg.outerHTML));
                resultBreaks.push(nextPageManualBreak);
                nextPageManualBreak = false;

                tableSeg = item.el.cloneNode(false) as Element;
                tableSeg.setAttribute("data-continued-table", "true");
                if (colgroup) tableSeg.appendChild(colgroup.cloneNode(true));
                if (thead) tableSeg.appendChild(thead.cloneNode(true));
                tbodySeg = document.createElement("tbody");
                tableSeg.appendChild(tbodySeg);
                tbodySeg.appendChild(bodyRows[rIdx].cloneNode(true));
              }
            }
            if (tbodySeg.children.length > 0) {
              measureContainer.innerHTML = "";
              measureContainer.appendChild(tableSeg.cloneNode(true));
              currentBlocks.push(sanitizeImportedHtml(tableSeg.outerHTML));
            }
          } else {
            currentBlocks.push(item.html);
          }
        } else {
          currentBlocks.push(item.html);
        }
      } else {
        currentBlocks.push(item.html);
      }
    }

    if (currentBlocks.length > 0) {
      flushPage(false);
    }
    if (measureContainer) {
      measureContainer.remove();
    }

    if (resultPages.length === 0) {
      return { pages: ["<p><br/></p>"], pageBreaks: [firstPageManualBreak] };
    }
    return { pages: resultPages, pageBreaks: resultBreaks };
  };

  return paginateItems(contentHeight);
}

/**
 * Splits HTML content into individual pages based on explicit page-break markers,
 * and auto-paginates continuous content to fit document page dimensions without cutoffs.
 */
export function splitHtmlIntoPages(
  html: string,
  layout?: ImportedPageLayout,
): string[] {
  return splitHtmlIntoPagesWithMeta(html, layout, false).pages;
}

function matchesWordTag(el: Element | null | undefined, tag: string): boolean {
  if (!el) return false;
  const target = tag.toLowerCase();
  const local = el.localName?.toLowerCase();
  if (local === target) return true;
  const node = el.nodeName?.toLowerCase();
  if (node === target || node === `w:${target}` || node.endsWith(`:${target}`)) return true;
  return false;
}

function findZipEntry(zip: JSZip, pathOrRegex: string | RegExp): JSZip.JSZipObject | null {
  if (typeof pathOrRegex === "string") {
    const direct = zip.file(pathOrRegex);
    if (direct) return direct;
    const lower = pathOrRegex.toLowerCase().replace(/^\.?\//, "");
    const files = zip.file(new RegExp(`^(?:\\./)?${lower.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"));
    if (files && files.length > 0) return files[0];
  } else {
    const files = zip.file(pathOrRegex);
    if (files && files.length > 0) return files[0];
  }
  return null;
}

async function extractDocxTextFallback(buffer: ArrayBuffer): Promise<{ html: string; pages: string[] }> {
  try {
    const zip = await JSZip.loadAsync(buffer);
    const documentFile = findZipEntry(zip, "word/document.xml") || findZipEntry(zip, /document\.xml$/i);
    if (!documentFile) return { html: "<p><br/></p>", pages: ["<p><br/></p>"] };
    const rawXml = await documentFile.async("text");
    const paragraphs: string[] = [];
    const pRegex = /<(?:w:)?p(?:\s[^>]*)?>([\s\S]*?)<\/(?:w:)?p>/gi;
    let pMatch: RegExpExecArray | null;
    while ((pMatch = pRegex.exec(rawXml)) !== null) {
      const pBody = pMatch[1];
      const tRegex = /<(?:w:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:w:)?t>/gi;
      let tMatch: RegExpExecArray | null;
      let pText = "";
      while ((tMatch = tRegex.exec(pBody)) !== null) {
        pText += tMatch[1];
      }
      pText = pText
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&amp;/g, "&")
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .trim();
      if (pText) {
        paragraphs.push(`<p>${escapeHtml(pText)}</p>`);
      }
    }
    const html = paragraphs.length > 0 ? paragraphs.join("") : "<p><br/></p>";
    return { html, pages: splitHtmlIntoPages(html) };
  } catch (err) {
    console.warn("extractDocxTextFallback failed:", err);
    return { html: "<p><br/></p>", pages: ["<p><br/></p>"] };
  }
}

/** Reads editable WordprocessingML content and embedded media from the DOCX package. */
async function parseDocxBuffer(buffer: ArrayBuffer): Promise<{
  html: string;
  pages: string[];
  pageLayout?: ImportedPageLayout;
  pageLayouts?: ImportedPageLayout[];
  pageBreaks?: boolean[];
}> {
  const zip = await JSZip.loadAsync(buffer);
  const documentFile = findZipEntry(zip, "word/document.xml") || findZipEntry(zip, /document\.xml$/i);
  if (!documentFile) throw new Error("This DOCX does not contain a Word document body.");
  const rawXml = await documentFile.async("text");
  const cleanXml = rawXml.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "");
  let documentXml = new DOMParser().parseFromString(cleanXml, "application/xml");
  if (documentXml.querySelector("parsererror")) {
    const escapedXml = cleanXml.replace(/&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g, "&amp;");
    const retryDoc = new DOMParser().parseFromString(escapedXml, "application/xml");
    if (!retryDoc.querySelector("parsererror")) {
      documentXml = retryDoc;
    } else {
      const htmlDoc = new DOMParser().parseFromString(cleanXml, "text/html");
      const foundBody = htmlDoc.getElementsByTagName("w:body")[0] || htmlDoc.querySelector("body");
      if (foundBody) {
        documentXml = htmlDoc as unknown as Document;
      } else {
        throw new Error("The DOCX document XML is invalid.");
      }
    }
  }
  const body =
    documentXml.getElementsByTagNameNS("*", "body")[0] ||
    documentXml.getElementsByTagName("w:body")[0] ||
    documentXml.getElementsByTagName("body")[0] ||
    Array.from(documentXml.getElementsByTagName("*")).find((el) => matchesWordTag(el, "body"));
  if (!body) throw new Error("This DOCX does not contain a Word document body.");

  const relationships = new Map<string, WordRelationship>();
  const relFile = findZipEntry(zip, "word/_rels/document.xml.rels") || findZipEntry(zip, /document\.xml\.rels$/i);
  if (relFile) {
    try {
      const rawRelXml = await relFile.async("text");
      const cleanRelXml = rawRelXml.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "");
      const relXml = new DOMParser().parseFromString(cleanRelXml, "application/xml");
      if (!relXml.querySelector("parsererror")) {
        for (const rel of Array.from(relXml.getElementsByTagName("Relationship"))) {
          const id = rel.getAttribute("Id");
          const target = rel.getAttribute("Target");
          if (id && target) relationships.set(id, {
            target,
            external: rel.getAttribute("TargetMode") === "External",
            type: rel.getAttribute("Type") ?? "",
          });
        }
      }
    } catch (e) {
      console.warn("Failed to parse document.xml.rels:", e);
    }
  }

  const resolveTarget = (target: string) => {
    const parts = (target.startsWith("/") ? target.slice(1) : `word/${target}`).split("/");
    const normalized: string[] = [];
    for (const part of parts) {
      if (part === "..") normalized.pop();
      else if (part && part !== ".") normalized.push(part);
    }
    return normalized.join("/");
  };
  const wordStyles = await readWordStyles(zip);
  const listFormats = await readWordNumberFormats(zip);
  const listCounters = new Map<string, number>();
  const sectionProperties = Array.from(body.children).find((node) => node.localName === "sectPr");
  const sectionParts = await renderWordSections(body, zip, relationships, resolveTarget, listFormats, listCounters, wordStyles);
  const footnotesHtml = await renderWordFootnotesSection(zip, relationships, resolveTarget, listFormats, listCounters, wordStyles);
  if (footnotesHtml) {
    if (sectionParts.length > 0) {
      sectionParts[sectionParts.length - 1].html += footnotesHtml;
    } else {
      sectionParts.push({ html: footnotesHtml });
    }
  }
  const html = sectionParts.map((part) => part.html).join("").trim();
  const safeHtml = html || "<p><br/></p>";

  const settingsFile = findZipEntry(zip, "word/settings.xml") || findZipEntry(zip, /settings\.xml$/i);
  let settingsXml: Document | undefined;
  if (settingsFile) {
    try {
      const cleanSettingsXml = (await settingsFile.async("text")).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "");
      const sDoc = new DOMParser().parseFromString(cleanSettingsXml, "application/xml");
      if (!sDoc.querySelector("parsererror")) {
        settingsXml = sDoc;
      }
    } catch {
      // ignore
    }
  }
  const mirroredMargins = Boolean(settingsXml?.getElementsByTagNameNS("*", "mirrorMargins").length);
  const pages: string[] = [];
  const pageLayouts: ImportedPageLayout[] = [];
  const pageBreaks: boolean[] = [];
  let previousHeader: string | undefined;
  let previousFooter: string | undefined;

  const isSameLayoutGeometry = (a: ImportedPageLayout | undefined, b: ImportedPageLayout | undefined) => {
    if (!a || !b) return false;
    return (
      a.orientation === b.orientation &&
      a.paperSize.width === b.paperSize.width &&
      a.paperSize.height === b.paperSize.height &&
      a.marginConfig?.top === b.marginConfig?.top &&
      a.marginConfig?.bottom === b.marginConfig?.bottom &&
      a.marginConfig?.left === b.marginConfig?.left &&
      a.marginConfig?.right === b.marginConfig?.right &&
      (a.gutter ?? 0) === (b.gutter ?? 0)
    );
  };

  // Merge continuous Word sections when geometry is identical so continuous section breaks
  // do not create unwanted extra pages during import pagination.
  const mergedSections: Array<{ html: string; properties?: Element; layout: ImportedPageLayout; breakType?: string }> = [];
  const defaultLayout: ImportedPageLayout = {
    orientation: "portrait",
    paperSize: { name: "Imported DOCX", width: 816, height: 1056 },
    marginConfig: { top: 96, bottom: 96, left: 96, right: 96 },
  };

  for (const [sectionIndex, part] of sectionParts.entries()) {
    const section = part.properties ?? sectionProperties;
    const layout = getWordPageLayout(section, mirroredMargins) ??
      getWordPageLayout(sectionProperties, mirroredMargins) ??
      { ...defaultLayout, marginConfig: { ...defaultLayout.marginConfig! }, paperSize: { ...defaultLayout.paperSize } };
    layout.sectionKey = `docx-section-${sectionIndex + 1}`;
    if (section) {
      try {
        layout.headerHtml = await readWordHeaderFooter(zip, section, "headerReference", relationships, resolveTarget, wordStyles) ?? previousHeader;
        layout.footerHtml = await readWordHeaderFooter(zip, section, "footerReference", relationships, resolveTarget, wordStyles) ?? previousFooter;
        layout.firstHeaderHtml = await readWordHeaderFooter(zip, section, "headerReference", relationships, resolveTarget, wordStyles, "first") ?? layout.headerHtml;
        layout.firstFooterHtml = await readWordHeaderFooter(zip, section, "footerReference", relationships, resolveTarget, wordStyles, "first") ?? layout.footerHtml;
        layout.evenHeaderHtml = await readWordHeaderFooter(zip, section, "headerReference", relationships, resolveTarget, wordStyles, "even") ?? layout.headerHtml;
        layout.evenFooterHtml = await readWordHeaderFooter(zip, section, "footerReference", relationships, resolveTarget, wordStyles, "even") ?? layout.footerHtml;
        layout.differentFirstPage = Boolean(directChild(section, "titlePg"));
        layout.differentOddEven = Boolean(settingsXml?.getElementsByTagNameNS("*", "evenAndOddHeaders").length);
      } catch (hfErr) {
        console.warn("Failed reading section headers/footers:", hfErr);
      }
    }
    previousHeader = layout.headerHtml;
    previousFooter = layout.footerHtml;
    if (!part.html.trim()) continue;

    const prevMerged = mergedSections[mergedSections.length - 1];
    if (
      prevMerged &&
      part.breakType === "continuous" &&
      isSameLayoutGeometry(prevMerged.layout, layout)
    ) {
      prevMerged.html += part.html;
      continue;
    }
    mergedSections.push({
      html: part.html,
      properties: part.properties,
      layout,
      breakType: part.breakType,
    });
  }

  for (const [mergedIdx, secItem] of mergedSections.entries()) {
    const isSectionBreakManual = mergedIdx > 0 && secItem.breakType !== "continuous";
    const sectionResult = splitHtmlIntoPagesWithMeta(
      secItem.html,
      secItem.layout,
      isSectionBreakManual,
    );
    sectionResult.pages.forEach((page, pIdx) => {
      if (!page.trim()) return;
      pages.push(page);
      pageLayouts.push(secItem.layout);
      pageBreaks.push(Boolean(sectionResult.pageBreaks[pIdx]));
    });
  }
  if (pages.length === 0) {
    const fallbackRes = splitHtmlIntoPagesWithMeta(safeHtml, undefined, false);
    pages.push(...fallbackRes.pages);
    pageBreaks.push(...fallbackRes.pageBreaks);
  }
  const pageLayout = pageLayouts[0] ?? getWordPageLayout(sectionProperties, mirroredMargins);
  return {
    html: safeHtml,
    pages,
    pageLayout,
    pageLayouts: pageLayouts.length ? pageLayouts : undefined,
    pageBreaks: pageBreaks.length ? pageBreaks : undefined,
  };
}

/**
 * Reads legacy binary Word documents (.doc / Word 97-2003 OLE2 Compound Document format).
 * Extracts clean paragraphs from the WordDocument stream without binary corruption.
 */
function parseLegacyDocBuffer(buffer: ArrayBuffer): {
  html: string;
  pages: string[];
  pageLayout?: ImportedPageLayout;
} {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  let extractedText = "";
  try {
    const sectorShift = view.getUint16(0x1e, true) || 9;
    const sectorSize = 1 << sectorShift;
    const numFatSectors = view.getUint32(0x2c, true);
    const firstDirSector = view.getUint32(0x30, true);

    // Read FAT entries
    const fat: number[] = [];
    for (let i = 0; i < 109 && i < numFatSectors; i++) {
      const fatSec = view.getUint32(0x4c + i * 4, true);
      if (fatSec >= 0xfffffffd) break;
      const offset = 512 + fatSec * sectorSize;
      if (offset + sectorSize <= buffer.byteLength) {
        for (let j = 0; j < sectorSize / 4; j++) {
          fat.push(view.getUint32(offset + j * 4, true));
        }
      }
    }

    // Read Directory entries chain
    let dirSec = firstDirSector;
    const dirChunks: Uint8Array[] = [];
    let hops = 0;
    while (dirSec < 0xfffffffc && dirSec < fat.length && hops < 1000) {
      const offset = 512 + dirSec * sectorSize;
      if (offset + sectorSize <= buffer.byteLength) {
        dirChunks.push(bytes.subarray(offset, offset + sectorSize));
      }
      dirSec = fat[dirSec];
      hops++;
    }

    let allDir: Uint8Array;
    if (dirChunks.length === 1) {
      allDir = dirChunks[0];
    } else {
      const totalLen = dirChunks.reduce((acc, c) => acc + c.length, 0);
      allDir = new Uint8Array(totalLen);
      let curr = 0;
      for (const c of dirChunks) {
        allDir.set(c, curr);
        curr += c.length;
      }
    }

    const numEntries = Math.floor(allDir.length / 128);
    let wordDocSec = -1;
    let wordDocSize = 0;
    const dirView = new DataView(allDir.buffer, allDir.byteOffset, allDir.byteLength);

    for (let i = 0; i < numEntries; i++) {
      const entryOffset = i * 128;
      const nameLen = dirView.getUint16(entryOffset + 0x40, true);
      if (nameLen === 0 || nameLen > 64) continue;
      const nameChars: number[] = [];
      for (let c = 0; c < Math.floor((nameLen - 2) / 2); c++) {
        nameChars.push(dirView.getUint16(entryOffset + c * 2, true));
      }
      const name = String.fromCharCode(...nameChars);
      const startSec = dirView.getUint32(entryOffset + 0x74, true);
      const size = dirView.getUint32(entryOffset + 0x78, true);
      if (name === "WordDocument") {
        wordDocSec = startSec;
        wordDocSize = size;
        break;
      }
    }

    if (wordDocSec >= 0 && wordDocSize > 0) {
      let curSec = wordDocSec;
      const streamChunks: Uint8Array[] = [];
      let streamHops = 0;
      while (curSec < 0xfffffffc && curSec < fat.length && streamHops < 5000) {
        const offset = 512 + curSec * sectorSize;
        if (offset + sectorSize <= buffer.byteLength) {
          streamChunks.push(bytes.subarray(offset, offset + sectorSize));
        }
        curSec = fat[curSec];
        streamHops++;
      }

      const totalStreamLen = streamChunks.reduce((acc, c) => acc + c.length, 0);
      const wordStream = new Uint8Array(Math.min(totalStreamLen, wordDocSize));
      let streamPos = 0;
      for (const c of streamChunks) {
        const toCopy = Math.min(c.length, wordStream.length - streamPos);
        if (toCopy <= 0) break;
        wordStream.set(c.subarray(0, toCopy), streamPos);
        streamPos += toCopy;
      }

      if (wordStream.length > 0x4c) {
        const wordView = new DataView(wordStream.buffer, wordStream.byteOffset, wordStream.byteLength);
        const wIdent = wordView.getUint16(0, true);
        if (wIdent === 0xa5ec) {
          const ccpText = wordView.getUint32(0x18, true);
          const fcMin = wordView.getUint32(0x4c, true);
          if (fcMin > 0 && fcMin < wordStream.length && ccpText > 0) {
            const isUtf16 = fcMin + ccpText * 2 <= wordStream.length && wordStream[fcMin + 1] === 0;
            if (isUtf16) {
              extractedText = new TextDecoder("utf-16le").decode(
                wordStream.subarray(fcMin, fcMin + ccpText * 2)
              );
            } else if (fcMin + ccpText <= wordStream.length) {
              extractedText = new TextDecoder("windows-1252").decode(
                wordStream.subarray(fcMin, fcMin + ccpText)
              );
            }
          }
        }
      }
    }
  } catch (oleErr) {
    console.warn("OLE2 stream parsing failed, using stream text scanner:", oleErr);
  }

  if (!extractedText.trim()) {
    extractedText = extractTextRunsFromBinary(bytes);
  }

  const rawParagraphs = extractedText
    .split(/[\r\n\x0c]+/)
    .map((p) => p.replace(/[\x00-\x08\x0b\x0e-\x1f]/g, "").trim())
    .filter((p) => {
      if (!p || p.length < 1) return false;
      if (
        p.startsWith("Normal.dot") ||
        p.startsWith("Microsoft Word") ||
        p === "Normal" ||
        p === "Default Paragraph Font" ||
        p === "Root Entry" ||
        p === "WordDocument"
      ) {
        return false;
      }
      return true;
    });

  const html =
    rawParagraphs.length > 0
      ? rawParagraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join("")
      : "<p><br/></p>";

  const pages = splitHtmlIntoPages(html);

  return {
    html,
    pages: pages.length > 0 ? pages : ["<p><br/></p>"],
  };
}

function extractTextRunsFromBinary(bytes: Uint8Array): string {
  const result: string[] = [];
  let i = 0;
  while (i < bytes.length - 1) {
    if (bytes[i + 1] === 0 && bytes[i] >= 32 && bytes[i] <= 126) {
      const start = i;
      while (
        i < bytes.length - 1 &&
        bytes[i + 1] === 0 &&
        ((bytes[i] >= 32 && bytes[i] <= 126) ||
          bytes[i] === 9 ||
          bytes[i] === 10 ||
          bytes[i] === 13)
      ) {
        i += 2;
      }
      if (i - start >= 6) {
        const slice = bytes.subarray(start, i);
        result.push(new TextDecoder("utf-16le").decode(slice));
      }
    } else if (bytes[i] >= 32 && bytes[i] <= 126) {
      const start = i;
      while (
        i < bytes.length &&
        ((bytes[i] >= 32 && bytes[i] <= 126) ||
          bytes[i] === 9 ||
          bytes[i] === 10 ||
          bytes[i] === 13)
      ) {
        i++;
      }
      if (i - start >= 6) {
        const slice = bytes.subarray(start, i);
        result.push(new TextDecoder("windows-1252").decode(slice));
      }
    } else {
      i++;
    }
  }
  return result.join("\n");
}

type WordRelationship = { target: string; external: boolean; type: string };
type ResolveTarget = (target: string) => string;
type WordListFormat = "bullet" | "number";

function resolveAlternateContentBranch(altEl: Element): Element | undefined {
  return directChild(altEl, "Choice") ?? directChild(altEl, "Fallback");
}

function mergeAdjacentImportedLists(html: string): string {
  if (!html || (!html.includes("<ul") && !html.includes("<ol"))) return html;
  try {
    const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
    const root = doc.body.firstElementChild as HTMLElement | null;
    if (!root) return html;
    let cursor = root.firstElementChild;
    while (cursor) {
      const next = cursor.nextElementSibling;
      const curTag = cursor.tagName.toLowerCase();
      if (
        next &&
        (curTag === "ul" || curTag === "ol") &&
        next.tagName.toLowerCase() === curTag &&
        cursor.getAttribute("data-list-num-id") &&
        cursor.getAttribute("data-list-num-id") === next.getAttribute("data-list-num-id") &&
        cursor.getAttribute("data-list-level") === next.getAttribute("data-list-level")
      ) {
        Array.from(next.children).forEach((li) => {
          cursor!.appendChild(li);
        });
        next.remove();
        continue;
      }
      cursor = next;
    }
    return root.innerHTML;
  } catch {
    return html;
  }
}

async function renderWordBlocks(
  parent: Element,
  zip: JSZip,
  relationships: Map<string, WordRelationship>,
  resolveTarget: ResolveTarget,
  listFormats: Map<string, WordListFormat>,
  listCounters: Map<string, number>,
  wordStyles: WordStyleContext,
  flowState: { prevStyleId?: string } = {},
): Promise<string> {
  const rendered: string[] = [];
  for (const block of Array.from(parent.children)) {
    if (matchesWordTag(block, "del") || matchesWordTag(block, "moveFrom")) {
      continue;
    }
    if (matchesWordTag(block, "AlternateContent")) {
      const branch = resolveAlternateContentBranch(block);
      if (branch) {
        rendered.push(await renderWordBlocks(branch, zip, relationships, resolveTarget, listFormats, listCounters, wordStyles, flowState));
      }
      continue;
    }
    if (matchesWordTag(block, "altChunk")) {
      const relationshipId = wordAttribute(block, "id");
      const relationship = relationshipId ? relationships.get(relationshipId) : undefined;
      const target = relationship && !relationship.external ? resolveTarget(relationship.target) : "";
      const chunk = target ? (zip.file(target) || findZipEntry(zip, target)) : undefined;
      if (chunk && /\.(x?html?)$/i.test(target)) {
        rendered.push(sanitizeImportedHtml(await chunk.async("text")));
      }
    } else if (matchesWordTag(block, "p")) {
      rendered.push(await renderWordParagraph(block, zip, relationships, resolveTarget, listFormats, listCounters, wordStyles, flowState));
    } else if (matchesWordTag(block, "tbl")) {
      flowState.prevStyleId = undefined;
      rendered.push(await renderWordTable(block, zip, relationships, resolveTarget, listFormats, listCounters, wordStyles));
    } else if (matchesWordTag(block, "sectPr") || matchesWordTag(block, "pPr") || matchesWordTag(block, "tcPr")) {
      continue;
    } else {
      // Walk transparent containers (sdt, sdtContent, ins, moveTo, customXml) cleanly without AlternateContent duplication
      rendered.push(await renderWordBlocks(block, zip, relationships, resolveTarget, listFormats, listCounters, wordStyles, flowState));
    }
  }
  return mergeAdjacentImportedLists(rendered.join(""));
}

interface RenderedWordSection {
  html: string;
  properties?: Element;
  breakType?: string;
}

async function renderWordSections(
  parent: Element,
  zip: JSZip,
  relationships: Map<string, WordRelationship>,
  resolveTarget: ResolveTarget,
  listFormats: Map<string, WordListFormat>,
  listCounters: Map<string, number>,
  wordStyles: WordStyleContext,
  flowState: { prevStyleId?: string } = {},
): Promise<RenderedWordSection[]> {
  const sections: RenderedWordSection[] = [];
  let currentHtml = "";

  const pushSection = (props?: Element) => {
    const breakType = props
      ? wordAttribute(directChild(props, "type"), "val") ?? "nextPage"
      : undefined;
    sections.push({
      html: mergeAdjacentImportedLists(currentHtml),
      properties: props,
      breakType,
    });
    currentHtml = "";
    flowState.prevStyleId = undefined;
  };

  for (const block of Array.from(parent.children)) {
    if (matchesWordTag(block, "del") || matchesWordTag(block, "moveFrom")) {
      continue;
    }
    if (matchesWordTag(block, "AlternateContent")) {
      const branch = resolveAlternateContentBranch(block);
      if (branch) {
        const nestedSections = await renderWordSections(branch, zip, relationships, resolveTarget, listFormats, listCounters, wordStyles, flowState);
        for (const nested of nestedSections) {
          currentHtml += nested.html;
          if (nested.properties) {
            pushSection(nested.properties);
          }
        }
      }
      continue;
    }
    if (matchesWordTag(block, "p")) {
      currentHtml += await renderWordParagraph(block, zip, relationships, resolveTarget, listFormats, listCounters, wordStyles, flowState);
      const paragraphSection = directChild(directChild(block, "pPr") ?? document.createElement("div"), "sectPr");
      if (paragraphSection) {
        pushSection(paragraphSection);
      }
    } else if (matchesWordTag(block, "tbl")) {
      flowState.prevStyleId = undefined;
      currentHtml += await renderWordTable(block, zip, relationships, resolveTarget, listFormats, listCounters, wordStyles);
    } else if (matchesWordTag(block, "altChunk")) {
      flowState.prevStyleId = undefined;
      const relationshipId = wordAttribute(block, "id");
      const relationship = relationshipId ? relationships.get(relationshipId) : undefined;
      const target = relationship && !relationship.external ? resolveTarget(relationship.target) : "";
      const chunk = target ? (zip.file(target) || findZipEntry(zip, target)) : undefined;
      if (chunk && /\.(x?html?)$/i.test(target)) currentHtml += sanitizeImportedHtml(await chunk.async("text"));
    } else if (matchesWordTag(block, "sectPr")) {
      pushSection(block);
    } else if (
      matchesWordTag(block, "lastRenderedPageBreak") ||
      block.nodeName.toLowerCase().endsWith("lastrenderedpagebreak")
    ) {
      // Word layout hint only, never a manual break
      continue;
    } else if (matchesWordTag(block, "br") && wordAttribute(block, "type") === "page") {
      flowState.prevStyleId = undefined;
      currentHtml += '<div data-page-break="true"></div>';
    } else if (!matchesWordTag(block, "pPr") && !matchesWordTag(block, "tcPr")) {
      const nestedSections = await renderWordSections(block, zip, relationships, resolveTarget, listFormats, listCounters, wordStyles, flowState);
      for (const nested of nestedSections) {
        currentHtml += nested.html;
        if (nested.properties) {
          pushSection(nested.properties);
        }
      }
    }
  }

  if (currentHtml.trim()) {
    sections.push({ html: mergeAdjacentImportedLists(currentHtml) });
  }
  return sections;
}

interface WordStyleDefinition {
  id: string;
  name?: string;
  type: string;
  basedOn?: string;
  link?: string;
  paragraphProperties?: Element;
  runProperties?: Element;
}
interface WordStyleContext {
  byId: Map<string, WordStyleDefinition>;
  defaultParagraphStyleId?: string;
  defaultParagraphProperties?: Element;
  defaultRunProperties?: Element;
  themeColors: Map<string, string>;
  themeFonts: Map<string, string>;
  footnotesById: Map<string, Element>;
  headingCounters: number[];
  isFootnoteContext?: boolean;
}

async function readWordStyles(zip: JSZip): Promise<WordStyleContext> {
  const byId = new Map<string, WordStyleDefinition>();
  const themeColors = new Map<string, string>();
  const themeFonts = new Map<string, string>();
  const footnotesById = new Map<string, Element>();
  const headingCounters = Array(9).fill(0);

  const themeFile = findZipEntry(zip, "word/theme/theme1.xml") || findZipEntry(zip, /theme1\.xml$/i);
  if (themeFile) {
    const themeXml = new DOMParser().parseFromString(await themeFile.async("text"), "application/xml");
    const colorScheme = Array.from(themeXml.getElementsByTagNameNS("*", "clrScheme"))[0];
    for (const color of Array.from(colorScheme?.children ?? [])) {
      const colorValue = Array.from(color.children).map((entry) =>
        wordAttribute(entry, "lastClr") ?? wordAttribute(entry, "val"),
      ).find((value) => value && /^[0-9a-f]{6}$/i.test(value));
      if (colorValue) themeColors.set(color.localName, `#${colorValue}`);
    }

    const majorFont = Array.from(themeXml.getElementsByTagNameNS("*", "majorFont"))[0];
    const minorFont = Array.from(themeXml.getElementsByTagNameNS("*", "minorFont"))[0];
    const majorLatin = majorFont ? wordAttribute(directChild(majorFont, "latin"), "typeface") : null;
    const minorLatin = minorFont ? wordAttribute(directChild(minorFont, "latin"), "typeface") : null;
    if (majorLatin) {
      themeFonts.set("majorHAnsi", majorLatin);
      themeFonts.set("majorAscii", majorLatin);
      themeFonts.set("majorBidi", majorLatin);
      themeFonts.set("majorEastAsia", majorLatin);
    }
    if (minorLatin) {
      themeFonts.set("minorHAnsi", minorLatin);
      themeFonts.set("minorAscii", minorLatin);
      themeFonts.set("minorBidi", minorLatin);
      themeFonts.set("minorEastAsia", minorLatin);
    }
  }

  const footnotesFile = findZipEntry(zip, "word/footnotes.xml") || findZipEntry(zip, /footnotes\.xml$/i);
  if (footnotesFile) {
    try {
      const cleanFnXml = (await footnotesFile.async("text")).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "");
      const fnXml = new DOMParser().parseFromString(cleanFnXml, "application/xml");
      if (!fnXml.querySelector("parsererror")) {
        for (const fn of Array.from(fnXml.getElementsByTagNameNS("*", "footnote"))) {
          const fnId = wordAttribute(fn, "id");
          const fnType = wordAttribute(fn, "type");
          if (!fnId || fnType === "separator" || fnType === "continuationSeparator") continue;
          const numericId = Number(fnId);
          if (Number.isFinite(numericId) && numericId <= 0) continue;
          footnotesById.set(fnId, fn);
        }
      }
    } catch {
      // ignore malformed footnotes.xml
    }
  }

  const stylesFile = findZipEntry(zip, "word/styles.xml") || findZipEntry(zip, /styles\.xml$/i);
  if (!stylesFile) {
    return { byId, themeColors, themeFonts, footnotesById, headingCounters };
  }
  const xml = new DOMParser().parseFromString(await stylesFile.async("text"), "application/xml");
  const defaults = directChild(xml.documentElement, "docDefaults");
  const paragraphDefaultContainer = directChild(defaults ?? document.createElement("div"), "pPrDefault");
  const runDefaultContainer = directChild(defaults ?? document.createElement("div"), "rPrDefault");
  const defaultParagraphProperties = directChild(paragraphDefaultContainer ?? document.createElement("div"), "pPr");
  const defaultRunProperties = directChild(runDefaultContainer ?? document.createElement("div"), "rPr");

  let defaultParagraphStyleId: string | undefined;
  for (const style of Array.from(xml.getElementsByTagNameNS("*", "style"))) {
    const id = wordAttribute(style, "styleId");
    const type = wordAttribute(style, "type");
    if (!id || !type) continue;
    byId.set(id, {
      id,
      name: wordValue(style, "name") || undefined,
      type,
      basedOn: wordValue(style, "basedOn") || undefined,
      link: wordValue(style, "link") || undefined,
      paragraphProperties: directChild(style, "pPr"),
      runProperties: directChild(style, "rPr"),
    });
    if (type === "paragraph" && wordAttribute(style, "default") === "1") defaultParagraphStyleId = id;
  }
  return {
    byId,
    defaultParagraphStyleId,
    defaultParagraphProperties,
    defaultRunProperties,
    themeColors,
    themeFonts,
    footnotesById,
    headingCounters,
  };
}

function readThemeColor(themeName: string, wordStyles: WordStyleContext): string | undefined {
  return wordStyles.themeColors.get(themeName);
}

function resolveWordFontFamily(
  fontsElement: Element | undefined,
  wordStyles: WordStyleContext
): string | undefined {
  if (!fontsElement) return undefined;
  const direct =
    wordAttribute(fontsElement, "ascii") ||
    wordAttribute(fontsElement, "hAnsi") ||
    wordAttribute(fontsElement, "eastAsia") ||
    wordAttribute(fontsElement, "cs");
  if (direct) return direct;

  const themeKey =
    wordAttribute(fontsElement, "asciiTheme") ||
    wordAttribute(fontsElement, "hAnsiTheme") ||
    wordAttribute(fontsElement, "eastAsiaTheme") ||
    wordAttribute(fontsElement, "csTheme");
  if (themeKey) {
    return wordStyles.themeFonts.get(themeKey) || (themeKey.startsWith("major") ? "Calibri Light" : "Calibri");
  }
  return undefined;
}

function wordStyleChain(context: WordStyleContext, styleId: string, type: string): WordStyleDefinition[] {
  const result: WordStyleDefinition[] = [];
  const seen = new Set<string>();
  let currentId = styleId;
  while (currentId && !seen.has(currentId)) {
    seen.add(currentId);
    const style = context.byId.get(currentId);
    if (!style || style.type !== type) break;
    result.push(style);
    currentId = style.basedOn ?? "";
  }
  return result;
}

function collectStyleRunProperties(
  context: WordStyleContext,
  chain: WordStyleDefinition[]
): Array<Element | undefined> {
  const out: Array<Element | undefined> = [];
  for (const style of chain) {
    if (style.runProperties) out.push(style.runProperties);
    if (style.link) {
      const linked = context.byId.get(style.link);
      if (linked?.runProperties) out.push(linked.runProperties);
    }
  }
  return out;
}

function resolvedWordProperties(properties: Array<Element | undefined>, name: string): Element | undefined {
  for (const parent of properties) {
    const property = parent && directChild(parent, name);
    if (property) return property;
  }
  return undefined;
}

function resolvedWordAttribute(
  properties: Array<Element | undefined>,
  elementName: string,
  attrName: string
): string | null {
  for (const parent of properties) {
    const child = parent && directChild(parent, elementName);
    if (!child) continue;
    const val = wordAttribute(child, attrName);
    if (val !== null) return val;
  }
  return null;
}

function resolvedWordValue(properties: Array<Element | undefined>, name: string, fallback = ""): string {
  return wordAttribute(resolvedWordProperties(properties, name), "val") ?? fallback;
}

function resolvedWordToggleState(
  properties: Array<Element | undefined>,
  name: string
): "on" | "off" | undefined {
  const property = resolvedWordProperties(properties, name);
  if (!property) return undefined;
  const value = wordAttribute(property, "val");
  return value === "0" || value === "false" || value === "off" ? "off" : "on";
}

function resolvedWordToggle(properties: Array<Element | undefined>, name: string): boolean {
  return resolvedWordToggleState(properties, name) === "on";
}

async function readWordNumberFormats(zip: JSZip): Promise<Map<string, WordListFormat>> {
  const formats = new Map<string, WordListFormat>();
  const numberingFile = findZipEntry(zip, "word/numbering.xml") || findZipEntry(zip, /numbering\.xml$/i);
  if (!numberingFile) return formats;
  const xml = new DOMParser().parseFromString(await numberingFile.async("text"), "application/xml");
  const abstractFormats = new Map<string, WordListFormat>();
  for (const abstract of Array.from(xml.getElementsByTagNameNS("*", "abstractNum"))) {
    const abstractId = wordAttribute(abstract, "abstractNumId");
    const level = Array.from(abstract.children).find((child) => child.localName === "lvl");
    const format = wordValue(level, "numFmt");
    if (abstractId && format && format !== "none") abstractFormats.set(abstractId, format === "bullet" ? "bullet" : "number");
  }
  for (const number of Array.from(xml.getElementsByTagNameNS("*", "num"))) {
    const numberId = wordAttribute(number, "numId");
    const abstractId = wordValue(number, "abstractNumId");
    const format = abstractFormats.get(abstractId);
    if (numberId && format) formats.set(numberId, format);
  }
  return formats;
}

async function readWordHeaderFooter(
  zip: JSZip,
  section: Element,
  referenceName: "headerReference" | "footerReference",
  relationships: Map<string, WordRelationship>,
  resolveTarget: ResolveTarget,
  wordStyles: WordStyleContext,
  referenceType: "default" | "first" | "even" = "default",
): Promise<string | undefined> {
  const reference = Array.from(section.children).find((child) => child.localName === referenceName && (wordAttribute(child, "type") ?? "default") === referenceType)
    ?? (referenceType === "default" ? undefined : Array.from(section.children).find((child) => child.localName === referenceName && (wordAttribute(child, "type") ?? "default") === "default"))
    ?? Array.from(section.children).find((child) => child.localName === referenceName);
  const relationshipId = wordAttribute(reference, "id");
  const relationship = relationshipId ? relationships.get(relationshipId) : undefined;
  if (!relationship || relationship.external) return undefined;
  const target = resolveTarget(relationship.target);
  if (!target.startsWith("word/")) return undefined;
  const part = zip.file(target);
  if (!part) return undefined;
  const xml = new DOMParser().parseFromString(await part.async("text"), "application/xml");
  const partDirectory = target.slice(0, target.lastIndexOf("/") + 1);
  const partName = target.slice(target.lastIndexOf("/") + 1);
  const partRelationships = new Map(relationships);
  const partRelationshipsFile = zip.file(`${partDirectory}_rels/${partName}.rels`);
  if (partRelationshipsFile) {
    const relXml = new DOMParser().parseFromString(await partRelationshipsFile.async("text"), "application/xml");
    for (const rel of Array.from(relXml.getElementsByTagName("Relationship"))) {
      const id = rel.getAttribute("Id");
      const relTarget = rel.getAttribute("Target");
      if (id && relTarget) {
        partRelationships.set(id, {
          target: relTarget,
          external: rel.getAttribute("TargetMode") === "External",
          type: rel.getAttribute("Type") ?? "",
        });
      }
    }
  }

  const listFormats = new Map<string, WordListFormat>();
  const listCounters = new Map<string, number>();
  const html = (await renderWordBlocks(xml.documentElement, zip, partRelationships, resolveTarget, listFormats, listCounters, wordStyles)).trim();
  return html || undefined;
}

function directChild(parent: Element, localName: string): Element | undefined {
  const target = localName.toLowerCase();
  return Array.from(parent.children).find((child) => {
    const name = (child.localName || child.nodeName.replace(/^.*:/, "")).toLowerCase();
    return name === target;
  });
}

function wordAttribute(element: Element | undefined, name: string): string | null {
  if (!element) return null;
  const target = name.toLowerCase();
  return (
    element.getAttribute(name) ??
    element.getAttribute(`w:${name}`) ??
    Array.from(element.attributes).find(
      (attribute) => (attribute.localName || attribute.nodeName.replace(/^.*:/, "")).toLowerCase() === target
    )?.value ??
    null
  );
}

function wordValue(element: Element | undefined, name: string, fallback = ""): string {
  const child = element && directChild(element, name);
  return wordAttribute(child, "val") ?? fallback;
}

function getWordPageLayout(section: Element | undefined, mirroredMargins = false): ImportedPageLayout | undefined {
  if (!section) return undefined;
  const pageSize = directChild(section, "pgSz");
  const margins = directChild(section, "pgMar");
  const twipsToPx = (value: string | null | undefined, fallback: number, allowZero = false) => {
    if (value == null || value.trim() === "") return fallback;
    const number = Number(value);
    return Number.isFinite(number) && (allowZero ? number >= 0 : number > 0) ? number / 15 : fallback;
  };
  const width = twipsToPx(wordAttribute(pageSize, "w"), 816);
  const height = twipsToPx(wordAttribute(pageSize, "h"), 1056);
  const orientation = wordAttribute(pageSize, "orient") === "landscape" || width > height ? "landscape" : "portrait";
  return {
    orientation,
    paperSize: { name: "Imported DOCX", width: orientation === "landscape" ? height : width, height: orientation === "landscape" ? width : height },
    marginConfig: {
      top: twipsToPx(wordAttribute(margins, "top"), 96, true),
      bottom: twipsToPx(wordAttribute(margins, "bottom"), 96, true),
      left: twipsToPx(wordAttribute(margins, "left"), 96, true),
      right: twipsToPx(wordAttribute(margins, "right"), 96, true),
    },
    gutter: twipsToPx(wordAttribute(margins, "gutter"), 0, true),
    headerTopDistance: twipsToPx(wordAttribute(margins, "header"), 48, true),
    footerBottomDistance: twipsToPx(wordAttribute(margins, "footer"), 48, true),
    mirroredMargins,
  };
}

interface ParagraphBaselineStyle {
  fontFamily?: string;
  fontSizePt?: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  color?: string;
}

function resolveWordColor(
  properties: Array<Element | undefined>,
  wordStyles: WordStyleContext
): string | undefined {
  for (const parent of properties) {
    const colorProperty = parent && directChild(parent, "color");
    if (!colorProperty) continue;
    const val = wordAttribute(colorProperty, "val") ?? "";
    if (/^[0-9a-f]{6}$/i.test(val)) return `#${val}`;
    const themeColor = wordAttribute(colorProperty, "themeColor");
    if (themeColor) {
      const resolved = readThemeColor(themeColor, wordStyles);
      if (resolved) return resolved;
    }
    if (val.toLowerCase() === "auto") return undefined;
  }
  return undefined;
}

function resolveWordFontFromProperties(
  properties: Array<Element | undefined>,
  wordStyles: WordStyleContext
): string | undefined {
  for (const parent of properties) {
    const fontsEl = parent && directChild(parent, "rFonts");
    if (!fontsEl) continue;
    const resolved = resolveWordFontFamily(fontsEl, wordStyles);
    if (resolved) return resolved;
  }
  return undefined;
}

function resolveWordFontSizePt(
  properties: Array<Element | undefined>
): number | undefined {
  const sz = Number(resolvedWordValue(properties, "sz"));
  if (Number.isFinite(sz) && sz > 0) return sz / 2;
  const szCs = Number(resolvedWordValue(properties, "szCs"));
  if (Number.isFinite(szCs) && szCs > 0) return szCs / 2;
  return undefined;
}

function stripDuplicateHeadingPrefix(
  htmlContent: string,
  expectedPrefix: string
): string {
  if (!expectedPrefix || !htmlContent) return htmlContent;
  const escaped = expectedPrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const container = document.createElement("div");
  container.innerHTML = htmlContent;

  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let firstText: Text | null = null;
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if ((node as Text).data.length > 0) {
      firstText = node as Text;
      break;
    }
  }
  if (!firstText) return htmlContent;
  const re = new RegExp(`^${escaped}\\s+`);
  if (re.test(firstText.data)) {
    firstText.data = firstText.data.replace(re, "");
    return container.innerHTML;
  }
  return htmlContent;
}

function wordParagraphStyle(
  properties: Array<Element | undefined>,
  paragraphRunProperties: Array<Element | undefined>,
  styleChain: WordStyleDefinition[],
  styleId: string,
  wordStyles: WordStyleContext,
  suppressContextualTopMargin = false,
): {
  tag: string;
  style: string;
  listStyle: string;
  breakBefore: boolean;
  hasContextualSpacing: boolean;
  lineRule?: string;
  editorStyleName: string;
  docxStyleId?: string;
  docxStyleName?: string;
  headingLevel: number | null;
  baseline: ParagraphBaselineStyle;
} {
  const outlineRaw = resolvedWordValue(properties, "outlineLvl");
  const outlineLevel =
    outlineRaw !== "" && /^\d+$/.test(outlineRaw) ? Number(outlineRaw) : null;

  const resolvedIdentity = resolveCanonicalStyleFromDocx({
    styleId,
    chain: styleChain.map((s) => ({ id: s.id, name: s.name })),
    outlineLevel,
    isFootnoteContext: wordStyles.isFootnoteContext,
    styleType: "paragraph",
  });

  const { editorStyleName, docxStyleId, docxStyleName, headingLevel } = resolvedIdentity;
  const isGenericBodyStyle = editorStyleName === "Document Text";

  // Extract run properties from specific non-Normal styles before Normal/docDefaults,
  // so docDefaults/Normal never overwrite Headings/Captions/Footnotes when they define explicit overrides,
  // and never inject editor DEFAULT_STYLES fallbacks over original DOCX formatting.
  const specificChain = isGenericBodyStyle
    ? styleChain
    : styleChain.filter((entry, idx) => {
        if (idx === 0) return true;
        const normalizedId = entry.id.trim().toLowerCase();
        const normalizedName = (entry.name || "").trim().toLowerCase();
        return (
          normalizedId !== "normal" &&
          normalizedName !== "normal" &&
          normalizedName !== "document text" &&
          normalizedId !== "documenttext"
        );
      });
  const specificRunProperties = collectStyleRunProperties(wordStyles, specificChain);

  const lowerEditor = editorStyleName.toLowerCase();
  const tag =
    headingLevel !== null && headingLevel >= 1 && headingLevel <= 6
      ? `h${headingLevel}`
      : lowerEditor.includes("quote")
        ? "blockquote"
        : "p";

  const styles: string[] = [];

  const resolvedFont =
    resolveWordFontFromProperties(
      isGenericBodyStyle ? paragraphRunProperties : specificRunProperties,
      wordStyles
    ) || resolveWordFontFromProperties(paragraphRunProperties, wordStyles);
  if (resolvedFont) {
    const cleanFont = resolvedFont.replace(/['"]/g, "").trim();
    styles.push(
      cleanFont.toLowerCase() === "calibri"
        ? "font-family:Calibri, sans-serif"
        : `font-family:${cleanFont}, sans-serif`
    );
  }

  const resolvedSizePt = isGenericBodyStyle
    ? resolveWordFontSizePt(paragraphRunProperties)
    : resolveWordFontSizePt(specificRunProperties) ??
      resolveWordFontSizePt(paragraphRunProperties);
  if (resolvedSizePt !== undefined && resolvedSizePt > 0) {
    styles.push(`font-size:${resolvedSizePt}pt`);
  }

  const boldState = isGenericBodyStyle
    ? resolvedWordToggleState(paragraphRunProperties, "b")
    : resolvedWordToggleState(specificRunProperties, "b") ??
      resolvedWordToggleState(paragraphRunProperties, "b");
  const isBold = boldState === "on";
  styles.push(`font-weight:${isBold ? 700 : 400}`);

  const italicState = isGenericBodyStyle
    ? resolvedWordToggleState(paragraphRunProperties, "i")
    : resolvedWordToggleState(specificRunProperties, "i") ??
      resolvedWordToggleState(paragraphRunProperties, "i");
  const isItalic = italicState === "on";
  styles.push(`font-style:${isItalic ? "italic" : "normal"}`);

  const underlineVal =
    resolvedWordValue(
      isGenericBodyStyle ? paragraphRunProperties : specificRunProperties,
      "u"
    ) || resolvedWordValue(paragraphRunProperties, "u");
  const isUnderline = underlineVal !== "" && underlineVal !== "none";
  styles.push(`text-decoration:${isUnderline ? "underline" : "none"}`);

  const resolvedColor =
    resolveWordColor(
      isGenericBodyStyle ? paragraphRunProperties : specificRunProperties,
      wordStyles
    ) || resolveWordColor(paragraphRunProperties, wordStyles);
  if (resolvedColor) {
    styles.push(`color:${resolvedColor}`);
  }

  if (resolvedWordToggle(paragraphRunProperties, "caps")) {
    styles.push("text-transform:uppercase");
  }
  if (resolvedWordToggle(paragraphRunProperties, "smallCaps")) {
    styles.push("font-variant:small-caps");
  }

  const alignment = resolvedWordValue(properties, "jc");
  const alignments: Record<string, string> = {
    both: "justify",
    distribute: "justify",
    center: "center",
    right: "right",
    left: "left",
    start: "left",
    end: "right",
  };
  const resolvedAlign = alignments[alignment];
  if (resolvedAlign) {
    styles.push(`text-align:${resolvedAlign}`);
  }

  const leftIndent =
    resolvedWordAttribute(properties, "ind", "left") ??
    resolvedWordAttribute(properties, "ind", "start");
  const rightIndent =
    resolvedWordAttribute(properties, "ind", "right") ??
    resolvedWordAttribute(properties, "ind", "end");
  const firstLineIndent = resolvedWordAttribute(properties, "ind", "firstLine");
  const hangingIndent = resolvedWordAttribute(properties, "ind", "hanging");

  if (leftIndent !== null && Number.isFinite(Number(leftIndent))) {
    styles.push(`margin-left:${Number(leftIndent) / 20}pt`);
  }
  if (rightIndent !== null && Number.isFinite(Number(rightIndent))) {
    styles.push(`margin-right:${Number(rightIndent) / 20}pt`);
  }
  if (firstLineIndent !== null && Number.isFinite(Number(firstLineIndent))) {
    styles.push(`text-indent:${Number(firstLineIndent) / 20}pt`);
  } else if (hangingIndent !== null && Number.isFinite(Number(hangingIndent))) {
    styles.push(`text-indent:-${Number(hangingIndent) / 20}pt`);
  }

  const beforeSpacing = resolvedWordAttribute(properties, "spacing", "before");
  const afterSpacing = resolvedWordAttribute(properties, "spacing", "after");
  const lineSpacing = resolvedWordAttribute(properties, "spacing", "line");
  const lineRule = resolvedWordAttribute(properties, "spacing", "lineRule") || "auto";
  const hasContextualSpacing = resolvedWordToggle(properties, "contextualSpacing");

  if (suppressContextualTopMargin) {
    styles.push("margin-top:0pt");
  } else if (beforeSpacing !== null && Number.isFinite(Number(beforeSpacing))) {
    styles.push(`margin-top:${Number(beforeSpacing) / 20}pt`);
  } else {
    styles.push("margin-top:0pt");
  }

  if (afterSpacing !== null && Number.isFinite(Number(afterSpacing))) {
    styles.push(`margin-bottom:${Number(afterSpacing) / 20}pt`);
  } else {
    styles.push("margin-bottom:0pt");
  }

  if (lineSpacing !== null && Number(lineSpacing) > 0) {
    const line = Number(lineSpacing);
    const lineHeight =
      lineRule === "exact" || lineRule === "atLeast"
        ? `${line / 20}pt`
        : `${Number((line / 240).toFixed(3))}`;
    styles.push(`line-height:${lineHeight}`);
  }

  const pShd = resolvedWordAttribute(properties, "shd", "fill");
  if (pShd && /^[0-9a-f]{6}$/i.test(pShd) && pShd.toLowerCase() !== "auto") {
    styles.push(`background-color:#${pShd}`);
  }

  const paragraphBorders = resolvedWordProperties(properties, "pBdr");
  for (const side of ["top", "right", "bottom", "left"] as const) {
    const border = directChild(paragraphBorders ?? document.createElement("div"), side);
    const borderType = wordAttribute(border, "val");
    if (!borderType || borderType === "none" || borderType === "nil") continue;
    const borderSize = Number(wordAttribute(border, "sz"));
    const borderWidth = Number.isFinite(borderSize) && borderSize > 0 ? borderSize / 6 : 2 / 3;
    const borderColor = wordAttribute(border, "color");
    const color = borderColor && /^[0-9a-f]{6}$/i.test(borderColor) ? `#${borderColor}` : "#000000";
    const borderStyle = borderType === "double" ? "double"
      : borderType.includes("dash") ? "dashed"
        : borderType === "dotted" ? "dotted" : "solid";
    styles.push(`border-${side}:${borderWidth}px ${borderStyle} ${color}`);
    const space = Number(wordAttribute(border, "space"));
    if (space > 0) styles.push(`padding-${side}:${(space * 96) / 72}px`);
  }

  if (resolvedWordToggle(properties, "keepNext")) styles.push("break-after:avoid-page");
  if (resolvedWordToggle(properties, "keepLines") || resolvedWordToggle(properties, "widowControl")) styles.push("break-inside:avoid");
  const bidi = resolvedWordProperties(properties, "bidi");
  if (bidi) styles.push("direction:rtl");

  const listStylesArr: string[] = [];
  if (leftIndent !== null && Number.isFinite(Number(leftIndent)) && Number(leftIndent) > 0) {
    listStylesArr.push(`padding-left:${Number(leftIndent) / 20}pt`);
  }
  listStylesArr.push("margin-top:0pt", "margin-bottom:0pt");

  return {
    tag,
    style: styles.join(";"),
    listStyle: listStylesArr.join(";"),
    breakBefore: resolvedWordToggle(properties, "pageBreakBefore"),
    hasContextualSpacing,
    lineRule: lineSpacing !== null && Number(lineSpacing) > 0 ? lineRule : undefined,
    editorStyleName,
    docxStyleId,
    docxStyleName,
    headingLevel,
    baseline: {
      fontFamily: resolvedFont,
      fontSizePt: resolvedSizePt,
      bold: isBold,
      italic: isItalic,
      underline: isUnderline,
      color: resolvedColor,
    },
  };
}

async function renderWordParagraph(
  paragraph: Element,
  zip: JSZip,
  relationships: Map<string, WordRelationship>,
  resolveTarget: ResolveTarget,
  listFormats: Map<string, WordListFormat>,
  listCounters: Map<string, number>,
  wordStyles: WordStyleContext,
  flowState: { prevStyleId?: string } = {},
): Promise<string> {
  const properties = directChild(paragraph, "pPr");
  const paragraphStyleId = wordValue(properties, "pStyle") || wordStyles.defaultParagraphStyleId || "";
  const styleChain = wordStyleChain(wordStyles, paragraphStyleId, "paragraph");
  const paragraphProperties = [
    properties,
    ...styleChain.map((style) => style.paragraphProperties),
    wordStyles.defaultParagraphProperties,
  ];
  const inheritedStyleRunProperties = [
    ...collectStyleRunProperties(wordStyles, styleChain),
    wordStyles.defaultRunProperties,
  ];
  const samePrevStyle = Boolean(paragraphStyleId && flowState.prevStyleId === paragraphStyleId);
  const hasCtxSpacing = resolvedWordToggle(paragraphProperties, "contextualSpacing");
  // Paragraph mark <w:pPr><w:rPr> must not override run style inheritance from <w:style>/<w:docDefaults>
  const paragraphStyle = wordParagraphStyle(
    paragraphProperties,
    inheritedStyleRunProperties,
    styleChain,
    paragraphStyleId,
    wordStyles,
    samePrevStyle && hasCtxSpacing,
  );
  flowState.prevStyleId = paragraphStyleId || undefined;
  let content = await renderWordInlineChildren(
    paragraph,
    zip,
    relationships,
    resolveTarget,
    wordStyles,
    inheritedStyleRunProperties,
    paragraphStyle.baseline,
  );
  const sectionBreak = directChild(properties ?? document.createElement("div"), "sectPr");
  const sectionBreakType = wordAttribute(directChild(sectionBreak ?? document.createElement("div"), "type"), "val") ?? "nextPage";

  // Collapse standalone explicit page break paragraphs (e.g. <w:p><w:r><w:br w:type="page"/></w:r></w:p>)
  const strippedBreakProbe = content
    .replace(/<span\b[^>]*data-page-break="true"[^>]*><\/span>/gi, "")
    .replace(/<br\s*\/?\s*>/gi, "")
    .trim();
  const hasInlineBreakOnly =
    content.includes('data-page-break="true"') && !strippedBreakProbe;
  if (hasInlineBreakOnly && !sectionBreak) {
    return '<div data-page-break="true"></div>';
  }

  const attrs: string[] = [
    `data-style="${escapeHtml(paragraphStyle.editorStyleName)}"`,
    `data-style-name="${escapeHtml(paragraphStyle.editorStyleName)}"`,
  ];
  if (paragraphStyle.docxStyleId) {
    attrs.push(`data-docx-style-id="${escapeHtml(paragraphStyle.docxStyleId)}"`);
  }
  if (paragraphStyle.docxStyleName) {
    attrs.push(`data-docx-style-name="${escapeHtml(paragraphStyle.docxStyleName)}"`);
  }
  if (paragraphStyle.lineRule) {
    attrs.push(`data-docx-line-rule="${escapeHtml(paragraphStyle.lineRule)}"`);
  }
  if (wordStyles.isFootnoteContext) {
    attrs.push('data-footnote="true"');
  }

  const styleAttr = paragraphStyle.style ? ` style="${escapeHtml(paragraphStyle.style)}"` : "";
  const isEmpty = !content.replace(/<br\s*\/?\s*>/gi, "").trim();
  if (isEmpty && !paragraphStyle.breakBefore && !sectionBreak) {
    return `<p ${attrs.join(" ")}${styleAttr}><br/></p>`;
  }

  const prefix = paragraphStyle.breakBefore ? '<div data-page-break="true"></div>' : "";
  const numPr = resolvedWordProperties(paragraphProperties, "numPr");
  const numberId = wordValue(numPr, "numId");
  const listLevel = wordValue(numPr, "ilvl", "0");
  const listFormat = numberId ? listFormats.get(numberId) : undefined;

  const hasWordHeadingAutoNumber =
    paragraphStyle.headingLevel !== null &&
    Boolean(numberId) &&
    numberId !== "0" &&
    listFormat === "number";

  if (paragraphStyle.headingLevel === null) {
    if (listFormat === "bullet") {
      const liStyleAttr = paragraphStyle.style ? ` style="${escapeHtml(paragraphStyle.style)}"` : "";
      const ulStyleAttr = paragraphStyle.listStyle ? ` style="${escapeHtml(paragraphStyle.listStyle)}"` : "";
      return `${prefix}<ul data-list-num-id="${escapeHtml(numberId)}" data-list-level="${escapeHtml(listLevel)}"${ulStyleAttr}><li${liStyleAttr}>${content || "<br/>"}</li></ul>${sectionBreak && sectionBreakType !== "continuous" ? '<div data-page-break="true"></div>' : ""}`;
    }
    if (listFormat === "number") {
      const listStart = (listCounters.get(numberId!) ?? 0) + 1;
      listCounters.set(numberId!, listStart);
      const liStyleAttr = paragraphStyle.style ? ` style="${escapeHtml(paragraphStyle.style)}"` : "";
      const olStyleAttr = paragraphStyle.listStyle ? ` style="${escapeHtml(paragraphStyle.listStyle)}"` : "";
      return `${prefix}<ol start="${listStart}" data-list-num-id="${escapeHtml(numberId)}" data-list-level="${escapeHtml(listLevel)}"${olStyleAttr}><li${liStyleAttr}>${content || "<br/>"}</li></ol>${sectionBreak && sectionBreakType !== "continuous" ? '<div data-page-break="true"></div>' : ""}`;
    }
  } else if (hasWordHeadingAutoNumber) {
    const lvl = paragraphStyle.headingLevel;
    wordStyles.headingCounters[lvl - 1]++;
    for (let idx = lvl; idx < 9; idx++) wordStyles.headingCounters[idx] = 0;
    const expectedNum = wordStyles.headingCounters.slice(0, lvl).join(".");
    content = stripDuplicateHeadingPrefix(content, expectedNum);
  }

  const tag = paragraphStyle.tag;
  if (paragraphStyle.headingLevel !== null && paragraphStyle.headingLevel >= 7) {
    attrs.push(`data-heading-level="${paragraphStyle.headingLevel}"`);
  }
  if (paragraphStyle.headingLevel !== null && !hasWordHeadingAutoNumber) {
    attrs.push('data-heading-numbering="none"');
  }

  const attrStr = attrs.length ? ` ${attrs.join(" ")}` : "";
  const suffix = sectionBreak && sectionBreakType !== "continuous" ? '<div data-page-break="true"></div>' : "";
  return `${prefix}<${tag}${attrStr}${styleAttr}>${content || "<br/>"}</${tag}>${suffix}`;
}

async function renderWordFootnotesSection(
  zip: JSZip,
  relationships: Map<string, WordRelationship>,
  resolveTarget: ResolveTarget,
  listFormats: Map<string, WordListFormat>,
  listCounters: Map<string, number>,
  wordStyles: WordStyleContext,
): Promise<string> {
  if (wordStyles.footnotesById.size === 0) return "";
  const fnContext: WordStyleContext = {
    ...wordStyles,
    isFootnoteContext: true,
  };
  const blocks: string[] = [];
  for (const [, fnEl] of wordStyles.footnotesById.entries()) {
    const rendered = (
      await renderWordBlocks(fnEl, zip, relationships, resolveTarget, listFormats, listCounters, fnContext)
    ).trim();
    if (rendered && rendered !== "<p><br/></p>") {
      blocks.push(rendered);
    }
  }
  return blocks.join("");
}

async function renderWordInlineChildren(
  parent: Element,
  zip: JSZip,
  relationships: Map<string, WordRelationship>,
  resolveTarget: ResolveTarget,
  wordStyles: WordStyleContext,
  paragraphRunProperties: Array<Element | undefined>,
  paragraphBaseline?: ParagraphBaselineStyle,
): Promise<string> {
  const parts: string[] = [];
  for (const child of Array.from(parent.children)) {
    if (child.localName === "pPr") continue;
    if (child.localName === "r") {
      const properties = directChild(child, "rPr");
      const runStyleId = wordValue(properties, "rStyle");
      const runStyleChain = wordStyleChain(wordStyles, runStyleId, "character");
      const runOnlyProperties = [properties, ...runStyleChain.map((style) => style.runProperties)];
      const runProperties = [...runOnlyProperties, ...paragraphRunProperties];
      const runParts: string[] = [];
      for (const item of Array.from(child.children)) {
        if (item.localName === "rPr") continue;
        if (matchesWordTag(item, "delText")) continue;
        if (matchesWordTag(item, "AlternateContent")) {
          const branch = resolveAlternateContentBranch(item);
          if (branch) {
            for (const branchChild of Array.from(branch.children)) {
              if (branchChild.localName === "drawing" || branchChild.localName === "pict") {
                const image = await renderWordImage(branchChild, zip, relationships, resolveTarget);
                const textBoxes = Array.from(branchChild.getElementsByTagNameNS("*", "txbxContent")).filter(
                  (tb) => !tb.closest("mc\\:Fallback, Fallback") || !tb.closest("mc\\:AlternateContent, AlternateContent")?.querySelector("Choice")
                );
                const renderedTextBoxes = await Promise.all(textBoxes.map((textBox) =>
                  renderWordBlocks(textBox, zip, relationships, resolveTarget, new Map(), new Map(), wordStyles),
                ));
                runParts.push(image, ...renderedTextBoxes);
              }
            }
          }
        } else if (item.localName === "t") {
          runParts.push(escapeHtml(item.textContent ?? ""));
        } else if (item.localName === "tab") {
          runParts.push("&#9;");
        } else if (item.localName === "footnoteReference" || item.localName === "endnoteReference") {
          const refId = wordAttribute(item, "id");
          if (refId) {
            runParts.push(`<sup>${escapeHtml(refId)}</sup>`);
          }
        } else if (item.localName === "br" || item.localName === "cr") {
          if (wordAttribute(item, "type") === "page") runParts.push('<span data-page-break="true"></span>');
          else runParts.push("<br/>");
        } else if (item.localName === "lastRenderedPageBreak" || item.nodeName.toLowerCase().endsWith("lastrenderedpagebreak")) {
          // Word layout hint only — ignore so inline headings/paragraphs are never split or duplicated
          continue;
        } else if (item.localName === "drawing" || item.localName === "pict") {
          const image = await renderWordImage(item, zip, relationships, resolveTarget);
          const allTextBoxes = Array.from(item.getElementsByTagNameNS("*", "txbxContent"));
          const textBoxes = allTextBoxes.filter((tb) => {
            const altParent = tb.closest("AlternateContent, mc\\:AlternateContent");
            if (altParent && tb.closest("Fallback, mc\\:Fallback") && directChild(altParent, "Choice")) {
              return false;
            }
            return !tb.parentElement?.closest("txbxContent, w\\:txbxContent");
          });
          const renderedTextBoxes = await Promise.all(textBoxes.map((textBox) =>
            renderWordBlocks(textBox, zip, relationships, resolveTarget, new Map(), new Map(), wordStyles),
          ));
          runParts.push(image, ...renderedTextBoxes);
        }
      }
      let content = runParts.join("");
      if (!content) continue;

      const boldOverride = resolvedWordToggleState(runOnlyProperties, "b");
      const italicOverride = resolvedWordToggleState(runOnlyProperties, "i");
      const underlineOverride = resolvedWordValue(runOnlyProperties, "u");
      const baseBold = paragraphBaseline?.bold ?? false;
      const baseItalic = paragraphBaseline?.italic ?? false;
      const baseUnderline = paragraphBaseline?.underline ?? false;

      if (boldOverride === "on" && !baseBold) {
        content = `<strong>${content}</strong>`;
      }
      if (italicOverride === "on" && !baseItalic) {
        content = `<em>${content}</em>`;
      }
      if (underlineOverride && underlineOverride !== "none" && !baseUnderline) {
        content = `<u>${content}</u>`;
      }
      if (resolvedWordToggle(runProperties, "strike") || resolvedWordToggle(runProperties, "dstrike")) {
        content = `<s>${content}</s>`;
      }

      const style: string[] = [];
      if (boldOverride === "off" && baseBold) style.push("font-weight:400");
      if (italicOverride === "off" && baseItalic) style.push("font-style:normal");
      if (underlineOverride === "none" && baseUnderline) style.push("text-decoration:none");

      const runColor = resolveWordColor(runOnlyProperties, wordStyles);
      if (runColor && runColor !== paragraphBaseline?.color) {
        style.push(`color:${runColor}`);
      }

      const highlight = resolvedWordValue(runProperties, "highlight");
      const shading = resolvedWordProperties(runProperties, "shd");
      const shadingFill = wordAttribute(shading, "fill");
      if (/^[0-9a-f]{6}$/i.test(highlight)) style.push(`background-color:#${highlight}`);
      else if (highlight && highlight !== "none") style.push(`background-color:${highlight}`);
      if (shadingFill && /^[0-9a-f]{6}$/i.test(shadingFill)) style.push(`background-color:#${shadingFill}`);

      const runSizePt = resolveWordFontSizePt(runOnlyProperties);
      if (runSizePt !== undefined && runSizePt !== paragraphBaseline?.fontSizePt) {
        style.push(`font-size:${runSizePt}pt`);
      }

      const runFont = resolveWordFontFromProperties(runOnlyProperties, wordStyles);
      if (runFont && runFont !== paragraphBaseline?.fontFamily) {
        style.push(`font-family:${runFont.replace(/['"]/g, "").trim()}, Calibri, sans-serif`);
      }

      if (resolvedWordToggle(runOnlyProperties, "caps")) style.push("text-transform:uppercase");
      if (resolvedWordToggle(runOnlyProperties, "smallCaps")) style.push("font-variant:small-caps");
      const charSpacing = Number(resolvedWordValue(runOnlyProperties, "spacing"));
      if (charSpacing) style.push(`letter-spacing:${charSpacing / 20}pt`);

      if (style.length) content = `<span style="${escapeHtml(style.join(";"))}">${content}</span>`;
      const verticalAlignment = resolvedWordValue(runProperties, "vertAlign");
      if (verticalAlignment === "superscript") content = `<sup>${content}</sup>`;
      else if (verticalAlignment === "subscript") content = `<sub>${content}</sub>`;
      parts.push(content);
    } else if (child.localName === "hyperlink") {
      const relId = wordAttribute(child, "id");
      const rel = relId ? relationships.get(relId) : undefined;
      const content = await renderWordInlineChildren(
        child,
        zip,
        relationships,
        resolveTarget,
        wordStyles,
        paragraphRunProperties,
        paragraphBaseline,
      );
      parts.push(rel?.external && /^https?:|^mailto:/i.test(rel.target)
        ? `<a href="${escapeHtml(rel.target)}">${content}</a>`
        : content);
    } else if (matchesWordTag(child, "del") || matchesWordTag(child, "moveFrom")) {
      continue;
    } else if (matchesWordTag(child, "AlternateContent")) {
      const branch = resolveAlternateContentBranch(child);
      if (branch) {
        parts.push(await renderWordInlineChildren(
          branch,
          zip,
          relationships,
          resolveTarget,
          wordStyles,
          paragraphRunProperties,
          paragraphBaseline,
        ));
      }
    } else if (child.localName === "lastRenderedPageBreak" || child.nodeName.toLowerCase().endsWith("lastrenderedpagebreak")) {
      continue;
    } else if (child.localName === "br" || child.localName === "cr") {
      if (wordAttribute(child, "type") === "page") parts.push('<span data-page-break="true"></span>');
      else parts.push("<br/>");
    } else if (["sdt", "sdtcontent", "customxml", "smarttag", "ins", "moveto", "dir", "bdo", "fldsimple", "ruby", "rt", "flddata"].includes(child.localName?.toLowerCase() || child.nodeName.replace(/^.*:/, "").toLowerCase())) {
      parts.push(await renderWordInlineChildren(
        child,
        zip,
        relationships,
        resolveTarget,
        wordStyles,
        paragraphRunProperties,
        paragraphBaseline,
      ));
    }
  }
  return parts.join("");
}

async function renderWordImage(
  drawing: Element,
  zip: JSZip,
  relationships: Map<string, WordRelationship>,
  resolveTarget: ResolveTarget,
): Promise<string> {
  // Word normally stores modern pictures as DrawingML blips. Older DOCX files
  // use VML imagedata references, so support both relationship forms.
  const imageRef = drawing.getElementsByTagNameNS("*", "blip")[0]
    ?? drawing.getElementsByTagNameNS("*", "imagedata")[0];
  const relId = wordAttribute(imageRef, "embed")
    || wordAttribute(imageRef, "link")
    || wordAttribute(imageRef, "id");
  const rel = relId ? relationships.get(relId) : undefined;
  if (!rel || rel.external) return "";
  const imagePath = resolveTarget(rel.target);
  const imageFile = zip.file(imagePath);
  if (!imageFile) return "";
  const extension = imagePath.split(".").pop()?.toLowerCase() ?? "png";
  const mimeByExtension: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    bmp: "image/bmp",
    webp: "image/webp",
    svg: "image/svg+xml",
  };
  const mime = mimeByExtension[extension];
  if (!mime) {
    console.warn(`Skipping unsupported embedded Word image format: ${extension}`);
    return "";
  }

  const data = await imageFile.async("base64");
  const extent = drawing.getElementsByTagNameNS("*", "extent")[0];
  let width = Number(extent?.getAttribute("cx")) / 9525;
  let height = Number(extent?.getAttribute("cy")) / 9525;

  // Legacy VML stores display dimensions in the shape's CSS style instead of
  // a DrawingML extent. Convert the common Word units into CSS pixels.
  if (!(width > 0) || !(height > 0)) {
    const shape = drawing.getElementsByTagNameNS("*", "shape")[0];
    const shapeStyle = wordAttribute(shape, "style") ?? "";
    const toPixels = (raw: string | undefined) => {
      if (!raw) return 0;
      const match = /^\s*(-?\d+(?:\.\d+)?)(px|pt|in|cm|mm)?\s*$/i.exec(raw);
      if (!match) return 0;
      const value = Number(match[1]);
      const unit = (match[2] ?? "pt").toLowerCase();
      const factor = unit === "px" ? 1 : unit === "in" ? 96 : unit === "cm" ? 96 / 2.54 : unit === "mm" ? 96 / 25.4 : 96 / 72;
      return value * factor;
    };
    const shapeWidth = /(?:^|;)\s*width\s*:\s*([^;]+)/i.exec(shapeStyle)?.[1];
    const shapeHeight = /(?:^|;)\s*height\s*:\s*([^;]+)/i.exec(shapeStyle)?.[1];
    if (!(width > 0)) width = toPixels(shapeWidth);
    if (!(height > 0)) height = toPixels(shapeHeight);
  }

  const styles = ["max-width:100%", "object-fit:contain", "vertical-align:middle"];
  const widthAttr = width > 0 && Number.isFinite(width) ? ` width="${Math.round(width)}"` : "";
  const heightAttr = height > 0 && Number.isFinite(height) ? ` height="${Math.round(height)}"` : "";
  if (width > 0 && Number.isFinite(width)) styles.push(`width:${Math.round(width * 100) / 100}px`);
  if (height > 0 && Number.isFinite(height)) {
    styles.push(`height:${Math.round(height * 100) / 100}px`);
  } else {
    styles.push("height:auto");
  }

  // Floating Word pictures use anchor/wrap elements. Preserve all 7 Word wrapping modes
  // cleanly with data-wrap-mode attributes and matching layout CSS.
  const anchorEl = drawing.getElementsByTagNameNS("*", "anchor")[0];
  const isAnchored = Boolean(anchorEl);
  const behindDoc = anchorEl ? wordAttribute(anchorEl, "behindDoc") === "1" : false;
  const horizontalPosition = drawing.getElementsByTagNameNS("*", "positionH")[0];
  const verticalPosition = drawing.getElementsByTagNameNS("*", "positionV")[0];
  const horizontalAlignment = directChild(horizontalPosition ?? document.createElement("div"), "align")?.textContent?.trim().toLowerCase();
  const hasWrapSquare = drawing.getElementsByTagNameNS("*", "wrapSquare").length > 0;
  const hasWrapTight = drawing.getElementsByTagNameNS("*", "wrapTight").length > 0;
  const hasWrapThrough = drawing.getElementsByTagNameNS("*", "wrapThrough").length > 0;
  const hasTopBottomWrap = drawing.getElementsByTagNameNS("*", "wrapTopAndBottom").length > 0;
  const hasWrapNone = drawing.getElementsByTagNameNS("*", "wrapNone").length > 0;

  const distance = (name: string) => {
    const value = Number(wordAttribute(drawing, name) ?? (anchorEl ? wordAttribute(anchorEl, name) : null));
    return Number.isFinite(value) && value > 0 ? value / 9525 : 0;
  };
  const distanceTop = distance("distT");
  const distanceRight = distance("distR");
  const distanceBottom = distance("distB");
  const distanceLeft = distance("distL");

  let wrapMode = "inline";
  let wrapAlign = horizontalAlignment === "right" ? "right" : horizontalAlignment === "center" ? "center" : "left";

  if (!isAnchored) {
    wrapMode = "inline";
    styles.push("display:inline-block");
  } else if (hasWrapSquare || hasWrapTight || hasWrapThrough) {
    wrapMode = hasWrapTight ? "tight" : hasWrapThrough ? "through" : "square";
    if (horizontalAlignment === "center") {
      wrapAlign = "center";
      styles.push("display:block", `margin:${distanceTop}px auto ${distanceBottom}px`);
    } else {
      const floatSide = horizontalAlignment === "right" ? "right" : "left";
      wrapAlign = floatSide;
      const topM = distanceTop || 4;
      const botM = distanceBottom || 8;
      const sideGutter = floatSide === "right" ? `${distanceLeft || 12}px` : `${distanceRight || 12}px`;
      styles.push(
        "display:block",
        `float:${floatSide}`,
        floatSide === "right"
          ? `margin:${topM}px ${distanceRight}px ${botM}px ${sideGutter}`
          : `margin:${topM}px ${sideGutter} ${botM}px ${distanceLeft}px`,
      );
      if (wrapMode === "tight") {
        styles.push("shape-outside:inset(0 round 12px)", "shape-margin:6px");
      } else if (wrapMode === "through") {
        styles.push("shape-outside:polygon(0 0,94% 0,100% 50%,94% 100%,0 100%)", "shape-margin:3px");
      }
    }
  } else if (hasTopBottomWrap || (!hasWrapNone && horizontalAlignment === "center")) {
    wrapMode = "topBottom";
    styles.push("display:block", "clear:both", `margin:${distanceTop || 12}px auto ${distanceBottom || 12}px`);
  } else if (hasWrapNone || behindDoc) {
    wrapMode = behindDoc ? "behind" : "inFront";
    const xOffset = Number(directChild(horizontalPosition ?? document.createElement("div"), "posOffset")?.textContent) / 9525;
    const yOffset = Number(directChild(verticalPosition ?? document.createElement("div"), "posOffset")?.textContent) / 9525;
    const leftPx = Number.isFinite(xOffset) ? Math.round(xOffset) : 0;
    const topPx = Number.isFinite(yOffset) ? Math.round(yOffset) : 0;
    styles.push(
      "position:absolute",
      `left:${leftPx}px`,
      `top:${topPx}px`,
      "display:block",
      "float:none",
      "margin:0",
      `z-index:${behindDoc ? -1 : 25}`,
    );
  } else {
    wrapMode = "square";
    styles.push("display:block", "float:left", "margin:4px 12px 8px 0");
  }

  // Page-relative anchors override position if explicit page coordinates were stored
  if (isAnchored
    && wordAttribute(horizontalPosition, "relativeFrom") === "page"
    && wordAttribute(verticalPosition, "relativeFrom") === "page"
    && (wrapMode === "behind" || wrapMode === "inFront" || !hasWrapSquare && !hasWrapTight && !hasWrapThrough && !hasTopBottomWrap)) {
    const x = Number(directChild(horizontalPosition!, "posOffset")?.textContent) / 9525;
    const y = Number(directChild(verticalPosition!, "posOffset")?.textContent) / 9525;
    if (Number.isFinite(x) && Number.isFinite(y)) {
      if (wrapMode !== "behind" && wrapMode !== "inFront") {
        wrapMode = behindDoc ? "behind" : "inFront";
      }
      styles.push(
        "position:absolute",
        `left:${Math.round(x)}px`,
        `top:${Math.round(y)}px`,
        "display:block",
        "float:none",
        "margin:0",
        `z-index:${wrapMode === "behind" ? -1 : 25}`,
      );
    }
  }

  const properties = drawing.getElementsByTagNameNS("*", "docPr")[0]
    ?? drawing.getElementsByTagNameNS("*", "cNvPr")[0];
  const alt = wordAttribute(properties, "descr") || wordAttribute(properties, "title") || "Imported image";
  return `<img data-wrap-mode="${wrapMode}" data-wrap-align="${wrapAlign}"${widthAttr}${heightAttr} src="data:${mime};base64,${data}" alt="${escapeHtml(alt)}" style="${styles.join(";")}"/>`;
}

function collectDirectWordElements(parent: Element, targetTag: string, stopAtTag: string): Element[] {
  const result: Element[] = [];
  for (const child of Array.from(parent.children)) {
    if (matchesWordTag(child, targetTag)) {
      result.push(child);
    } else if (matchesWordTag(child, "AlternateContent")) {
      const branch = resolveAlternateContentBranch(child);
      if (branch) {
        result.push(...collectDirectWordElements(branch, targetTag, stopAtTag));
      }
    } else if (!matchesWordTag(child, stopAtTag) && !matchesWordTag(child, "del") && !matchesWordTag(child, "moveFrom")) {
      result.push(...collectDirectWordElements(child, targetTag, stopAtTag));
    }
  }
  return result;
}

function parseWordCellBorders(borderContainer: Element | undefined): Partial<Record<"top" | "right" | "bottom" | "left" | "insideH" | "insideV", string>> {
  const out: Partial<Record<"top" | "right" | "bottom" | "left" | "insideH" | "insideV", string>> = {};
  if (!borderContainer) return out;
  for (const side of ["top", "right", "bottom", "left", "insideH", "insideV"] as const) {
    const b = directChild(borderContainer, side);
    if (!b) continue;
    const bType = wordAttribute(b, "val");
    if (!bType) continue;
    if (bType === "none" || bType === "nil") {
      out[side] = "none";
      continue;
    }
    const sz = Number(wordAttribute(b, "sz"));
    const px = Number.isFinite(sz) && sz > 0 ? Math.max(0.5, sz / 6) : 1;
    const rawColor = wordAttribute(b, "color");
    const color = rawColor && /^[0-9a-f]{6}$/i.test(rawColor) ? `#${rawColor}` : "#000000";
    const cssStyle = bType === "double" ? "double" : bType.includes("dash") ? "dashed" : bType === "dotted" ? "dotted" : "solid";
    out[side] = `${px}px ${cssStyle} ${color}`;
  }
  return out;
}

function parseWordTableMargins(marEl: Element | undefined): Partial<Record<"top" | "right" | "bottom" | "left", string>> {
  const out: Partial<Record<"top" | "right" | "bottom" | "left", string>> = {};
  if (!marEl) return out;
  for (const side of ["top", "right", "bottom", "left"] as const) {
    const node = directChild(marEl, side);
    if (!node) continue;
    const w = Number(wordAttribute(node, "w"));
    const type = (wordAttribute(node, "type") || "dxa").toLowerCase();
    if (Number.isFinite(w) && w >= 0 && (type === "dxa" || type === "")) {
      out[side] = `${Math.round((w / 20) * 100) / 100}pt`;
    }
  }
  return out;
}

async function renderWordTable(
  table: Element,
  zip: JSZip,
  relationships: Map<string, WordRelationship>,
  resolveTarget: ResolveTarget,
  listFormats: Map<string, WordListFormat>,
  listCounters: Map<string, number>,
  wordStyles: WordStyleContext,
): Promise<string> {
  const theadRows: string[] = [];
  const bodyRows: string[] = [];
  const wordRows = collectDirectWordElements(table, "tr", "tbl");

  // Read outer table properties (<w:tblPr>)
  const tblPr = directChild(table, "tblPr");
  const tblWEl = tblPr ? directChild(tblPr, "tblW") : undefined;
  const tblWVal = Number(wordAttribute(tblWEl, "w"));
  const tblWType = (wordAttribute(tblWEl, "type") || "dxa").toLowerCase();
  const tableWidthCss =
    Number.isFinite(tblWVal) && tblWVal > 0
      ? tblWType === "pct"
        ? `${Math.min(100, Math.round((tblWVal / 50) * 100) / 100)}%`
        : tblWType === "dxa"
          ? `${Math.round(tblWVal / 15)}px`
          : "100%"
      : "100%";

  const tblAlign = wordValue(tblPr, "jc");
  const tblMarginAlign =
    tblAlign === "center"
      ? "margin-left:auto;margin-right:auto;"
      : tblAlign === "right" || tblAlign === "end"
        ? "margin-left:auto;margin-right:0;"
        : "margin-left:0;margin-right:auto;";

  const tblDefaultPad = parseWordTableMargins(tblPr ? directChild(tblPr, "tblCellMar") : undefined);
  const tblBorders = parseWordCellBorders(tblPr ? directChild(tblPr, "tblBorders") : undefined);

  // Read grid columns strictly from THIS table's direct <w:tblGrid>
  const tblGrid = directChild(table, "tblGrid");
  const gridCols = tblGrid ? Array.from(tblGrid.children).filter((c) => matchesWordTag(c, "gridCol")) : [];
  const gridWidthsDxa: number[] = [];
  for (const col of gridCols) {
    const w = Number(wordAttribute(col, "w"));
    if (w > 0) gridWidthsDxa.push(w);
  }
  const totalDxa = gridWidthsDxa.reduce((a, b) => a + b, 0);
  const colPercentages = gridWidthsDxa.map((w) => (totalDxa > 0 ? (w / totalDxa) * 100 : 0));

  for (const [rowIndex, row] of wordRows.entries()) {
    const cells: string[] = [];
    let columnIndex = 0;
    const wordCells = collectDirectWordElements(row, "tc", "tbl");

    const trPr = directChild(row, "trPr");
    const isHeaderRow = Boolean(trPr && directChild(trPr, "tblHeader"));
    const cantSplit = Boolean(trPr && directChild(trPr, "cantSplit"));
    const trHeightEl = trPr ? directChild(trPr, "trHeight") : undefined;
    const trHeightTwips = Number(wordAttribute(trHeightEl, "val"));
    const trStyleParts: string[] = [];
    if (Number.isFinite(trHeightTwips) && trHeightTwips > 0) {
      trStyleParts.push(`height:${Math.round((trHeightTwips / 15) * 100) / 100}px`);
    }
    if (cantSplit) {
      trStyleParts.push("break-inside:avoid");
    }
    const trStyleAttr = trStyleParts.length ? ` style="${trStyleParts.join(";")}"` : "";

    for (let cIdx = 0; cIdx < wordCells.length; cIdx++) {
      const cell = wordCells[cIdx];
      const cellProperties = directChild(cell, "tcPr");
      const span = Number(wordValue(cellProperties, "gridSpan", "1"));
      const firstColumn = columnIndex;
      columnIndex += span;
      const verticalMerge = directChild(cellProperties ?? document.createElement("div"), "vMerge");
      if (verticalMerge && wordAttribute(verticalMerge, "val") !== "restart") continue;
      let rowSpan = 1;
      if (verticalMerge) {
        for (let nextRowIndex = rowIndex + 1; nextRowIndex < wordRows.length; nextRowIndex += 1) {
          let nextColumn = 0;
          const nextCells = collectDirectWordElements(wordRows[nextRowIndex], "tc", "tbl");
          const continuation = nextCells.find((nextCell) => {
            const nextSpan = Number(wordValue(directChild(nextCell, "tcPr"), "gridSpan", "1"));
            const matchesColumn = nextColumn === firstColumn;
            nextColumn += nextSpan;
            return matchesColumn;
          });
          const continuationProperties = continuation && directChild(continuation, "tcPr");
          const continuationMerge = directChild(continuationProperties ?? document.createElement("div"), "vMerge");
          if (!continuationMerge || wordAttribute(continuationMerge, "val") === "restart") break;
          rowSpan += 1;
        }
      }
      const cellContent = await renderWordBlocks(cell, zip, relationships, resolveTarget, listFormats, listCounters, wordStyles);
      const fill = wordValue(cellProperties, "shd");
      const background = /^[0-9a-f]{6}$/i.test(fill) ? `background-color:#${fill};` : "";

      const cellPad = parseWordTableMargins(cellProperties ? directChild(cellProperties, "tcMar") : undefined);
      const padT = cellPad.top ?? tblDefaultPad.top ?? "4px";
      const padR = cellPad.right ?? tblDefaultPad.right ?? "8px";
      const padB = cellPad.bottom ?? tblDefaultPad.bottom ?? "4px";
      const padL = cellPad.left ?? tblDefaultPad.left ?? "8px";
      const padCss = `padding-top:${padT};padding-right:${padR};padding-bottom:${padB};padding-left:${padL};`;

      const tcBorders = parseWordCellBorders(cellProperties ? directChild(cellProperties, "tcBorders") : undefined);
      const bTop = tcBorders.top ?? (rowIndex === 0 ? tblBorders.top : tblBorders.insideH) ?? "1px solid #cbd5e1";
      const bBottom = tcBorders.bottom ?? (rowIndex + rowSpan >= wordRows.length ? tblBorders.bottom : tblBorders.insideH) ?? "1px solid #cbd5e1";
      const bLeft = tcBorders.left ?? (firstColumn === 0 ? tblBorders.left : tblBorders.insideV) ?? "1px solid #cbd5e1";
      const bRight = tcBorders.right ?? (cIdx === wordCells.length - 1 ? tblBorders.right : tblBorders.insideV) ?? "1px solid #cbd5e1";
      const borderCss = `border-top:${bTop};border-right:${bRight};border-bottom:${bBottom};border-left:${bLeft};`;

      const vAlignRaw = wordValue(cellProperties, "vAlign").toLowerCase();
      const vAlignCss = vAlignRaw === "center" ? "middle" : vAlignRaw === "bottom" ? "bottom" : "top";

      let widthCss = "";
      if (colPercentages.length > 0 && colPercentages[firstColumn]) {
        let spanPercent = 0;
        for (let s = 0; s < span && firstColumn + s < colPercentages.length; s++) {
          spanPercent += colPercentages[firstColumn + s];
        }
        if (spanPercent > 0) {
          widthCss = `width:${spanPercent.toFixed(2)}%;max-width:${spanPercent.toFixed(2)}%;`;
        }
      }

      const cellTag = isHeaderRow ? "th" : "td";
      const cleanContent = cellContent && cellContent.trim() ? cellContent : "<p style='margin:0;padding:0;'><br/></p>";
      cells.push(`<${cellTag}${span > 1 ? ` colspan="${span}"` : ""}${rowSpan > 1 ? ` rowspan="${rowSpan}"` : ""} style="${borderCss}${padCss}vertical-align:${vAlignCss};box-sizing:border-box;min-width:0px;word-break:break-word;overflow-wrap:anywhere;${widthCss}${background}">${cleanContent}</${cellTag}>`);
    }
    const rowHtml = `<tr${trStyleAttr}>${cells.join("")}</tr>`;
    if (isHeaderRow) theadRows.push(rowHtml);
    else bodyRows.push(rowHtml);
  }
  let colgroup = "";
  if (colPercentages.length > 0) {
    colgroup = `<colgroup>${colPercentages.map((pct) => `<col style="width:${pct.toFixed(2)}%;">`).join("")}</colgroup>`;
  }
  const theadHtml = theadRows.length > 0 ? `<thead>${theadRows.join("")}</thead>` : "";
  const tbodyHtml = bodyRows.length > 0 ? `<tbody>${bodyRows.join("")}</tbody>` : "";
  return `<table class="editor-table editor-table-default" data-table="true" data-table-layout="window" style="border-collapse:collapse;margin-top:0pt;margin-bottom:0pt;width:${tableWidthCss};table-layout:fixed;${tblMarginAlign}max-width:100%;box-sizing:border-box;">${colgroup}${theadHtml}${tbodyHtml}</table>`;
}

function sanitizeImportedHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("script,style,iframe,object,embed,link,meta,base").forEach((node) => node.remove());
  const allowed = new Set([
    "class", "style", "href", "src", "alt", "title", "width", "height", "colspan", "rowspan",
    "start", "type", "data-page-break", "data-imported-pdf-page", "data-source-page",
    "data-table", "data-table-layout", "data-active-table", "border", "cellpadding", "cellspacing",
    "valign", "align",
    "data-style", "data-style-name", "data-docx-style-id", "data-docx-style-name",
    "data-docx-line-rule", "data-continued-paragraph", "data-continued-table", "data-continued-list",
    "data-list-num-id", "data-list-level",
    "data-heading-level", "data-heading", "data-heading-numbering", "data-footnote", "role", "aria-level",
    "data-wrap-mode", "data-wrap-align", "data-picture-figure", "data-picture-id",
    "data-picture-selected", "data-picture-config", "contenteditable"
  ]);
  doc.body.querySelectorAll("*").forEach((element) => {
    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.name.toLowerCase();
      if (name.startsWith("on") || !allowed.has(name)) {
        element.removeAttribute(attribute.name);
        continue;
      }
      if (name === "href" && !/^(https?:|mailto:|#)/i.test(attribute.value.trim())) element.removeAttribute(attribute.name);
      if (name === "src" && !/^data:image\/(png|jpe?g|gif|bmp|webp|svg\+xml);base64,/i.test(attribute.value.trim())) element.removeAttribute(attribute.name);
      if (name === "style") {
        const safe = attribute.value.split(";").filter((declaration) =>
          /^(color|background-color|font-family|font-size|font-weight|font-style|font-variant|text-transform|text-decoration|text-align|text-indent|letter-spacing|margin|margin-(top|bottom|left|right)|padding|padding-(top|bottom|left|right)|border|border-(top|bottom|left|right)|border-collapse|width|max-width|height|line-height|vertical-align|object-fit|display|float|clear|position|left|top|z-index|transform|shape-outside|shape-margin|user-select|table-layout|box-sizing|word-break|overflow-wrap|direction|break-after|break-inside)\s*:/i.test(declaration.trim())
          && !/url\s*\(|expression\s*\(/i.test(declaration)
        );
        if (safe.length) element.setAttribute("style", safe.join(";"));
        else element.removeAttribute("style");
      }
    }
  });

  // Normalize tables safely while preserving imported Word borders, padding, and paragraph spacing
  doc.body.querySelectorAll("table").forEach((tbl) => {
    tbl.setAttribute("data-table", "true");
    if (!tbl.getAttribute("data-table-layout")) {
      tbl.setAttribute("data-table-layout", "window");
    }
    const currentClass = tbl.getAttribute("class") || "";
    if (!currentClass.includes("editor-table")) {
      tbl.setAttribute("class", `editor-table editor-table-default ${currentClass}`.trim());
    }
    const tblStyle = tbl.getAttribute("style") || "";
    if (!tblStyle.includes("border-collapse")) {
      tbl.style.borderCollapse = "collapse";
    }
    if (!tblStyle.includes("width")) {
      tbl.style.width = "100%";
      tbl.style.tableLayout = "fixed";
    }
    tbl.querySelectorAll("td, th").forEach((c) => {
      const cell = c as HTMLElement;
      const cellStyle = cell.getAttribute("style") || "";
      if (!cellStyle.includes("border")) cell.style.border = "1px solid #cbd5e1";
      if (!cellStyle.includes("padding")) cell.style.padding = "4px 8px";
      if (!cellStyle.includes("vertical-align")) cell.style.verticalAlign = "top";
      cell.style.boxSizing = "border-box";
      cell.style.wordBreak = "break-word";
      cell.style.overflowWrap = "anywhere";
      if (!cell.innerHTML.trim()) {
        cell.innerHTML = "<p style='margin:0;padding:0;'><br/></p>";
      }
    });
  });

  return doc.body.innerHTML;
}

/** Render each source PDF page once and preserve its physical dimensions. */
export async function parsePdfBuffer(buffer: ArrayBuffer): Promise<{
  html: string;
  pages: string[];
  pageLayout: ImportedPageLayout;
  pageLayouts: ImportedPageLayout[];
}> {
  const [{ getDocument, GlobalWorkerOptions }, worker] = await Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]);
  GlobalWorkerOptions.workerSrc = worker.default;
  const loadingTask = getDocument({
    data: new Uint8Array(buffer),
    // PDF.js can recover usable pages from damaged page trees and streams.
    stopAtErrors: false,
    useSystemFonts: true,
    canvasMaxAreaInBytes: 64 * 1024 * 1024,
  });
  const pages: string[] = [];
  const pageLayouts: ImportedPageLayout[] = [];

  try {
    const pdf = await loadingTask.promise;
    if (!Number.isSafeInteger(pdf.numPages) || pdf.numPages < 1) {
      throw new Error("The PDF does not contain a readable page tree.");
    }

    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber).catch((error: unknown) => {
        throw new Error(`PDF page ${pageNumber} could not be read. The file may have a damaged page tree.`, { cause: error });
      });

      // 1. Try to extract real, editable text content from the PDF page
      let extractedHtml: string | null = null;
      try {
        const textContent = await page.getTextContent();
        interface PdfRawItem {
          str: string;
          transform: number[];
          fontName?: string;
          height?: number;
          width?: number;
        }
        const rawItems: PdfRawItem[] = (textContent.items as unknown[]).filter(
          (item: unknown): item is PdfRawItem => {
            const candidate = item as { str?: unknown; transform?: unknown };
            return typeof candidate?.str === "string" && Array.isArray(candidate?.transform);
          }
        );

        const totalChars = rawItems.reduce((acc: number, it: PdfRawItem) => acc + it.str.trim().length, 0);

        if (totalChars > 0) {
          const viewport1 = page.getViewport({ scale: 1 });
          const viewHeight = viewport1.height;
          const viewWidth = viewport1.width;

          interface PositionedItem {
            str: string;
            x: number;
            y: number;
            fontSize: number;
            isBold: boolean;
            isItalic: boolean;
          }

          // Convert PDF coordinates (origin at bottom-left) to browser coordinates (top-down)
          const positionedItems: PositionedItem[] = rawItems
            .filter((item: PdfRawItem) => item.str.length > 0)
            .map((item: PdfRawItem) => {
              const tx = item.transform[4] || 0;
              const ty = item.transform[5] || 0;
              const visualY = viewHeight - ty;
              const fontSize = Math.hypot(item.transform[0], item.transform[1]) || item.height || 12;
              const fontName = (item.fontName || "").toLowerCase();
              const isBold =
                fontName.includes("bold") ||
                fontName.includes("black") ||
                fontName.includes("heavy") ||
                fontName.includes("bld");
              const isItalic =
                fontName.includes("italic") ||
                fontName.includes("oblique") ||
                fontName.includes("ital");

              return {
                str: item.str,
                x: tx,
                y: visualY,
                fontSize,
                isBold,
                isItalic,
              };
            });

          // Sort items: primarily visual Y top-down, secondarily X left-to-right
          positionedItems.sort((a: PositionedItem, b: PositionedItem) => {
            const yDiff = a.y - b.y;
            if (Math.abs(yDiff) > 3) return yDiff;
            return a.x - b.x;
          });

          // Group items into lines
          interface LineData {
            y: number;
            words: PositionedItem[];
          }
          const lines: LineData[] = [];
          for (const item of positionedItems) {
            let line = lines.find((l: LineData) => Math.abs(l.y - item.y) <= Math.max(3, item.fontSize * 0.35));
            if (!line) {
              line = { y: item.y, words: [] };
              lines.push(line);
            }
            line.words.push(item);
          }

          lines.sort((a: LineData, b: LineData) => a.y - b.y);

          // Group lines into paragraphs and headings
          const htmlBlocks: string[] = [];
          let currentParagraph: string[] = [];
          let prevLineY = 0;
          let prevFontSize = 12;

          for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
            const line = lines[lineIdx];
            line.words.sort((a: PositionedItem, b: PositionedItem) => a.x - b.x);

            let lineText = "";
            for (let w = 0; w < line.words.length; w++) {
              const word = line.words[w];
              let piece = escapeHtml(word.str);
              if (word.isBold) piece = `<strong>${piece}</strong>`;
              if (word.isItalic) piece = `<em>${piece}</em>`;

              if (w > 0) {
                const prevWord = line.words[w - 1];
                if (
                  !lineText.endsWith(" ") &&
                  !word.str.startsWith(" ") &&
                  word.x > prevWord.x + prevWord.str.length * word.fontSize * 0.35
                ) {
                  lineText += " ";
                }
              }
              lineText += piece;
            }

            const cleanLine = lineText.trim();
            if (!cleanLine) continue;

            const avgFontSize =
              line.words.reduce((sum: number, w: PositionedItem) => sum + w.fontSize, 0) / (line.words.length || 1);
            const roundedPt = Math.max(6, Math.round(avgFontSize * 2) / 2);

            const verticalGap = lineIdx > 0 ? line.y - prevLineY : 0;
            const fontSizeChanged = lineIdx > 0 && Math.abs(avgFontSize - prevFontSize) >= 1.5;
            const isNewParagraph =
              verticalGap > Math.max(16, prevFontSize * 1.5) || fontSizeChanged;

            if (isNewParagraph && currentParagraph.length > 0) {
              const pSize = Math.max(6, Math.round(prevFontSize * 2) / 2);
              htmlBlocks.push(`<p data-style="Document Text" style="font-size:${pSize}pt;margin-top:0pt;margin-bottom:4pt;">${currentParagraph.join(" ")}</p>`);
              currentParagraph = [];
            }

            currentParagraph.push(cleanLine);

            prevLineY = line.y;
            prevFontSize = avgFontSize;
          }

          if (currentParagraph.length > 0) {
            const pSize = Math.max(6, Math.round(prevFontSize * 2) / 2);
            htmlBlocks.push(`<p data-style="Document Text" style="font-size:${pSize}pt;margin-top:0pt;margin-bottom:4pt;">${currentParagraph.join(" ")}</p>`);
          }

          if (htmlBlocks.length > 0) {
            extractedHtml = htmlBlocks.join("");
            const isLandscape = viewWidth > viewHeight;
            const pxWidth = Math.round(viewWidth * (96 / 72));
            const pxHeight = Math.round(viewHeight * (96 / 72));

            pages.push(extractedHtml);
            pageLayouts.push({
              orientation: isLandscape ? "landscape" : "portrait",
              paperSize: {
                name: "Imported PDF",
                width: isLandscape ? pxHeight : pxWidth,
                height: isLandscape ? pxWidth : pxHeight,
              },
              marginConfig: { top: 96, bottom: 96, left: 96, right: 96 },
            });
          }
        }
      } catch (err) {
        console.warn(`Could not extract text layer from PDF page ${pageNumber}, falling back to canvas:`, err);
      }

      // If page had text and was successfully extracted, move to next page
      if (extractedHtml) {
        page.cleanup();
        continue;
      }

      // 2. Fallback: Pure scanned image rendering for pages with no text layer
      const pdfPointsToCssPixels = 96 / 72;
      const pageViewport = page.getViewport({ scale: pdfPointsToCssPixels });
      const maxRenderPixels = 2_500_000;
      const maxRenderSide = 4096;
      const pixelScale = Math.min(
        1,
        Math.sqrt(maxRenderPixels / (pageViewport.width * pageViewport.height)),
        maxRenderSide / Math.max(pageViewport.width, pageViewport.height),
      );
      const renderViewport = page.getViewport({ scale: pdfPointsToCssPixels * pixelScale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(renderViewport.width);
      canvas.height = Math.ceil(renderViewport.height);
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) throw new Error(`Could not create a canvas for PDF page ${pageNumber}.`);

      let imageUrl: string;
      try {
        await page.render({ canvas, canvasContext: context, viewport: renderViewport }).promise;
        imageUrl = canvas.toDataURL("image/jpeg", 0.68);
      } catch (error) {
        canvas.width = 0;
        canvas.height = 0;
        const retryScale = pixelScale * 0.5;
        const retryViewport = page.getViewport({ scale: pdfPointsToCssPixels * retryScale });
        canvas.width = Math.ceil(retryViewport.width);
        canvas.height = Math.ceil(retryViewport.height);
        const retryContext = canvas.getContext("2d", { alpha: false });
        if (!retryContext) {
          throw new Error(`PDF page ${pageNumber} could not be rendered within browser memory limits.`, { cause: error });
        }
        try {
          await page.render({ canvas, canvasContext: retryContext, viewport: retryViewport }).promise;
          imageUrl = canvas.toDataURL("image/jpeg", 0.58);
        } catch (retryError) {
          throw new Error(`PDF page ${pageNumber} could not be rendered. Try repairing or re-saving the PDF and import it again.`, { cause: retryError });
        }
      }

      const width = pageViewport.width;
      const height = pageViewport.height;
      pages.push(
        `<img data-imported-pdf-page="true" data-source-page="${pageNumber}" src="${imageUrl}" width="${width}" height="${height}" alt="PDF page ${pageNumber}" style="display:block;width:${width}px;height:${height}px;object-fit:contain;"/>`
      );
      canvas.width = 0;
      canvas.height = 0;

      const isLandscape = width > height;
      pageLayouts.push({
        orientation: isLandscape ? "landscape" : "portrait",
        paperSize: {
          name: "Imported PDF",
          width: isLandscape ? height : width,
          height: isLandscape ? width : height,
        },
        marginConfig: { top: 0, bottom: 0, left: 0, right: 0 },
      });
      page.cleanup();
    }
  } finally {
    await loadingTask.destroy();
  }

  if (pageLayouts.length === 0 || pages.length === 0) {
    throw new Error("The PDF does not contain any renderable pages.");
  }

  return { html: pages.join(""), pages, pageLayout: pageLayouts[0], pageLayouts };
}

/**
 * Parses HTML document text and extracts pages.
 */
function parseHtmlText(html: string): { html: string; pages: string[] } {
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, "text/html");

    // 1. Check for section[data-page-id] or div[data-page-id] (our editor export format)
    const pageSections = Array.from(
      doc.querySelectorAll("section[data-page-id], div[data-page-id]")
    );
    if (pageSections.length > 0) {
      const pages = pageSections.map((sec) => {
        const contentEl =
          sec.querySelector('[contenteditable="true"], [data-content="true"], main') || sec;
        return sanitizeImportedHtml(contentEl.innerHTML.trim()) || "<p><br/></p>";
      });
      return { html: pages.join(""), pages };
    }

    // 2. Check for elements with class 'page', 'document-page', 'sheet', or [data-page]
    const pageDivs = Array.from(
      doc.querySelectorAll(".page, .document-page, .sheet, [data-page]")
    );
    if (pageDivs.length > 0) {
      const pages = pageDivs.map((d) => sanitizeImportedHtml(d.innerHTML.trim()) || "<p><br/></p>");
      return { html: pages.join(""), pages };
    }

    // 3. Fallback to body innerHTML with page splitter
    const bodyHtml = sanitizeImportedHtml(doc.body.innerHTML || html);
    const pages = splitHtmlIntoPages(bodyHtml);
    return { html: bodyHtml, pages };
  } catch {
    return { html, pages: [html] };
  }
}

/**
 * Parses JSON document text into document pages.
 */
function parseJsonText(jsonStr: string): { html: string; pages: string[] } {
  try {
    const parsedValue: unknown = JSON.parse(jsonStr);
    const parsed = asRecord(parsedValue) ?? {};
    const pageHtml = asRecord(parsed.pageHtml);

    if (pageHtml) {
      if (Array.isArray(parsed.pages) && parsed.pages.length > 0) {
        const pages = parsed.pages
          .map((page: unknown) => {
            const pageRecord = asRecord(page);
            const id = typeof page === "string" ? page : pageRecord?.id;
            const content = (typeof id === "string" && typeof pageHtml[id] === "string" ? pageHtml[id] : undefined)
              ?? (typeof pageRecord?.html === "string" ? pageRecord.html : undefined)
              ?? (typeof pageRecord?.content === "string" ? pageRecord.content : "");
            return sanitizeImportedHtml(content);
          })
          .filter((h) => h.trim().length > 0);
        if (pages.length > 0) return { html: pages.join(""), pages };
      } else {
        const pages = Object.values(pageHtml)
          .filter((h): h is string => typeof h === "string" && h.trim().length > 0)
          .map(sanitizeImportedHtml);
        if (pages.length > 0) return { html: pages.join(""), pages };
      }
    }

    if (Array.isArray(parsed.pages) && parsed.pages.length > 0) {
      const pages = parsed.pages
        .map((page: unknown) => {
          const pageRecord = asRecord(page);
          if (typeof page === "string") return sanitizeImportedHtml(page);
          if (typeof pageRecord?.html === "string") return sanitizeImportedHtml(pageRecord.html);
          if (typeof pageRecord?.content === "string") return sanitizeImportedHtml(pageRecord.content);
          return typeof pageRecord?.text === "string" ? `<p>${escapeHtml(pageRecord.text)}</p>` : "";
        })
        .filter((h) => h.trim().length > 0);
      if (pages.length > 0) return { html: pages.join(""), pages };
    }

    const content = typeof parsed.content === "string" ? parsed.content : typeof parsed.html === "string" ? parsed.html : "";
    if (content) {
      const pages = splitHtmlIntoPages(content);
      return { html: content, pages };
    }

    const fallbackHtml = `<pre class="bg-slate-50 dark:bg-slate-900 p-3 rounded text-xs font-mono">${escapeHtml(
      JSON.stringify(parsed, null, 2)
    )}</pre>`;
    return { html: fallbackHtml, pages: [fallbackHtml] };
  } catch {
    const p = `<p>${escapeHtml(jsonStr)}</p>`;
    return { html: p, pages: [p] };
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/**
 * Parses Markdown into HTML with page support.
 */
function parseMarkdownText(md: string): { html: string; pages: string[] } {
  const pageDelimiter = /(?:<!--\s*page[-_]?break\s*-->|===+\s*page[-_]?break\s*===+)/i;
  const pageSections = pageDelimiter.test(md) ? md.split(pageDelimiter) : [md];

  const pages = pageSections.map((sectionMd) => {
    const lines = sectionMd.split(/\r?\n/);
    const elements: string[] = [];

    lines.forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed) {
        elements.push("<p><br/></p>");
      } else if (trimmed.startsWith("### ")) {
        elements.push(`<h3>${escapeHtml(trimmed.slice(4))}</h3>`);
      } else if (trimmed.startsWith("## ")) {
        elements.push(`<h2>${escapeHtml(trimmed.slice(3))}</h2>`);
      } else if (trimmed.startsWith("# ")) {
        elements.push(`<h1>${escapeHtml(trimmed.slice(2))}</h1>`);
      } else if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
        elements.push(`<ul><li>${escapeHtml(trimmed.slice(2))}</li></ul>`);
      } else {
        elements.push(`<p>${escapeHtml(trimmed)}</p>`);
      }
    });

    return elements.join("") || "<p><br/></p>";
  });

  if (pages.length === 1) {
    const paginated = splitHtmlIntoPages(pages[0]);
    return { html: pages[0], pages: paginated };
  }

  return { html: pages.join(""), pages };
}

/**
 * Parses plain text into HTML paragraphs with page support.
 */
function parsePlainText(text: string): { html: string; pages: string[] } {
  const pageSections = text
    .split(/---+\s*page\s*break\s*---+|\[\s*page\s*break\s*\]/i)
    .flatMap((section) => section.split(String.fromCharCode(12)));

  const pages = pageSections.map((sec) => {
    const paragraphs = sec
      .split(/\r?\n\r?\n/)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => `<p>${escapeHtml(p).replace(/\r?\n/g, "<br/>")}</p>`);

    return paragraphs.length > 0 ? paragraphs.join("") : `<p>${escapeHtml(sec) || "<br/>"}</p>`;
  });

  if (pages.length === 1) {
    const paginated = splitHtmlIntoPages(pages[0]);
    return { html: pages[0], pages: paginated };
  }

  return { html: pages.join(""), pages };
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
