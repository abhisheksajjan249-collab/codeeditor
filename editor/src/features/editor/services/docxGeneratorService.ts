/**
 * ============================================================================
 * FEATURE: DOCX Export Service (OpenXML Binary Generator)
 * FILE: docxGeneratorService.ts
 * PURPOSE: Converts DocumentModel and Page HTML node trees into a standard
 *          Microsoft Word (.docx) OpenXML binary package using JSZip.
 * ============================================================================
 */

import JSZip from "jszip";
import type { DocumentModel, SectionModel } from "../store/documentModel";
import { mapEditorStyleToDocxStyleId } from "../modules/styles/utils/docxStyleMapping";
import {
  EDITOR_TYPOGRAPHY,
  cleanExportFontFamily,
  parseCssLengthToPx,
  pxToEmu,
  pxToHalfPt,
  pxToIn,
  pxToPt,
  pxToTwips,
  resolveSectionLayout,
} from "../utils/documentLayoutConfig";

// ── Unit conversion ─────────────────────────────────────────────────────────
export { pxToPt, pxToIn };

// ── XML escape ──────────────────────────────────────────────────────────────
function esc(s: string): string {
  if (!s) return "";
  return s
    // eslint-disable-next-line no-control-regex -- intentional: strip control chars for valid XML
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

// Parse a CSS length string to pixels
const parsePxVal = parseCssLengthToPx;

// Walk headerLinkToPrevious chain to find the section that actually owns the Header content
function getSourceHeaderSection(model: DocumentModel, sec: SectionModel): SectionModel {
  let curr = sec;
  const idx = model.sections.findIndex((s) => s.id === curr.id);
  const isLinked = curr.headerLinkToPrevious !== undefined ? curr.headerLinkToPrevious : curr.linkToPrevious;
  if (idx > 0 && isLinked) {
    for (let i = idx; i >= 0; i--) {
      const s = model.sections[i];
      const sLinked = s.headerLinkToPrevious !== undefined ? s.headerLinkToPrevious : s.linkToPrevious;
      if (i === 0 || !sLinked) {
        curr = s;
        break;
      }
    }
  }
  return curr;
}

// Walk footerLinkToPrevious chain to find the section that actually owns the Footer content
function getSourceFooterSection(model: DocumentModel, sec: SectionModel): SectionModel {
  let curr = sec;
  const idx = model.sections.findIndex((s) => s.id === curr.id);
  const isLinked = curr.footerLinkToPrevious !== undefined ? curr.footerLinkToPrevious : curr.linkToPrevious;
  if (idx > 0 && isLinked) {
    for (let i = idx; i >= 0; i--) {
      const s = model.sections[i];
      const sLinked = s.footerLinkToPrevious !== undefined ? s.footerLinkToPrevious : s.linkToPrevious;
      if (i === 0 || !sLinked) {
        curr = s;
        break;
      }
    }
  }
  return curr;
}

function cleanFontFamily(val: string | null | undefined): string | undefined {
  return cleanExportFontFamily(val);
}

function normalizeJc(val: string | null | undefined): string | null {
  if (!val) return null;
  const v = val.trim().toLowerCase();
  if (v === "justify" || v === "both") return "both";
  if (v === "start" || v === "left") return "left";
  if (v === "end" || v === "right") return "right";
  if (v === "center") return "center";
  return null;
}

function parseColorToHex(color: string | null | undefined): string | null {
  if (!color) return null;
  const s = color.trim().toLowerCase();
  if (!s || s === "transparent" || s === "none" || s === "inherit" || s === "initial") return null;
  if (s.startsWith("#")) {
    const hex = s.substring(1);
    if (hex.length === 3) {
      return (hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2]).toUpperCase();
    }
    if (/^[0-9a-f]{6}$/i.test(hex)) {
      return hex.toUpperCase();
    }
    if (hex.length >= 6 && /^[0-9a-f]{6}/i.test(hex)) {
      return hex.substring(0, 6).toUpperCase();
    }
    return null;
  }
  if (s.startsWith("rgb")) {
    const m = s.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?/);
    if (m) {
      if (m[4] !== undefined && parseFloat(m[4]) === 0) return null;
      const r = Math.min(255, parseInt(m[1], 10)).toString(16).padStart(2, "0");
      const g = Math.min(255, parseInt(m[2], 10)).toString(16).padStart(2, "0");
      const b = Math.min(255, parseInt(m[3], 10)).toString(16).padStart(2, "0");
      return (r + g + b).toUpperCase();
    }
  }
  const names: Record<string, string> = {
    white: "FFFFFF",
    black: "000000",
    red: "FF0000",
    green: "00FF00",
    blue: "0000FF",
    yellow: "FFFF00",
    gray: "808080",
    grey: "808080",
    silver: "C0C0C0",
    darkgray: "A9A9A9",
    lightgray: "D3D3D3",
    aqua: "00FFFF",
    cyan: "00FFFF",
    fuchsia: "FF00FF",
    magenta: "FF00FF",
    lime: "00FF00",
    maroon: "800000",
    navy: "000080",
    olive: "808000",
    purple: "800080",
    teal: "008080",
    gold: "FFD700",
    orange: "FFA500",
  };
  return names[s] || null;
}

// Helper to get standard Microsoft Word paper size code
function getPaperSizeCode(name: string | null | undefined): string | null {
  if (!name) return null;
  const s = name.trim().toLowerCase();
  if (s === "letter") return "1";
  if (s === "legal") return "5";
  if (s === "executive") return "7";
  if (s === "a3") return "8";
  if (s === "a4") return "9";
  if (s === "a5") return "11";
  if (s.includes("b4")) return "12";
  if (s.includes("b5")) return "13";
  return null;
}

// ── Per-section content width (accounts for orientation + gutter) ────────────
function sectionContentWidthPx(sec: SectionModel): number {
  return resolveSectionLayout(sec, 1).contentWidthPx;
}

// ── Style parsing helpers ────────────────────────────────────────────────────
function parseStyleAttr(styleStr: string | null | undefined): Record<string, string> {
  if (!styleStr) return {};
  const res: Record<string, string> = {};
  styleStr.split(";").forEach((part) => {
    const idx = part.indexOf(":");
    if (idx > 0) {
      const name = part.substring(0, idx).trim().toLowerCase();
      const val = part.substring(idx + 1).trim();
      res[name] = val;
    }
  });
  return res;
}

function parseFontSize(val: string | null | undefined): number | null {
  if (!val) return null;
  const ptMatch = val.match(/^(\d+(\.\d+)?)pt$/i);
  if (ptMatch) {
    return Math.round(parseFloat(ptMatch[1]) * 2);
  }
  const pxMatch = val.match(/^(\d+(\.\d+)?)px$/i);
  if (pxMatch) {
    return Math.round(parseFloat(pxMatch[1]) * 1.5);
  }
  const numMatch = val.match(/^(\d+(\.\d+)?)$/);
  if (numMatch) {
    return Math.round(parseFloat(numMatch[1]) * 1.5);
  }
  return null;
}

interface BorderStyle {
  val: string;
  sz: string;
  space: string;
  color: string;
}

function parseBorder(borderStr: string | null | undefined): BorderStyle | null {
  if (!borderStr) return null;
  const raw = borderStr.trim();
  if (!raw || raw === "none" || raw === "0px" || raw.startsWith("0px|")) return null;

  // Support stamped computed format: "width|style|color"
  if (raw.includes("|")) {
    const [wRaw, sRaw, cRaw] = raw.split("|");
    const s = (sRaw || "").trim().toLowerCase();
    const wPx = parsePxVal(wRaw) ?? 0;
    if (!s || s === "none" || s === "hidden" || wPx <= 0) return null;
    const styleMap: Record<string, string> = {
      solid: "single",
      dashed: "dashed",
      dotted: "dotted",
      double: "double",
    };
    const hex = parseColorToHex(cRaw) || "000000";
    const sz = Math.max(2, Math.min(96, Math.round(wPx * 6)));
    return { val: styleMap[s] || "single", sz: String(sz), space: "0", color: hex };
  }

  let working = raw;
  let color = "000000";
  const rgbMatch = working.match(/rgba?\([^)]+\)/i);
  if (rgbMatch) {
    const hex = parseColorToHex(rgbMatch[0]);
    if (hex) color = hex;
    working = working.replace(rgbMatch[0], " ");
  }

  const parts = working.split(/\s+/).filter(Boolean);
  let widthPx = 1;
  let style = "single";

  parts.forEach((p) => {
    const lower = p.toLowerCase();
    if (lower.endsWith("px") || lower.endsWith("pt") || /^\d+(\.\d+)?$/.test(lower)) {
      widthPx = parsePxVal(p) ?? 1;
    } else if (["solid", "dashed", "dotted", "double"].includes(lower)) {
      style = lower === "solid" ? "single" : lower;
    } else if (lower === "none" || lower === "hidden") {
      widthPx = 0;
    } else {
      const hex = parseColorToHex(p);
      if (hex) color = hex;
    }
  });

  if (widthPx <= 0) return null;

  const sz = Math.max(2, Math.min(96, Math.round(widthPx * 6)));

  return {
    val: style,
    sz: String(sz),
    space: "0",
    color,
  };
}

function isExplicitBorderNone(val: string | null | undefined): boolean {
  if (!val) return false;
  const v = val.trim().toLowerCase();
  if (v === "none" || v === "0" || v === "0px" || v === "hidden") return true;
  if (v.includes("|")) {
    const [wRaw, sRaw] = v.split("|");
    return (sRaw || "").trim().toLowerCase() === "none" || (parsePxVal(wRaw) ?? 0) <= 0;
  }
  return false;
}

function isBlockElement(node: Node): boolean {
  if (node.nodeType !== Node.ELEMENT_NODE) return false;
  const tag = (node as Element).tagName.toLowerCase();
  return [
    "p", "div", "h1", "h2", "h3", "h4", "h5", "h6",
    "ul", "ol", "li", "table", "tr", "tbody", "thead",
    "tfoot", "blockquote", "pre", "section", "article", "aside", "header", "footer", "hr",
    "figure", "figcaption"
  ].includes(tag);
}

function buildBlockBordersXml(styles: Record<string, string>, el: HTMLElement): string {
  const bTop = parseBorder(styles["border-top"] || styles["border"] || el.getAttribute("data-docx-bdr-top"));
  const bBottom = parseBorder(styles["border-bottom"] || styles["border"] || el.getAttribute("data-docx-bdr-bottom"));
  const bLeft = parseBorder(styles["border-left"] || styles["border"] || el.getAttribute("data-docx-bdr-left"));
  const bRight = parseBorder(styles["border-right"] || styles["border"] || el.getAttribute("data-docx-bdr-right"));
  let bdr = "";
  if (bTop) bdr += `<w:top w:val="${bTop.val}" w:sz="${bTop.sz}" w:space="4" w:color="${bTop.color}"/>`;
  if (bLeft) bdr += `<w:left w:val="${bLeft.val}" w:sz="${bLeft.sz}" w:space="4" w:color="${bLeft.color}"/>`;
  if (bBottom) bdr += `<w:bottom w:val="${bBottom.val}" w:sz="${bBottom.sz}" w:space="4" w:color="${bBottom.color}"/>`;
  if (bRight) bdr += `<w:right w:val="${bRight.val}" w:sz="${bRight.sz}" w:space="4" w:color="${bRight.color}"/>`;
  return bdr ? `<w:pBdr>${bdr}</w:pBdr>` : "";
}

interface RelationshipItem {
  id: string;
  type: string;
  target: string;
  targetMode?: string;
}

interface ParseState {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  fontFamily?: string;
  fontSize?: string;
  color?: string;
  bg?: string;
  isHyperlink?: boolean;

  listType?: "ul" | "ol" | null;
  listIndex?: number;
  listMarginLeftPx?: number;
  isTableCell?: boolean;
  isHeaderFooter?: boolean;
  collapsedBeforePx?: number;
  collapsedAfterPx?: number;

  partRels: RelationshipItem[];
  forceInline?: boolean;
}

interface GridCell {
  element?: HTMLTableCellElement;
  isMerged?: boolean;
  isVMergeContinue?: boolean;
  isHMergeContinue?: boolean;
  isRowSpanStart?: boolean;
  colSpan: number;
  rowSpan: number;
  widthPx: number;
}

interface ExportDiagnostics {
  editorPageCount: number;
  manualBreakCount: number;
  automaticBreakCount: number;
  blankPageCount: number;
  flowGroupCount: number;
  exportChunkCount: number;
  sections: Array<{
    sectionIndex: number;
    sectionId: string;
    orientation: string;
    pageWidthPx: number;
    pageHeightPx: number;
    pageWidthTwips: number;
    pageHeightTwips: number;
    marginsPx: { top: number; bottom: number; left: number; right: number };
    marginsTwips: { top: number; bottom: number; left: number; right: number };
    contentWidthPx: number;
    contentHeightPx: number;
    contentWidthTwips: number;
    contentHeightTwips: number;
    fontFamily: string;
    fontSizePx: number;
  }>;
  lineHeights: Array<{ raw: string; wLine: number; lineRule: string }>;
  paragraphSpacings: {
    count: number;
    maxBeforeTwips: number;
    maxAfterTwips: number;
    samples: Array<{ tag: string; beforeTwips: number; afterTwips: number }>;
  };
  tableRows: {
    totalRows: number;
    cantSplitRows: number;
    splittableRows: number;
    rowHeightsPx: number[];
  };
}

interface ExportContext {
  mediaFiles: { filename: string; data: string; base64: boolean }[];
  getNextRelId: () => string;
  imgCounter: { value: number };
  bookmarkCounter: { value: number };
  usedBookmarkNames: Set<string>;
  targetMap: Map<string, string>;
  diagnostics?: ExportDiagnostics;
}

// ── Bookmark sanitization for Word OpenXML (max 40 chars, [a-zA-Z_][a-zA-Z0-9_]*) ──
function sanitizeBookmarkName(name: string | null | undefined): string {
  if (!name) return "bm_ref";
  let clean = name.replace(/^#+/, "").trim();
  clean = clean.replace(/^[🔖\s]+/u, "");
  clean = clean.replace(/[^a-zA-Z0-9_]/gu, "_");
  if (!clean) return "bm_ref";
  if (!/^[a-zA-Z_]/.test(clean)) {
    clean = `bm_${clean}`;
  }
  return clean.substring(0, 40);
}

function getElementBookmarks(
  el: HTMLElement,
  ctx: ExportContext
): { id: number; name: string }[] {
  const bookmarks: { id: number; name: string }[] = [];
  const candidateNames = new Set<string>();

  const dataBm = el.getAttribute("data-bookmark");
  if (dataBm && dataBm.trim()) candidateNames.add(dataBm.trim());

  const dataBmId = el.getAttribute("data-bookmark-id");
  if (dataBmId && dataBmId.trim()) candidateNames.add(dataBmId.trim());

  const elId = el.getAttribute("id");
  if (elId && elId.trim()) candidateNames.add(elId.trim());

  const elName = el.getAttribute("name");
  if (elName && elName.trim()) candidateNames.add(elName.trim());

  candidateNames.forEach((raw) => {
    const sanitized = ctx.targetMap?.get(raw) || ctx.targetMap?.get(raw.toLowerCase()) || sanitizeBookmarkName(raw);
    if (!ctx.usedBookmarkNames.has(sanitized)) {
      ctx.usedBookmarkNames.add(sanitized);
      const bmId = ctx.bookmarkCounter.value++;
      bookmarks.push({ id: bmId, name: sanitized });
    }
  });

  return bookmarks;
}

function handleImage(
  src: string,
  partRels: RelationshipItem[],
  ctx: ExportContext
): { rId: string; isExternal: boolean } | null {
  if (src.startsWith("data:image/")) {
    const match = src.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
    if (match) {
      const contentType = match[1].toLowerCase();
      const base64Data = match[2];
      let ext = contentType.split("/")[1]?.split("+")[0] || "png";
      if (!["png", "jpeg", "jpg", "gif", "webp", "svg"].includes(ext)) {
        ext = "png";
      }
      const filename = `media/image_${ctx.imgCounter.value++}.${ext}`;

      ctx.mediaFiles.push({ filename: `word/${filename}`, data: base64Data, base64: true });

      const rId = ctx.getNextRelId();
      partRels.push({
        id: rId,
        type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image",
        target: filename,
      });
      return { rId, isExternal: false };
    }
  } else if (src.trim() && !src.trim().startsWith("blob:")) {
    const rId = ctx.getNextRelId();
    partRels.push({
      id: rId,
      type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image",
      target: src.trim(),
      targetMode: "External",
    });
    return { rId, isExternal: true };
  }
  return null;
}

function parseMarginShorthand(val: string | undefined): { top?: string; bottom?: string; left?: string; right?: string } {
  if (!val) return {};
  const parts = val.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 1) return { top: parts[0], right: parts[0], bottom: parts[0], left: parts[0] };
  if (parts.length === 2) return { top: parts[0], right: parts[1], bottom: parts[0], left: parts[1] };
  if (parts.length === 3) return { top: parts[0], right: parts[1], bottom: parts[2], left: parts[1] };
  if (parts.length >= 4) return { top: parts[0], right: parts[1], bottom: parts[2], left: parts[3] };
  return {};
}

function getBlockMarginMetrics(
  el: HTMLElement,
  opts: { isTableCell?: boolean; isHeaderFooter?: boolean }
): { mtPx: number; mbPx: number } {
  const tag = el.tagName.toLowerCase();
  const styles = parseStyleAttr(el.getAttribute("style"));
  const shorthand = parseMarginShorthand(styles["margin"]);

  const mtStr = styles["margin-top"] ?? shorthand.top ?? el.getAttribute("data-docx-margin-top");
  const mbStr = styles["margin-bottom"] ?? shorthand.bottom ?? el.getAttribute("data-docx-margin-bottom");

  let defaultMt = 0;
  let defaultMb = 0;
  if (!opts.isTableCell && !opts.isHeaderFooter) {
    if (tag in EDITOR_TYPOGRAPHY.headings) {
      const hTok = EDITOR_TYPOGRAPHY.headings[tag];
      defaultMt = hTok.marginTopPx;
      defaultMb = hTok.marginBottomPx;
    } else if (tag === "p") {
      defaultMt = EDITOR_TYPOGRAPHY.paragraph.marginTopPx;
      defaultMb = EDITOR_TYPOGRAPHY.paragraph.marginBottomPx;
    } else if (tag === "ul" || tag === "ol") {
      defaultMt = EDITOR_TYPOGRAPHY.list.marginTopPx;
      defaultMb = EDITOR_TYPOGRAPHY.list.marginBottomPx;
    } else if (tag === "table") {
      defaultMt = EDITOR_TYPOGRAPHY.table.marginTopPx;
      defaultMb = EDITOR_TYPOGRAPHY.table.marginBottomPx;
    }
  }

  const mtParsed = mtStr !== undefined && mtStr !== null ? parsePxVal(mtStr) : null;
  const mbParsed = mbStr !== undefined && mbStr !== null ? parsePxVal(mbStr) : null;

  return {
    mtPx: Math.max(0, mtParsed ?? defaultMt),
    mbPx: Math.max(0, mbParsed ?? defaultMb),
  };
}

function hasOversizedInlineOrObject(el: HTMLElement | null | undefined, physicalPx: number): boolean {
  if (!el) return false;
  if (el.querySelector("img, svg, canvas")) return true;
  let oversized = false;
  el.querySelectorAll<HTMLElement>("[style], [data-docx-font-size]").forEach((child) => {
    if (oversized || child.closest("table, figure")) return;
    const attrSz = child.getAttribute("data-docx-font-size");
    const attrPx = attrSz ? parsePxVal(attrSz) : null;
    if (attrPx && attrPx > physicalPx) {
      oversized = true;
      return;
    }
    const styleRaw = child.getAttribute("style");
    if (styleRaw && styleRaw.includes("font-size")) {
      const parsed = parseStyleAttr(styleRaw)["font-size"];
      const px = parsed ? parsePxVal(parsed) : null;
      if (px && px > physicalPx) oversized = true;
    }
  });
  return oversized;
}

function buildLineSpacingAttrs(
  lhRaw: string | null | undefined,
  defaultLineRatio: number,
  el?: HTMLElement | null,
  ctx?: ExportContext
): string {
  const recordLineHeight = (rawLabel: string, wLine: number, lineRule: string) => {
    if (!ctx?.diagnostics) return;
    const list = ctx.diagnostics.lineHeights;
    if (
      list.length < 40 &&
      !list.some((item) => item.raw === rawLabel && item.wLine === wLine && item.lineRule === lineRule)
    ) {
      list.push({ raw: rawLabel, wLine, lineRule });
    }
  };

  if (lhRaw) {
    const s = lhRaw.trim().toLowerCase();
    if (s === "normal") {
      const wLine = Math.max(20, Math.round(defaultLineRatio * 240));
      recordLineHeight(s, wLine, "auto");
      return ` w:line="${wLine}" w:lineRule="auto"`;
    }
    const unitMatch = s.match(/^(\d+(?:\.\d+)?)\s*(%|px|pt|in|cm|mm|pc|q|em|rem)?$/i);
    if (unitMatch) {
      const lhVal = parseFloat(unitMatch[1]);
      const unit = (unitMatch[2] || "").toLowerCase();
      if (Number.isFinite(lhVal) && lhVal > 0) {
        if (unit === "%") {
          const wLine = Math.max(20, Math.round((lhVal / 100) * 240));
          recordLineHeight(s, wLine, "auto");
          return ` w:line="${wLine}" w:lineRule="auto"`;
        }
        if (unit === "" || unit === "em") {
          const wLine = Math.max(20, Math.round(lhVal * 240));
          recordLineHeight(s, wLine, "auto");
          return ` w:line="${wLine}" w:lineRule="auto"`;
        }
        const px = parsePxVal(s);
        if (px !== null && px > 0) {
          const importedRule = (el?.getAttribute("data-docx-line-rule") || "").trim().toLowerCase();
          const rule =
            importedRule === "atleast" || hasOversizedInlineOrObject(el, px)
              ? "atLeast"
              : "exact";
          const wLine = Math.max(20, pxToTwips(px));
          recordLineHeight(s, wLine, rule);
          return ` w:line="${wLine}" w:lineRule="${rule}"`;
        }
      }
    }
  }
  const wLine = Math.max(20, Math.round(defaultLineRatio * 240));
  recordLineHeight(lhRaw ? `fallback(${lhRaw.trim()})` : `default(${defaultLineRatio})`, wLine, "auto");
  return ` w:line="${wLine}" w:lineRule="auto"`;
}

function parseHtmlToOOXML(
  html: string,
  options: {
    cw: number;
    maxContentHeightPx?: number;
    partRels: RelationshipItem[];
    isTableCell?: boolean;
    isHeaderFooter?: boolean;
    fontFamily?: string;
    fontSize?: string;
    color?: string;
  },
  ctx: ExportContext
): string {
  if (!html) {
    return options.isTableCell
      ? '<w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr></w:p>'
      : "<w:p/>";
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div>${html}</div>`, "text/html");
  const root = doc.body.firstElementChild || doc.body;

  let ooxml = "";
  let currentInlineNodes: Node[] = [];

  const hasSignificantInline = (nodes: Node[]): boolean =>
    nodes.some(
      (n) =>
        n.nodeType !== Node.TEXT_NODE ||
        (n.nodeValue || "").replace(/[\u200B-\u200D\uFEFF]/g, "").trim() !== "" ||
        (n.nodeValue || "").includes("\u00A0")
    );

  function flushInlineNodes() {
    if (currentInlineNodes.length === 0) return;
    if (!hasSignificantInline(currentInlineNodes)) {
      currentInlineNodes = [];
      return;
    }
    ooxml += `<w:p><w:pPr><w:spacing w:before="0" w:after="0"${buildLineSpacingAttrs(null, EDITOR_TYPOGRAPHY.bodyLineHeight)}/></w:pPr>`;
    currentInlineNodes.forEach((node) => {
      ooxml += walk(node, {
        partRels: options.partRels,
        forceInline: true,
        isTableCell: options.isTableCell,
        isHeaderFooter: options.isHeaderFooter,
        fontFamily: options.fontFamily,
        fontSize: options.fontSize,
        color: options.color,
      });
    });
    ooxml += "</w:p>";
    currentInlineNodes = [];
  }

  /** Walks a sequence of block-or-inline sibling nodes while applying CSS adjacent vertical margin collapsing. */
  function processChildNodeList(
    childNodes: Node[],
    baseState: ParseState,
    trimEdgeMargins: boolean | { start: boolean; end: boolean }
  ): string {
    const trimStart = typeof trimEdgeMargins === "boolean" ? trimEdgeMargins : trimEdgeMargins.start;
    const trimEnd = typeof trimEdgeMargins === "boolean" ? trimEdgeMargins : trimEdgeMargins.end;
    const items: Array<{ kind: "block"; el: HTMLElement } | { kind: "inline"; nodes: Node[] }> = [];
    let inlineAcc: Node[] = [];
    const pushInline = () => {
      if (inlineAcc.length > 0 && hasSignificantInline(inlineAcc)) {
        items.push({ kind: "inline", nodes: inlineAcc });
      }
      inlineAcc = [];
    };

    childNodes.forEach((n) => {
      if (isBlockElement(n)) {
        pushInline();
        items.push({ kind: "block", el: n as HTMLElement });
      } else {
        inlineAcc.push(n);
      }
    });
    pushInline();

    let out = "";
    let prevEmittedAfterPx: number | null = null;
    let prevWasTable = false;

    items.forEach((item, idx) => {
      if (item.kind === "inline") {
        let pInner = "";
        item.nodes.forEach((c) => {
          pInner += walk(c, { ...baseState, forceInline: true });
        });
        if (pInner.trim()) {
          out += `<w:p><w:pPr><w:spacing w:before="0" w:after="0"${buildLineSpacingAttrs(null, EDITOR_TYPOGRAPHY.bodyLineHeight)}/></w:pPr>${pInner}</w:p>`;
          prevEmittedAfterPx = 0;
          prevWasTable = false;
        }
        return;
      }

      const el = item.el;
      const tag = el.tagName.toLowerCase();

      // Overlay/floated figures emit a zero-margin carrier paragraph without occupying vertical block flow
      if (tag === "figure") {
        const wm = (el.getAttribute("data-wrap-mode") || "").toLowerCase();
        const isOverlay =
          wm === "behind" ||
          wm === "infront" ||
          wm === "square" ||
          wm === "tight" ||
          wm === "through";
        if (isOverlay && !el.querySelector("figcaption")?.textContent?.trim()) {
          out += walk(el, baseState);
          return;
        }
      }

      const metrics = getBlockMarginMetrics(el, {
        isTableCell: baseState.isTableCell,
        isHeaderFooter: baseState.isHeaderFooter,
      });

      const isFirst = idx === 0;
      const isLast = idx === items.length - 1;
      const rawMt = trimStart && isFirst ? 0 : metrics.mtPx;
      const rawMb = trimEnd && isLast ? 0 : metrics.mbPx;

      // Collapse adjacent CSS margins cleanly:
      // Word natively collapses adjacent <w:p> margins using max(prev.w:after, next.w:before),
      // so non-table paragraphs preserve their own margin-top. Only table boundaries require manual
      // margin carry-over because <w:tblPr> has no top/bottom margin properties in OOXML.
      let effectiveBefore = rawMt;
      if (prevEmittedAfterPx !== null && prevWasTable) {
        effectiveBefore = Math.max(prevEmittedAfterPx, rawMt);
      }

      // If next sibling is a table, let this paragraph carry max(rawMb, nextTable.mtPx) since w:tblPr has no margin-top
      const nextItem = items[idx + 1];
      let effectiveAfter = rawMb;
      if (tag !== "table" && nextItem?.kind === "block" && nextItem.el.tagName.toLowerCase() === "table") {
        const nextTblMetrics = getBlockMarginMetrics(nextItem.el, {
          isTableCell: baseState.isTableCell,
          isHeaderFooter: baseState.isHeaderFooter,
        });
        effectiveAfter = Math.max(rawMb, nextTblMetrics.mtPx);
      }

      out += walk(el, {
        ...baseState,
        collapsedBeforePx: effectiveBefore,
        collapsedAfterPx: effectiveAfter,
      });

      prevEmittedAfterPx = effectiveAfter;
      prevWasTable = tag === "table";
    });

    return out;
  }

  function walk(node: Node, state: ParseState): string {
    let xml = "";

    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.nodeValue || "";
      if (text.trim() === "" && !text.includes(" ")) {
        return "";
      }

      const buildRPr = (fontOverride?: string) => {
        let r = "";
        if (state.isHyperlink) {
          r += '<w:rStyle w:val="Hyperlink"/>';
        }
        const activeFont = cleanFontFamily(fontOverride || state.fontFamily);
        if (activeFont) {
          r += `<w:rFonts w:ascii="${esc(activeFont)}" w:hAnsi="${esc(activeFont)}" w:cs="${esc(activeFont)}"/>`;
        }
        if (state.bold) r += "<w:b/>";
        if (state.italic) r += "<w:i/>";
        if (state.strike) r += "<w:strike/>";
        if (state.color) {
          const hex = parseColorToHex(state.color);
          if (hex) r += `<w:color w:val="${hex}"/>`;
        }
        if (state.fontSize) {
          const val = parseFontSize(state.fontSize);
          if (val) r += `<w:sz w:val="${val}"/><w:szCs w:val="${val}"/>`;
        }
        if (state.underline) r += '<w:u w:val="single"/>';
        if (state.bg) {
          const hex = parseColorToHex(state.bg);
          if (hex) r += `<w:shd w:val="clear" w:color="auto" w:fill="${hex}"/>`;
        }
        return r;
      };

      if (/(🔖|[\uD800-\uDBFF][\uDC00-\uDFFF])/.test(text)) {
        const parts = text.split(/(🔖|[\uD800-\uDBFF][\uDC00-\uDFFF])/g);
        let out = "";
        parts.forEach((p) => {
          if (!p) return;
          if (/(🔖|[\uD800-\uDBFF][\uDC00-\uDFFF])/.test(p)) {
            const emojiRPr = buildRPr("Segoe UI Emoji");
            out += `<w:r>${emojiRPr ? `<w:rPr>${emojiRPr}</w:rPr>` : ""}<w:t>${esc(p)}</w:t></w:r>`;
          } else {
            const rPr = buildRPr();
            out += `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ""}<w:t xml:space="preserve">${esc(p)}</w:t></w:r>`;
          }
        });
        return out;
      }

      const escaped = esc(text);
      const rPr = buildRPr();
      xml += "<w:r>";
      if (rPr) xml += `<w:rPr>${rPr}</w:rPr>`;
      xml += `<w:t xml:space="preserve">${escaped}</w:t>`;
      xml += "</w:r>";
      return xml;
    }

    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as HTMLElement;
      const tag = el.tagName.toLowerCase();
      const styleAttr = el.getAttribute("style");
      const styles = parseStyleAttr(styleAttr);

      const resolvedFontWeight = styles["font-weight"] || el.getAttribute("data-docx-weight") || "";
      const weightNum = Number(resolvedFontWeight);
      const isHeadingTag = ["h1", "h2", "h3", "h4", "h5", "h6"].includes(tag);
      const headingTok = isHeadingTag ? EDITOR_TYPOGRAPHY.headings[tag] : undefined;
      const resolvedFontSize =
        styles["font-size"] ||
        el.getAttribute("data-docx-font-size") ||
        (headingTok ? `${headingTok.fontSizePx}px` : undefined);
      const resolvedFontFamily =
        styles["font-family"] ||
        el.getAttribute("data-docx-font-family") ||
        (tag === "code" || tag === "pre" ? "Consolas" : undefined);
      const resolvedColor = styles["color"] || el.getAttribute("data-docx-color");
      const resolvedBg =
        styles["background-color"] ||
        el.getAttribute("data-docx-bg") ||
        (tag === "mark" ? "yellow" : tag === "code" || tag === "pre" ? "#F3F4F6" : null);

      const newState: ParseState = {
        ...state,
        bold:
          el.tagName === "STRONG" ||
          el.tagName === "B" ||
          isHeadingTag ||
          resolvedFontWeight === "bold" ||
          (!Number.isNaN(weightNum) && weightNum >= 600) ||
          (resolvedFontWeight === "normal" || weightNum === 400 ? false : state.bold),
        italic: el.tagName === "EM" || el.tagName === "I" || styles["font-style"] === "italic" || (styles["font-style"] === "normal" ? false : state.italic),
        underline: el.tagName === "U" || styles["text-decoration"]?.includes("underline") || (styles["text-decoration"] === "none" ? false : state.underline),
        strike: el.tagName === "S" || el.tagName === "STRIKE" || el.tagName === "DEL" || styles["text-decoration"]?.includes("line-through") || state.strike,
        fontFamily: resolvedFontFamily || state.fontFamily,
        fontSize: resolvedFontSize || state.fontSize,
        color: resolvedColor || state.color,
        bg: resolvedBg || state.bg,
        collapsedBeforePx: undefined,
        collapsedAfterPx: undefined,
      };

      if (tag === "input" || tag === "textarea") {
        const val = ((el as HTMLInputElement).value || el.getAttribute("value") || el.textContent || "").trim();
        if (!val) return "";
        return `<w:r><w:t xml:space="preserve">${esc(val)}</w:t></w:r>`;
      }

      if (tag === "ins" || tag === "del") {
        const user = el.getAttribute("data-user") || "Unknown";
        const ts = el.getAttribute("data-ts");
        const dateStr = ts ? new Date(Number(ts)).toISOString() : new Date().toISOString();
        const id = Math.round(Math.random() * 100000);

        let innerXml = "";
        Array.from(el.childNodes).forEach((child) => {
          innerXml += walk(child, newState);
        });

        const bms = getElementBookmarks(el, ctx);
        let bmStarts = "";
        let bmEnds = "";
        bms.forEach((b) => {
          bmStarts += `<w:bookmarkStart w:id="${b.id}" w:name="${esc(b.name)}"/>`;
          bmEnds = `<w:bookmarkEnd w:id="${b.id}"/>` + bmEnds;
        });

        if (tag === "ins") {
          return `${bmStarts}<w:ins w:id="${id}" w:author="${esc(user)}" w:date="${dateStr}">${innerXml}</w:ins>${bmEnds}`;
        } else {
          const delTextXml = innerXml.replace(/<w:t/g, "<w:delText").replace(/<\/w:t>/g, "</w:delText>");
          return `${bmStarts}<w:del w:id="${id}" w:author="${esc(user)}" w:date="${dateStr}">${delTextXml}</w:del>${bmEnds}`;
        }
      }

      if (tag === "p" || tag === "h1" || tag === "h2" || tag === "h3" || tag === "h4" || tag === "h5" || tag === "h6") {
        if (state.forceInline) {
          let innerXml = "";
          Array.from(el.childNodes).forEach((child) => {
            innerXml += walk(child, newState);
          });
          return innerXml + "<w:r><w:br/></w:r>";
        }

        let pPr = "";
        const dataStyle = (el.getAttribute("data-style") || el.getAttribute("data-style-name") || "").trim();
        const docxOrigStyleId = (el.getAttribute("data-docx-style-id") || "").trim();
        const headingAttrLevel = el.getAttribute("data-heading-level") || el.getAttribute("aria-level");
        const mappedDocxStyleId =
          docxOrigStyleId.toLowerCase() === "nospacing"
            ? "NoSpacing"
            : mapEditorStyleToDocxStyleId(dataStyle);

        if (mappedDocxStyleId) {
          pPr += `<w:pStyle w:val="${esc(mappedDocxStyleId)}"/>`;
        } else if (headingAttrLevel && /^[1-9]$/.test(headingAttrLevel.trim())) {
          pPr += `<w:pStyle w:val="Heading${headingAttrLevel.trim()}"/>`;
        } else if (tag === "h1") {
          pPr += '<w:pStyle w:val="Heading1"/>';
        } else if (tag === "h2") {
          pPr += '<w:pStyle w:val="Heading2"/>';
        } else if (tag === "h3") {
          pPr += '<w:pStyle w:val="Heading3"/>';
        } else if (tag === "h4") {
          pPr += '<w:pStyle w:val="Heading4"/>';
        } else if (tag === "h5") {
          pPr += '<w:pStyle w:val="Heading5"/>';
        } else if (tag === "h6") {
          pPr += '<w:pStyle w:val="Heading6"/>';
        }

        const breakAfterVal = (styles["break-after"] || styles["page-break-after"] || "").trim().toLowerCase();
        const breakInsideVal = (styles["break-inside"] || styles["page-break-inside"] || "").trim().toLowerCase();
        const isHeadingTag = ["h1", "h2", "h3", "h4", "h5", "h6"].includes(tag);
        const textLen = (el.textContent || "").trim().length;

        if (breakAfterVal === "avoid" || breakAfterVal === "avoid-page" || (isHeadingTag && breakAfterVal !== "auto" && textLen > 0 && textLen <= 200)) {
          pPr += "<w:keepNext/>";
        }
        if (breakInsideVal === "avoid" || (["h1", "h2", "h3"].includes(tag) && breakInsideVal !== "auto" && textLen <= 200)) {
          pPr += "<w:keepLines/>";
        }

        if (styles["page-break-before"] === "always" || styles["break-before"] === "page") {
          pPr += "<w:pageBreakBefore/>";
        }

        pPr += buildBlockBordersXml(styles, el);

        const pBg = styles["background-color"] || el.getAttribute("data-docx-bg");
        if (pBg) {
          const hex = parseColorToHex(pBg);
          if (hex && hex !== "FFFFFF") pPr += `<w:shd w:val="clear" w:color="auto" w:fill="${hex}"/>`;
        }

        const blockMetrics = getBlockMarginMetrics(el, {
          isTableCell: state.isTableCell,
          isHeaderFooter: state.isHeaderFooter,
        });
        const effBeforePx = state.collapsedBeforePx !== undefined ? state.collapsedBeforePx : blockMetrics.mtPx;
        const effAfterPx = state.collapsedAfterPx !== undefined ? state.collapsedAfterPx : blockMetrics.mbPx;
        const beforeTwips = Math.max(0, pxToTwips(effBeforePx));
        const afterTwips = Math.max(0, pxToTwips(effAfterPx));
        if (ctx.diagnostics && !state.isHeaderFooter) {
          const ps = ctx.diagnostics.paragraphSpacings;
          ps.count++;
          ps.maxBeforeTwips = Math.max(ps.maxBeforeTwips, beforeTwips);
          ps.maxAfterTwips = Math.max(ps.maxAfterTwips, afterTwips);
          if (ps.samples.length < 30) {
            ps.samples.push({ tag, beforeTwips, afterTwips });
          }
        }
        const lh = styles["line-height"] || el.getAttribute("data-docx-line-height");
        const defaultLineRatio = headingTok?.lineHeight ?? EDITOR_TYPOGRAPHY.bodyLineHeight;
        const spAttrs =
          ` w:before="${beforeTwips}"` +
          ` w:after="${afterTwips}"` +
          buildLineSpacingAttrs(lh, defaultLineRatio, el, ctx);
        pPr += `<w:spacing${spAttrs}/>`;

        const shorthandMar = parseMarginShorthand(styles["margin"]);
        const marginLeft = styles["margin-left"] || shorthandMar.left || styles["padding-left"] || el.getAttribute("data-docx-margin-left");
        const marginRight = styles["margin-right"] || shorthandMar.right || styles["padding-right"] || el.getAttribute("data-docx-margin-right");
        const textIndentRaw = styles["text-indent"] || el.getAttribute("data-docx-text-indent");
        const leftPx = marginLeft ? parsePxVal(marginLeft) : null;
        const rightPx = marginRight ? parsePxVal(marginRight) : null;
        const indentPx = textIndentRaw ? parsePxVal(textIndentRaw) : null;
        if ((leftPx !== null && leftPx > 0) || (rightPx !== null && rightPx > 0) || (indentPx !== null && indentPx !== 0)) {
          let indAttrs = "";
          if (leftPx !== null && leftPx > 0) indAttrs += ` w:left="${pxToTwips(leftPx)}"`;
          if (rightPx !== null && rightPx > 0) indAttrs += ` w:right="${pxToTwips(rightPx)}"`;
          if (indentPx !== null && indentPx !== 0) {
            if (indentPx >= 0) indAttrs += ` w:firstLine="${pxToTwips(indentPx)}"`;
            else indAttrs += ` w:hanging="${pxToTwips(Math.abs(indentPx))}"`;
          }
          if (indAttrs) pPr += `<w:ind${indAttrs}/>`;
        }

        const wAlign = normalizeJc(styles["text-align"] || el.getAttribute("align") || el.getAttribute("data-docx-align"));
        if (wAlign) {
          pPr += `<w:jc w:val="${esc(wAlign)}"/>`;
        }

        const rawText = (el.textContent || "").replace(/\u200B/g, "");
        const isPlaceholderEmptyP =
          !rawText.trim() &&
          !rawText.includes("\u00A0") &&
          !el.querySelector("img, svg, canvas, table, hr, input, textarea, a, ins, del, [data-field], [data-bookmark], [data-bookmark-id], .page-break, .column-break, [data-page-break], [data-column-break]") &&
          el.querySelectorAll("br").length <= 1;

        if (isPlaceholderEmptyP) {
          const pFont = cleanFontFamily(newState.fontFamily) || EDITOR_TYPOGRAPHY.fontFamilyName;
          const pSz = newState.fontSize
            ? parseFontSize(newState.fontSize)
            : state.isHeaderFooter
              ? EDITOR_TYPOGRAPHY.headerFooterHalfPt
              : EDITOR_TYPOGRAPHY.bodyHalfPt;
          pPr += `<w:rPr><w:rFonts w:ascii="${esc(pFont)}" w:hAnsi="${esc(pFont)}" w:cs="${esc(pFont)}"/><w:sz w:val="${pSz ?? EDITOR_TYPOGRAPHY.bodyHalfPt}"/><w:szCs w:val="${pSz ?? EDITOR_TYPOGRAPHY.bodyHalfPt}"/></w:rPr>`;
        } else if (state.isHeaderFooter && !newState.fontSize) {
          pPr += `<w:rPr><w:sz w:val="${EDITOR_TYPOGRAPHY.headerFooterHalfPt}"/><w:szCs w:val="${EDITOR_TYPOGRAPHY.headerFooterHalfPt}"/></w:rPr>`;
        }

        const bms = getElementBookmarks(el, ctx);
        let bmStarts = "";
        let bmEnds = "";
        bms.forEach((b) => {
          bmStarts += `<w:bookmarkStart w:id="${b.id}" w:name="${esc(b.name)}"/>`;
          bmEnds = `<w:bookmarkEnd w:id="${b.id}"/>` + bmEnds;
        });

        xml += "<w:p>";
        if (pPr) xml += `<w:pPr>${pPr}</w:pPr>`;
        xml += bmStarts;

        if (!isPlaceholderEmptyP) {
          const walkChildState = state.isHeaderFooter && !newState.fontSize
            ? { ...newState, fontSize: `${EDITOR_TYPOGRAPHY.headerFooterFontSizePx}px` }
            : newState;
          Array.from(el.childNodes).forEach((child) => {
            xml += walk(child, walkChildState);
          });
        }

        xml += bmEnds;
        xml += "</w:p>";
        return xml;
      }

      if (tag === "div" || tag === "blockquote" || tag === "pre" || tag === "section" || tag === "article" || tag === "header" || tag === "footer") {
        if (
          el.classList.contains("column-break") ||
          el.hasAttribute("data-column-break") ||
          styles["break-after"] === "column" ||
          styles["page-break-after"] === "column"
        ) {
          if (!el.textContent?.trim() && !el.querySelector("img, table")) {
            return '<w:p><w:r><w:br w:type="column"/></w:r></w:p>';
          }
        }
        if (
          el.classList.contains("page-break") ||
          el.hasAttribute("data-page-break") ||
          styles["page-break-before"] === "always" ||
          styles["break-before"] === "page" ||
          styles["page-break-after"] === "always" ||
          styles["break-after"] === "page"
        ) {
          const trimmedBreakText = (el.textContent || "").trim();
          const isBreakMarkerOnly =
            !el.querySelector("img, table") &&
            (!trimmedBreakText || /^[-—\s]*page\s*break[-—\s]*$/i.test(trimmedBreakText));
          if (isBreakMarkerOnly) {
            return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
          }
        }

        if (state.forceInline) {
          let innerXml = "";
          Array.from(el.childNodes).forEach((child) => {
            innerXml += walk(child, newState);
          });
          return innerXml + "<w:r><w:br/></w:r>";
        }

        const hasBlockChildren = Array.from(el.childNodes).some((child) => isBlockElement(child));
        if (!hasBlockChildren) {
          let pPr = "";
          pPr += buildBlockBordersXml(styles, el);
          const pBg = styles["background-color"] || el.getAttribute("data-docx-bg");
          if (pBg) {
            const hex = parseColorToHex(pBg);
            if (hex && hex !== "FFFFFF") pPr += `<w:shd w:val="clear" w:color="auto" w:fill="${hex}"/>`;
          }

          const divMetrics = getBlockMarginMetrics(el, {
            isTableCell: state.isTableCell,
            isHeaderFooter: state.isHeaderFooter,
          });
          const effBeforePx = state.collapsedBeforePx !== undefined ? state.collapsedBeforePx : divMetrics.mtPx;
          const effAfterPx = state.collapsedAfterPx !== undefined ? state.collapsedAfterPx : divMetrics.mbPx;
          const beforeTwips = Math.max(0, pxToTwips(effBeforePx));
          const afterTwips = Math.max(0, pxToTwips(effAfterPx));
          if (ctx.diagnostics && !state.isHeaderFooter) {
            const ps = ctx.diagnostics.paragraphSpacings;
            ps.count++;
            ps.maxBeforeTwips = Math.max(ps.maxBeforeTwips, beforeTwips);
            ps.maxAfterTwips = Math.max(ps.maxAfterTwips, afterTwips);
            if (ps.samples.length < 30) {
              ps.samples.push({ tag, beforeTwips, afterTwips });
            }
          }
          const lh = styles["line-height"] || el.getAttribute("data-docx-line-height");
          const spAttrs =
            ` w:before="${beforeTwips}"` +
            ` w:after="${afterTwips}"` +
            buildLineSpacingAttrs(lh, EDITOR_TYPOGRAPHY.bodyLineHeight, el, ctx);
          pPr += `<w:spacing${spAttrs}/>`;

          const shorthandMar = parseMarginShorthand(styles["margin"]);
          const marginLeft = styles["margin-left"] || shorthandMar.left || styles["padding-left"] || el.getAttribute("data-docx-margin-left") || (tag === "blockquote" ? "36pt" : null);
          const marginRight = styles["margin-right"] || shorthandMar.right || styles["padding-right"] || el.getAttribute("data-docx-margin-right");
          if (marginLeft || marginRight) {
            const lPx = marginLeft ? parsePxVal(marginLeft) : null;
            const rPx = marginRight ? parsePxVal(marginRight) : null;
            let ind = "";
            if (lPx !== null && lPx > 0) ind += ` w:left="${pxToTwips(lPx)}"`;
            if (rPx !== null && rPx > 0) ind += ` w:right="${pxToTwips(rPx)}"`;
            if (ind) pPr += `<w:ind${ind}/>`;
          }

          const wAlign = normalizeJc(styles["text-align"] || el.getAttribute("align") || el.getAttribute("data-docx-align"));
          if (wAlign) {
            pPr += `<w:jc w:val="${esc(wAlign)}"/>`;
          }

          const rawText = (el.textContent || "").replace(/\u200B/g, "");
          const isPlaceholderEmptyDiv =
            !rawText.trim() &&
            !rawText.includes("\u00A0") &&
            !el.querySelector("img, svg, canvas, table, hr, input, textarea, a, ins, del, [data-field], [data-bookmark], [data-bookmark-id], .page-break, .column-break, [data-page-break], [data-column-break]") &&
            el.querySelectorAll("br").length <= 1;

          if (isPlaceholderEmptyDiv) {
            const dFont = cleanFontFamily(newState.fontFamily) || EDITOR_TYPOGRAPHY.fontFamilyName;
            const dSz = newState.fontSize
              ? parseFontSize(newState.fontSize)
              : state.isHeaderFooter
                ? EDITOR_TYPOGRAPHY.headerFooterHalfPt
                : EDITOR_TYPOGRAPHY.bodyHalfPt;
            pPr += `<w:rPr><w:rFonts w:ascii="${esc(dFont)}" w:hAnsi="${esc(dFont)}" w:cs="${esc(dFont)}"/><w:sz w:val="${dSz ?? EDITOR_TYPOGRAPHY.bodyHalfPt}"/><w:szCs w:val="${dSz ?? EDITOR_TYPOGRAPHY.bodyHalfPt}"/></w:rPr>`;
          } else if (state.isHeaderFooter && !newState.fontSize) {
            pPr += `<w:rPr><w:sz w:val="${EDITOR_TYPOGRAPHY.headerFooterHalfPt}"/><w:szCs w:val="${EDITOR_TYPOGRAPHY.headerFooterHalfPt}"/></w:rPr>`;
          }

          const bms = getElementBookmarks(el, ctx);
          let bmStarts = "";
          let bmEnds = "";
          bms.forEach((b) => {
            bmStarts += `<w:bookmarkStart w:id="${b.id}" w:name="${esc(b.name)}"/>`;
            bmEnds = `<w:bookmarkEnd w:id="${b.id}"/>` + bmEnds;
          });

          let innerXml = "";
          if (!isPlaceholderEmptyDiv) {
            const walkChildState = state.isHeaderFooter && !newState.fontSize
              ? { ...newState, fontSize: `${EDITOR_TYPOGRAPHY.headerFooterFontSizePx}px` }
              : newState;
            Array.from(el.childNodes).forEach((child) => {
              innerXml += walk(child, walkChildState);
            });
          }

          return `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ""}${bmStarts}${innerXml}${bmEnds}</w:p>`;
        } else {
          const hasTopEdge = Boolean(
            styles["padding-top"] || styles["border-top"] || styles["border"] || el.getAttribute("data-docx-bdr-top")
          );
          const hasBotEdge = Boolean(
            styles["padding-bottom"] || styles["border-bottom"] || styles["border"] || el.getAttribute("data-docx-bdr-bottom")
          );
          return processChildNodeList(Array.from(el.childNodes), newState, {
            start: !hasTopEdge && state.collapsedBeforePx === 0,
            end: !hasBotEdge && state.collapsedAfterPx === 0,
          });
        }
      }

      if (tag === "hr") {
        return '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="CCCCCC"/></w:pBdr></w:pPr></w:p>';
      }

      if (tag === "ul" || tag === "ol") {
        if (state.forceInline) {
          let innerXml = "";
          Array.from(el.childNodes).forEach((child) => {
            innerXml += walk(child, newState);
          });
          return innerXml;
        }

        const listMetrics = getBlockMarginMetrics(el, {
          isTableCell: state.isTableCell,
          isHeaderFooter: state.isHeaderFooter,
        });
        const listBeforePx = state.collapsedBeforePx !== undefined ? state.collapsedBeforePx : listMetrics.mtPx;
        const listAfterPx = state.collapsedAfterPx !== undefined ? state.collapsedAfterPx : listMetrics.mbPx;
        const padLeftPx =
          parsePxVal(styles["padding-left"] || el.getAttribute("data-docx-padding-left")) ??
          EDITOR_TYPOGRAPHY.list.paddingLeftPx;

        const listChildren = Array.from(el.children).filter((c) => c.tagName.toLowerCase() === "li");
        const liStartAttr = tag === "ol" ? parseInt(el.getAttribute("start") || "", 10) : NaN;
        let olIdx = Number.isFinite(liStartAttr) && liStartAttr >= 1 ? liStartAttr - 1 : 0;
        listChildren.forEach((liEl, liIdx) => {
          olIdx++;
          const liState: ParseState = {
            ...newState,
            listType: tag as "ul" | "ol",
            listIndex: olIdx,
            listMarginLeftPx: padLeftPx,
            collapsedBeforePx: liIdx === 0 ? listBeforePx : undefined,
            collapsedAfterPx: liIdx === listChildren.length - 1 ? listAfterPx : undefined,
          };
          xml += walk(liEl, liState);
        });
        return xml;
      }

      if (tag === "li") {
        if (state.listType === "ol") {
          state.listIndex = state.listIndex ?? 1;
        }

        let depth = 0;
        let ancestor = el.parentElement;
        while (ancestor) {
          const atag = ancestor.tagName.toLowerCase();
          if (atag === "ul" || atag === "ol") depth++;
          ancestor = ancestor.parentElement;
        }
        const level = Math.max(0, depth - 1);
        const bulletChar = level % 2 === 1 ? "◦ " : "• ";
        const prefix = state.listType === "ol" ? `${state.listIndex}. ` : bulletChar;

        if (state.forceInline) {
          let innerXml = "";
          innerXml += `<w:r><w:t xml:space="preserve">${esc(prefix)}</w:t></w:r>`;
          Array.from(el.childNodes).forEach((child) => {
            innerXml += walk(child, newState);
          });
          return innerXml + "<w:r><w:br/></w:r>";
        }

        // Separate any nested sub-lists (ul/ol) so they emit cleanly as indented sibling paragraphs
        const directChildren: ChildNode[] = [];
        const nestedLists: Element[] = [];
        Array.from(el.childNodes).forEach((child) => {
          if (child.nodeType === Node.ELEMENT_NODE) {
            const cTag = (child as Element).tagName.toLowerCase();
            if (cTag === "ul" || cTag === "ol") {
              nestedLists.push(child as Element);
              return;
            }
          }
          directChildren.push(child);
        });

        const liMetrics = getBlockMarginMetrics(el, {
          isTableCell: state.isTableCell,
          isHeaderFooter: state.isHeaderFooter,
        });
        const effBeforePx = state.collapsedBeforePx !== undefined ? state.collapsedBeforePx : liMetrics.mtPx;
        const effAfterPx = state.collapsedAfterPx !== undefined && nestedLists.length === 0
          ? state.collapsedAfterPx
          : liMetrics.mbPx;
        const lh = styles["line-height"] || el.getAttribute("data-docx-line-height");
        const liPadPx = state.listMarginLeftPx ?? EDITOR_TYPOGRAPHY.list.paddingLeftPx;
        const leftTwips = Math.max(240, pxToTwips(liPadPx) * (level + 1));

        const beforeTwips = Math.max(0, pxToTwips(effBeforePx));
        const afterTwips = Math.max(0, pxToTwips(effAfterPx));
        if (ctx.diagnostics && !state.isHeaderFooter) {
          const ps = ctx.diagnostics.paragraphSpacings;
          ps.count++;
          ps.maxBeforeTwips = Math.max(ps.maxBeforeTwips, beforeTwips);
          ps.maxAfterTwips = Math.max(ps.maxAfterTwips, afterTwips);
          if (ps.samples.length < 30) {
            ps.samples.push({ tag: "li", beforeTwips, afterTwips });
          }
        }
        let pPr = `<w:spacing w:before="${beforeTwips}" w:after="${afterTwips}"${buildLineSpacingAttrs(lh, EDITOR_TYPOGRAPHY.bodyLineHeight, el, ctx)}/>`;
        pPr += `<w:ind w:left="${leftTwips}" w:hanging="240"/>`;
        const wAlign = normalizeJc(styles["text-align"] || el.getAttribute("align") || el.getAttribute("data-docx-align"));
        if (wAlign) pPr += `<w:jc w:val="${esc(wAlign)}"/>`;

        const bms = getElementBookmarks(el, ctx);
        let bmStarts = "";
        let bmEnds = "";
        bms.forEach((b) => {
          bmStarts += `<w:bookmarkStart w:id="${b.id}" w:name="${esc(b.name)}"/>`;
          bmEnds = `<w:bookmarkEnd w:id="${b.id}"/>` + bmEnds;
        });

        let prefixRPr = "";
        const prefixFont = cleanFontFamily(newState.fontFamily);
        if (prefixFont) prefixRPr += `<w:rFonts w:ascii="${esc(prefixFont)}" w:hAnsi="${esc(prefixFont)}" w:cs="${esc(prefixFont)}"/>`;
        if (newState.bold) prefixRPr += "<w:b/>";
        if (newState.italic) prefixRPr += "<w:i/>";
        if (newState.color) {
          const hex = parseColorToHex(newState.color);
          if (hex) prefixRPr += `<w:color w:val="${hex}"/>`;
        }
        if (newState.fontSize) {
          const sz = parseFontSize(newState.fontSize);
          if (sz) prefixRPr += `<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/>`;
        }

        xml += "<w:p>";
        xml += `<w:pPr>${pPr}</w:pPr>`;
        xml += bmStarts;
        xml += `<w:r>${prefixRPr ? `<w:rPr>${prefixRPr}</w:rPr>` : ""}<w:t xml:space="preserve">${esc(prefix)}</w:t></w:r>`;

        let directXml = "";
        directChildren.forEach((child) => {
          directXml += walk(child, { ...newState, forceInline: true });
        });
        // Avoid trailing hard line break inside <li><p>...</p></li>
        if (directXml.endsWith("<w:r><w:br/></w:r>")) {
          directXml = directXml.slice(0, -"<w:r><w:br/></w:r>".length);
        }
        xml += directXml;

        xml += bmEnds;
        xml += "</w:p>";

        nestedLists.forEach((nl, nlIdx) => {
          const nlState: ParseState = {
            ...newState,
            collapsedAfterPx:
              nlIdx === nestedLists.length - 1 ? state.collapsedAfterPx : undefined,
          };
          xml += walk(nl, nlState);
        });
        return xml;
      }

      if (tag === "table") {
        if (state.forceInline) {
          let innerXml = "";
          Array.from(el.childNodes).forEach((child) => {
            innerXml += walk(child, newState);
          });
          return innerXml;
        }

        xml += parseTableToOpenXML(el as HTMLTableElement, newState, options.cw, ctx, options.maxContentHeightPx);
        return xml;
      }

      const buildPictureRunXml = (
        src: string,
        rawW: number,
        rawH: number,
        wrapMeta?: { wrapMode?: string; alignment?: string; x?: number; y?: number; zIndex?: number }
      ) => {
        let wPx = Math.max(20, Math.round(rawW));
        let hPx = Math.max(20, Math.round(rawH));
        if (options.cw > 0 && wPx > options.cw) {
          const ratio = hPx / wPx;
          wPx = Math.round(options.cw);
          hPx = Math.max(20, Math.round(wPx * ratio));
        }

        const imgRel = handleImage(src, options.partRels, ctx);
        if (!imgRel) return "";
        const { rId, isExternal } = imgRel;
        const blipAttr = isExternal ? `r:link="${rId}"` : `r:embed="${rId}"`;
        const cx = Math.round(wPx * 9525);
        const cy = Math.round(hPx * 9525);
        const docPrId = ctx.imgCounter.value + 1000;
        const picName = `Picture ${docPrId}`;
        const graphicInner = `<wp:extent cx="${cx}" cy="${cy}"/>
              <wp:effectExtent l="0" t="0" r="0" b="0"/>
              <wp:docPr id="${docPrId}" name="${picName}"/>
              <wp:cNvGraphicFramePr>
                <a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/>
              </wp:cNvGraphicFramePr>
              <a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
                <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
                  <pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
                    <pic:nvPicPr>
                      <pic:cNvPr id="${docPrId}" name="${picName}"/>
                      <pic:cNvPicPr/>
                    </pic:nvPicPr>
                    <pic:blipFill>
                      <a:blip ${blipAttr}/>
                      <a:stretch>
                        <a:fillRect/>
                      </a:stretch>
                    </pic:blipFill>
                    <pic:spPr>
                      <a:xfrm>
                        <a:off x="0" y="0"/>
                        <a:ext cx="${cx}" cy="${cy}"/>
                      </a:xfrm>
                      <a:prstGeom prst="rect">
                        <a:avLst/>
                      </a:prstGeom>
                    </pic:spPr>
                  </pic:pic>
                </a:graphicData>
              </a:graphic>`;

        const wrapMode = wrapMeta?.wrapMode || "inline";
        if (wrapMode !== "inline") {
          const isAbs = wrapMode === "behind" || wrapMode === "inFront";
          const zVal = wrapMeta?.zIndex;
          const behindDoc = wrapMode === "behind" || (zVal !== undefined && zVal < 0) ? "1" : "0";
          const baseZ = zVal !== undefined && Number.isFinite(zVal) ? zVal : wrapMode === "behind" ? -1 : wrapMode === "inFront" ? 25 : 10;
          const relHeight = String(251658240 + Math.max(0, baseZ + 100) * 1024 + ctx.imgCounter.value);
          const align = wrapMeta?.alignment === "right" ? "right" : wrapMeta?.alignment === "center" ? "center" : "left";
          const xEmu = Math.round((isAbs ? Math.max(0, wrapMeta?.x || 0) : wrapMeta?.x || 0) * 9525);
          const yEmu = Math.round((isAbs ? Math.max(0, wrapMeta?.y || 0) : wrapMeta?.y || 0) * 9525);
          const posHXml = isAbs
            ? `<wp:positionH relativeFrom="page"><wp:posOffset>${xEmu}</wp:posOffset></wp:positionH>`
            : `<wp:positionH relativeFrom="column"><wp:align>${align}</wp:align></wp:positionH>`;
          const posVXml = isAbs
            ? `<wp:positionV relativeFrom="page"><wp:posOffset>${yEmu}</wp:posOffset></wp:positionV>`
            : `<wp:positionV relativeFrom="paragraph"><wp:posOffset>${yEmu}</wp:posOffset></wp:positionV>`;
          const wrapPolygon = `<wp:wrapPolygon edited="0"><wp:start x="0" y="0"/><wp:lineTo x="0" y="21600"/><wp:lineTo x="21600" y="21600"/><wp:lineTo x="21600" y="0"/><wp:lineTo x="0" y="0"/></wp:wrapPolygon>`;
          const wrapXml =
            wrapMode === "square"
              ? '<wp:wrapSquare wrapText="bothSides"/>'
              : wrapMode === "tight"
                ? `<wp:wrapTight wrapText="bothSides">${wrapPolygon}</wp:wrapTight>`
                : wrapMode === "through"
                  ? `<wp:wrapThrough wrapText="bothSides">${wrapPolygon}</wp:wrapThrough>`
                  : wrapMode === "topBottom"
                    ? "<wp:wrapTopAndBottom/>"
                    : "<wp:wrapNone/>";

          const distSides = wrapMode === "square" || wrapMode === "tight" || wrapMode === "through" ? 95250 : 0;
          const drawXml = `<w:drawing>
            <wp:anchor distT="0" distB="0" distL="${distSides}" distR="${distSides}" simplePos="0" relativeHeight="${relHeight}" behindDoc="${behindDoc}" locked="0" layoutInCell="1" allowOverlap="1">
              <wp:simplePos x="0" y="0"/>
              ${posHXml}
              ${posVXml}
              <wp:extent cx="${cx}" cy="${cy}"/>
              <wp:effectExtent l="0" t="0" r="0" b="0"/>
              ${wrapXml}
              <wp:docPr id="${docPrId}" name="${picName}"/>
              <wp:cNvGraphicFramePr>
                <a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/>
              </wp:cNvGraphicFramePr>
              <a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
                <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
                  <pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
                    <pic:nvPicPr>
                      <pic:cNvPr id="${docPrId}" name="${picName}"/>
                      <pic:cNvPicPr/>
                    </pic:nvPicPr>
                    <pic:blipFill>
                      <a:blip ${blipAttr}/>
                      <a:stretch>
                        <a:fillRect/>
                      </a:stretch>
                    </pic:blipFill>
                    <pic:spPr>
                      <a:xfrm>
                        <a:off x="0" y="0"/>
                        <a:ext cx="${cx}" cy="${cy}"/>
                      </a:xfrm>
                      <a:prstGeom prst="rect">
                        <a:avLst/>
                      </a:prstGeom>
                    </pic:spPr>
                  </pic:pic>
                </a:graphicData>
              </a:graphic>
            </wp:anchor>
          </w:drawing>`;
          return `<w:r>${drawXml}</w:r>`;
        }

        const drawXml = `<w:drawing>
            <wp:inline distT="0" distB="0" distL="0" distR="0">
              ${graphicInner}
            </wp:inline>
          </w:drawing>`;
        return `<w:r>${drawXml}</w:r>`;
      };

      if (tag === "figcaption") {
        if (state.forceInline) {
          let innerXml = "";
          Array.from(el.childNodes).forEach((child) => {
            innerXml += walk(child, newState);
          });
          return innerXml;
        }
        const align = styles["text-align"] || el.getAttribute("align") || el.getAttribute("data-docx-align") || "center";
        const wAlign = normalizeJc(align) || "center";
        const capMetrics = getBlockMarginMetrics(el, {
          isTableCell: state.isTableCell,
          isHeaderFooter: state.isHeaderFooter,
        });
        const effBefore = state.collapsedBeforePx !== undefined ? state.collapsedBeforePx : capMetrics.mtPx;
        const effAfter = state.collapsedAfterPx !== undefined ? state.collapsedAfterPx : capMetrics.mbPx;
        const capLh = styles["line-height"] || el.getAttribute("data-docx-line-height");
        let innerXml = "";
        Array.from(el.childNodes).forEach((child) => {
          innerXml += walk(child, { ...newState, forceInline: true, italic: newState.italic ?? true });
        });
        const capSpacing = `<w:spacing w:before="${Math.max(0, pxToTwips(effBefore))}" w:after="${Math.max(0, pxToTwips(effAfter))}"${buildLineSpacingAttrs(capLh, EDITOR_TYPOGRAPHY.bodyLineHeight, el)}/>`;
        return `<w:p><w:pPr>${capSpacing}<w:jc w:val="${esc(wAlign)}"/></w:pPr>${innerXml}</w:p>`;
      }

      if (tag === "figure") {
        const figWrapMode = el.getAttribute("data-wrap-mode") || "";
        const figWrapAlign = el.getAttribute("data-wrap-align") || "";
        let figAlignment = figWrapAlign || styles["text-align"] || "";
        if (!figAlignment) {
          const floatDir = styles["float"] || "";
          const m = styles["margin"] || "";
          if (floatDir === "right") figAlignment = "right";
          else if (floatDir === "left") figAlignment = "left";
          else if (m.includes("auto 0px 0px auto") || m.includes("14px 0 14px auto")) figAlignment = "right";
          else if (m.includes("14px auto 14px 0") || m.includes("0 auto")) figAlignment = "left";
          else if (m.includes("auto")) figAlignment = "center";
        }

        const isInsideTableCell = Boolean(el.closest("td, th"));
        const isInsideParagraph = Boolean(
          state.forceInline ||
            isInsideTableCell ||
            el.parentElement?.closest("p, h1, h2, h3, h4, h5, h6, li, blockquote")
        );

        const figZRaw = el.getAttribute("data-docx-zindex") || el.getAttribute("data-z-index") || styles["z-index"];
        const figZIndex = figZRaw && !Number.isNaN(parseInt(figZRaw, 10)) ? parseInt(figZRaw, 10) : undefined;
        const figMetrics = getBlockMarginMetrics(el, {
          isTableCell: isInsideTableCell || state.isTableCell,
          isHeaderFooter: state.isHeaderFooter,
        });
        const figBeforePx = state.collapsedBeforePx !== undefined ? state.collapsedBeforePx : figMetrics.mtPx;
        const figAfterPx = state.collapsedAfterPx !== undefined ? state.collapsedAfterPx : figMetrics.mbPx;

        const formatFigureParagraph = (
          picRun: string,
          resolvedWrap: string,
          wAlign: string,
          hasCaption: boolean
        ): string => {
          const isNonFlowFloat =
            resolvedWrap === "behind" ||
            resolvedWrap === "inFront" ||
            resolvedWrap === "square" ||
            resolvedWrap === "tight" ||
            resolvedWrap === "through";
          if (isNonFlowFloat) {
            return `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/><w:rPr><w:sz w:val="2"/><w:szCs w:val="2"/></w:rPr></w:pPr>${picRun}</w:p>`;
          }
          const keepWithCaption = hasCaption ? "<w:keepNext/>" : "";
          const pBefore = Math.max(0, pxToTwips(figBeforePx));
          const pAfter = hasCaption ? 0 : Math.max(0, pxToTwips(figAfterPx));
          if (resolvedWrap === "topBottom") {
            return `<w:p><w:pPr>${keepWithCaption}<w:spacing w:before="${pBefore}" w:after="${pAfter}" w:line="20" w:lineRule="exact"/><w:jc w:val="${esc(wAlign)}"/><w:rPr><w:sz w:val="2"/><w:szCs w:val="2"/></w:rPr></w:pPr>${picRun}</w:p>`;
          }
          return `<w:p><w:pPr>${keepWithCaption}<w:spacing w:before="${pBefore}" w:after="${pAfter}" w:line="240" w:lineRule="auto"/><w:jc w:val="${esc(wAlign)}"/></w:pPr>${picRun}</w:p>`;
        };

        if (el.getAttribute("data-docx-rasterized") === "true") {
          const imgNode = el.querySelector("img");
          const imgSrc = imgNode?.getAttribute("src") || "";
          const resolvedWrap = isInsideTableCell ? "inline" : figWrapMode || "inline";
          const alignVal = figAlignment || "center";
          const wAlign = normalizeJc(alignVal) || "center";
          const posX = parseFloat(el.getAttribute("data-docx-x") || "0") || parsePxVal(styles["left"]) || 0;
          const posY = parseFloat(el.getAttribute("data-docx-y") || "0") || parsePxVal(styles["top"]) || 0;
          const captionEl = el.querySelector("figcaption");
          const hasCaption = Boolean(captionEl && captionEl.textContent?.trim());

          let figureXml = "";
          if (imgSrc) {
            const picRun = buildPictureRunXml(
              imgSrc,
              parsePxVal(imgNode?.getAttribute("data-docx-width")) || parsePxVal(imgNode?.style.width) || 360,
              parsePxVal(imgNode?.getAttribute("data-docx-height")) || parsePxVal(imgNode?.style.height) || 240,
              { wrapMode: resolvedWrap, alignment: alignVal, x: posX, y: posY, zIndex: figZIndex }
            );
            if (picRun) {
              if (isInsideParagraph && !el.closest("td, th")) {
                return picRun;
              }
              figureXml += formatFigureParagraph(picRun, resolvedWrap, wAlign, hasCaption);
            }
          }

          if (captionEl && captionEl.textContent?.trim()) {
            figureXml += walk(captionEl, { ...newState, collapsedAfterPx: figAfterPx });
          }
          return figureXml;
        }

        const rawPicConfig = el.getAttribute("data-picture-config");
        if (el.classList.contains("editor-picture-figure") && rawPicConfig) {
          try {
            const picCfg = JSON.parse(decodeURIComponent(rawPicConfig)) as {
              src?: string;
              width?: number;
              height?: number;
              alignment?: string;
              wrapMode?: string;
              x?: number;
              y?: number;
              zIndex?: number;
              caption?: string;
            };
            const imgNode = el.querySelector("img");
            const imgSrc = imgNode?.getAttribute("src") || picCfg.src;
            const resolvedWrap = isInsideTableCell ? "inline" : picCfg.wrapMode || figWrapMode || "inline";
            const alignVal = picCfg.alignment || figAlignment || "left";
            const wAlign = normalizeJc(alignVal) || "left";
            const posX = picCfg.x ?? (parsePxVal(styles["left"]) || 0);
            const posY = picCfg.y ?? (parsePxVal(styles["top"]) || 0);
            const zIdx = picCfg.zIndex ?? figZIndex;
            const captionEl = el.querySelector("figcaption");
            const hasCaption = Boolean((captionEl || picCfg.caption) && (!isInsideParagraph || isInsideTableCell));
            let figureXml = "";
            if (imgSrc) {
              const picRun = buildPictureRunXml(
                imgSrc,
                parsePxVal(imgNode?.getAttribute("data-docx-width")) ||
                  parsePxVal(imgNode?.style.width) ||
                  picCfg.width ||
                  360,
                parsePxVal(imgNode?.getAttribute("data-docx-height")) ||
                  parsePxVal(imgNode?.style.height) ||
                  picCfg.height ||
                  240,
                { wrapMode: resolvedWrap, alignment: alignVal, x: posX, y: posY, zIndex: zIdx }
              );
              if (picRun) {
                if (isInsideParagraph && !isInsideTableCell) {
                  return picRun;
                }
                figureXml += formatFigureParagraph(picRun, resolvedWrap, wAlign, hasCaption);
              }
            }
            if (captionEl && (!isInsideParagraph || isInsideTableCell)) {
              figureXml += walk(captionEl, { ...newState, collapsedAfterPx: figAfterPx });
            } else if (picCfg.caption && (!isInsideParagraph || isInsideTableCell)) {
              figureXml += `<w:p><w:pPr><w:spacing w:before="60" w:after="${Math.max(0, pxToTwips(figAfterPx))}"${buildLineSpacingAttrs(null, EDITOR_TYPOGRAPHY.bodyLineHeight)}/><w:jc w:val="${esc(wAlign)}"/></w:pPr><w:r><w:rPr><w:i/></w:rPr><w:t xml:space="preserve">${esc(picCfg.caption)}</w:t></w:r></w:p>`;
            }
            return figureXml;
          } catch {
            // fall through to generic figure walking
          }
        }

        if (isInsideParagraph) {
          let inlineFigXml = "";
          Array.from(el.childNodes).forEach((child) => {
            inlineFigXml += walk(child, { ...newState, forceInline: true });
          });
          return inlineFigXml;
        }

        const alignVal = figAlignment || "center";
        const wAlign = alignVal === "justify" ? "both" : alignVal;
        let containerXml = "";
        let inlineBuffer: Node[] = [];
        const flushFigBuffer = () => {
          if (inlineBuffer.length === 0) return;
          let pInner = "";
          inlineBuffer.forEach((c) => {
            pInner += walk(c, { ...newState, forceInline: true });
          });
          if (pInner.trim()) {
            containerXml += `<w:p><w:pPr><w:jc w:val="${esc(wAlign)}"/></w:pPr>${pInner}</w:p>`;
          }
          inlineBuffer = [];
        };

        Array.from(el.childNodes).forEach((child) => {
          if (isBlockElement(child)) {
            flushFigBuffer();
            containerXml += walk(child, newState);
          } else {
            inlineBuffer.push(child);
          }
        });
        flushFigBuffer();
        return containerXml;
      }

      if (tag === "img") {
        const src = el.getAttribute("src") || "";
        const styleW = styles["width"] || el.getAttribute("data-docx-width") || el.getAttribute("width");
        const styleH = styles["height"] || el.getAttribute("data-docx-height") || el.getAttribute("height");
        let wPx = parsePxVal(styleW);
        let hPx = parsePxVal(styleH);

        if (wPx === null || hPx === null) {
          const parentFigure = el.closest("figure[data-picture-config]");
          const rawPicConfig = parentFigure?.getAttribute("data-picture-config");
          if (rawPicConfig) {
            try {
              const cfg = JSON.parse(decodeURIComponent(rawPicConfig)) as {
                width?: number;
                height?: number;
              };
              if (wPx === null && cfg.width) wPx = cfg.width;
              if (hPx === null && cfg.height) hPx = cfg.height;
            } catch {
              // ignore
            }
          }
        }

        const finalW = wPx ?? 300;
        const finalH = hPx ?? 200;

        const parentFig = el.closest("figure");
        const imgWrapMode =
          parentFig?.getAttribute("data-wrap-mode") ||
          el.getAttribute("data-wrap-mode") ||
          "inline";
        const imgWrapAlign =
          parentFig?.getAttribute("data-wrap-align") ||
          el.getAttribute("data-wrap-align") ||
          (styles["float"] === "right" ? "right" : "left");
        const imgX = parsePxVal(parentFig?.style.left || styles["left"]) || 0;
        const imgY = parsePxVal(parentFig?.style.top || styles["top"]) || 0;

        const bms = getElementBookmarks(el, ctx);
        let bStarts = "";
        let bEnds = "";
        bms.forEach((b) => {
          bStarts += `<w:bookmarkStart w:id="${b.id}" w:name="${esc(b.name)}"/>`;
          bEnds = `<w:bookmarkEnd w:id="${b.id}"/>` + bEnds;
        });

        const picRun = buildPictureRunXml(src, finalW, finalH, {
          wrapMode: imgWrapMode,
          alignment: imgWrapAlign,
          x: imgX,
          y: imgY,
        });
        if (picRun) {
          xml += `${bStarts}${picRun}${bEnds}`;
        }
        return xml;
      }

      const fieldType = el.getAttribute("data-field") || el.getAttribute("data-field-type") || (el.className?.includes("editor-field") || el.className?.includes("hf-field") ? el.getAttribute("data-field") : null);
      if (fieldType) {
        if (fieldType === "page-number") {
          xml += '<w:fldSimple w:instr="PAGE"/>';
        } else if (fieldType === "total-pages") {
          xml += '<w:fldSimple w:instr="NUMPAGES"/>';
        } else if (fieldType === "page-x") {
          xml += '<w:r><w:t xml:space="preserve">Page </w:t></w:r><w:fldSimple w:instr="PAGE"/>';
        } else if (fieldType === "page-x-of-y" || fieldType === "x-of-y") {
          const prefix = fieldType === "page-x-of-y" ? '<w:r><w:t xml:space="preserve">Page </w:t></w:r>' : '';
          xml += `${prefix}<w:fldSimple w:instr="PAGE"/><w:r><w:t xml:space="preserve"> of </w:t></w:r><w:fldSimple w:instr="NUMPAGES"/>`;
        } else if (fieldType === "date") {
          xml += '<w:fldSimple w:instr="DATE"/>';
        } else if (fieldType === "time") {
          xml += '<w:fldSimple w:instr="TIME"/>';
        } else if (fieldType === "title") {
          xml += '<w:fldSimple w:instr="TITLE"/>';
        } else if (fieldType === "author") {
          xml += '<w:fldSimple w:instr="AUTHOR"/>';
        } else if (fieldType === "filename") {
          xml += '<w:fldSimple w:instr="FILENAME"/>';
        } else if (fieldType === "company") {
          xml += '<w:fldSimple w:instr="DOCPROPERTY Company"/>';
        }
        return xml;
      }

      if (tag === "a") {
        const href = (el.getAttribute("href") || "").trim();
        const dataTargetId = (el.getAttribute("data-target-id") || "").trim();
        const dataCrossRef = el.getAttribute("data-cross-ref");
        const title = el.getAttribute("title") || el.getAttribute("data-tooltip") || "";

        const isBookmark =
          el.hasAttribute("data-bookmark") ||
          el.hasAttribute("data-bookmark-id") ||
          el.classList.contains("bookmark-anchor") ||
          Boolean(el.id && (el.id.startsWith("bookmark_") || el.id.startsWith("bm_")));

        const isInternal =
          Boolean(dataTargetId) ||
          Boolean(dataCrossRef) ||
          href.startsWith("#");

        const isEmail =
          href.startsWith("mailto:") ||
          (!isInternal && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(href));

        const isExternal =
          !isInternal &&
          !isEmail &&
          href !== "" &&
          href !== "#" &&
          !href.startsWith("javascript:");

        const isLink = isExternal || isEmail || isInternal;

        const linkState: ParseState = isLink
          ? {
            ...newState,
            isHyperlink: true,
            forceInline: true,
            color: styles["color"] || state.color || "0563C1",
            underline: styles["text-decoration"]
              ? styles["text-decoration"].includes("underline")
              : (state.underline ?? true),
          }
          : { ...newState, forceInline: true };

        let innerXml = "";
        Array.from(el.childNodes).forEach((child) => {
          innerXml += walk(child, linkState);
        });

        // Ensure bookmark has visible bookmark symbol 🔖 in MS Word
        const hasBookmarkSymbol = el.textContent?.includes("🔖");
        let bookmarkSymbolXml = "";
        if (isBookmark && !hasBookmarkSymbol) {
          const fontSizeVal = linkState.fontSize ? parseFontSize(linkState.fontSize) : null;
          const szAttr = fontSizeVal ? `<w:sz w:val="${fontSizeVal}"/>` : "";
          bookmarkSymbolXml = `<w:r><w:rPr><w:rFonts w:ascii="Segoe UI Emoji" w:hAnsi="Segoe UI Emoji" w:cs="Segoe UI Emoji"/>${szAttr}</w:rPr><w:t xml:space="preserve">🔖 </w:t></w:r>`;
        }

        if (!innerXml.trim() && isLink) {
          const displayText = el.innerText?.trim() || el.textContent?.trim() || href || dataTargetId;
          if (displayText) {
            const escaped = esc(displayText);
            let rPr = '<w:rStyle w:val="Hyperlink"/>';
            if (linkState.fontFamily) rPr += `<w:rFonts w:ascii="${esc(linkState.fontFamily)}" w:hAnsi="${esc(linkState.fontFamily)}"/>`;
            if (linkState.bold) rPr += "<w:b/>";
            if (linkState.italic) rPr += "<w:i/>";
            rPr += '<w:color w:val="0563C1"/><w:u w:val="single"/>';
            innerXml = `<w:r><w:rPr>${rPr}</w:rPr><w:t xml:space="preserve">${escaped}</w:t></w:r>`;
          }
        } else if (!innerXml.trim() && isBookmark) {
          const bmText = el.getAttribute("data-bookmark") || el.title || "Bookmark";
          innerXml = `<w:r><w:t xml:space="preserve">${esc(bmText)}</w:t></w:r>`;
        }

        const bms = getElementBookmarks(el, ctx);
        let bStarts = "";
        let bEnds = "";
        bms.forEach((b) => {
          bStarts += `<w:bookmarkStart w:id="${b.id}" w:name="${esc(b.name)}"/>`;
          bEnds = `<w:bookmarkEnd w:id="${b.id}"/>` + bEnds;
        });

        const tooltipAttr = title ? ` w:tooltip="${esc(title)}"` : "";

        if (isExternal || isEmail) {
          let targetUrl = href;
          if (isEmail) {
            targetUrl = targetUrl.startsWith("mailto:") ? targetUrl : `mailto:${targetUrl}`;
          } else if (targetUrl.startsWith("//")) {
            targetUrl = `https:${targetUrl}`;
          } else if (/^www\./i.test(targetUrl)) {
            targetUrl = `https://${targetUrl}`;
          }

          const rId = ctx.getNextRelId();
          options.partRels.push({
            id: rId,
            type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink",
            target: targetUrl,
            targetMode: "External",
          });

          return `${bStarts}${bookmarkSymbolXml}<w:hyperlink r:id="${rId}" w:history="1"${tooltipAttr}>${innerXml}</w:hyperlink>${bEnds}`;
        }

        if (isInternal) {
          const rawTarget = dataTargetId || (href.includes("#") ? href.split("#")[1] : "");
          const anchorName =
            ctx.targetMap?.get(rawTarget) ||
            ctx.targetMap?.get(rawTarget.toLowerCase()) ||
            sanitizeBookmarkName(rawTarget);

          return `${bStarts}${bookmarkSymbolXml}<w:hyperlink w:anchor="${esc(anchorName)}" w:history="1"${tooltipAttr}>${innerXml}</w:hyperlink>${bEnds}`;
        }

        return `${bStarts}${bookmarkSymbolXml}${innerXml}${bEnds}`;
      }

      const bms = getElementBookmarks(el, ctx);
      let innerXml = "";

      Array.from(el.childNodes).forEach((child) => {
        innerXml += walk(child, newState);
      });

      if (tag === "br") {
        innerXml += "<w:r><w:br/></w:r>";
      }

      if (bms.length > 0) {
        let bmStarts = "";
        let bmEnds = "";
        bms.forEach((b) => {
          bmStarts += `<w:bookmarkStart w:id="${b.id}" w:name="${esc(b.name)}"/>`;
          bmEnds = `<w:bookmarkEnd w:id="${b.id}"/>` + bmEnds;
        });
        return `${bmStarts}${innerXml}${bmEnds}`;
      }

      return innerXml;
    }

    return xml;
  }

  ooxml = processChildNodeList(
    Array.from(root.childNodes),
    {
      partRels: options.partRels,
      isTableCell: options.isTableCell,
      isHeaderFooter: options.isHeaderFooter,
      fontFamily: options.fontFamily,
      fontSize: options.fontSize,
      color: options.color,
    },
    true
  );
  void flushInlineNodes;

  if (!ooxml.trim() || !ooxml.includes("<w:p")) {
    ooxml = options.isTableCell
      ? '<w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr></w:p>'
      : "<w:p/>";
  }

  return ooxml;
}

function parseTableToOpenXML(
  tableEl: HTMLTableElement,
  state: ParseState,
  parentWidthPx: number,
  ctx: ExportContext,
  maxContentHeightPx?: number
): string {
  const rows = Array.from(tableEl.rows);
  if (rows.length === 0) return "";

  const tableBms = getElementBookmarks(tableEl, ctx);
  let tblBmStarts = "";
  let tblBmEnds = "";
  tableBms.forEach((b) => {
    tblBmStarts += `<w:bookmarkStart w:id="${b.id}" w:name="${esc(b.name)}"/>`;
    tblBmEnds = `<w:bookmarkEnd w:id="${b.id}"/>` + tblBmEnds;
  });

  const styleAttr = tableEl.getAttribute("style");
  const styles = parseStyleAttr(styleAttr);
  const st = styleAttr || "";
  const isCenter = /margin(-left)?\s*:\s*auto/i.test(st) && /margin(-right)?\s*:\s*auto/i.test(st);
  const isRight = /margin-left\s*:\s*auto/i.test(st) && !/margin-right\s*:\s*auto/i.test(st);
  const align = isCenter ? "center" : isRight ? "right" : "left";

  const layoutMode = tableEl.getAttribute("data-table-layout") || "window";
  const tblExplicitW = parsePxVal(styles["width"]) ?? parsePxVal(tableEl.getAttribute("width"));
  const targetWidthPx = Math.min(tblExplicitW && tblExplicitW > 10 ? tblExplicitW : parentWidthPx, parentWidthPx);
  const tblWTwips = Math.round(targetWidthPx * 15);

  const R = rows.length;
  let maxCols = 0;

  const grid: Array<Array<(GridCell & { sourceElement?: HTMLTableCellElement }) | undefined>> = Array.from({ length: R }, () => []);

  for (let r = 0; r < R; r++) {
    let c = 0;
    const tr = rows[r];
    const cells = Array.from(tr.cells);

    for (let cellIdx = 0; cellIdx < cells.length; cellIdx++) {
      const td = cells[cellIdx];
      const colSpan = td.colSpan || 1;
      const rowSpan = td.rowSpan || 1;

      while (grid[r][c] !== undefined) {
        c++;
      }

      const wStr =
        td.style.width ||
        td.getAttribute("data-docx-width") ||
        td.getAttribute("width") ||
        "";
      const widthPx = parsePxVal(wStr) ?? (targetWidthPx / colSpan);

      const cellData: GridCell & { sourceElement?: HTMLTableCellElement } = {
        element: td,
        sourceElement: td,
        isRowSpanStart: rowSpan > 1,
        colSpan,
        rowSpan,
        widthPx,
      };

      for (let i = 0; i < rowSpan; i++) {
        for (let j = 0; j < colSpan; j++) {
          if (r + i < R) {
            if (i === 0 && j === 0) {
              grid[r + i][c + j] = cellData;
            } else {
              grid[r + i][c + j] = {
                isMerged: true,
                sourceElement: td,
                isVMergeContinue: i > 0,
                isHMergeContinue: j > 0,
                colSpan: j === 0 ? colSpan : 1,
                rowSpan,
                widthPx: widthPx / colSpan,
              };
            }
          }
        }
      }
      c += colSpan;
    }
    if (c > maxCols) maxCols = c;
  }

  // Prefer <colgroup> <col> widths if present
  const colEls = Array.from(tableEl.querySelectorAll("colgroup > col")) as HTMLElement[];
  const colWidthsPx: number[] = Array.from({ length: maxCols }, () => 0);
  for (let c = 0; c < maxCols; c++) {
    let foundWidth = 0;
    if (colEls[c]) {
      const colW =
        colEls[c].getAttribute("data-docx-width") ||
        colEls[c].style.width ||
        colEls[c].getAttribute("width");
      foundWidth = parsePxVal(colW) ?? 0;
    }
    if (foundWidth === 0) {
      for (let r = 0; r < R; r++) {
        const cell = grid[r][c];
        if (cell && !cell.isMerged && cell.colSpan === 1) {
          foundWidth = cell.widthPx;
          break;
        }
      }
    }
    if (foundWidth === 0) {
      for (let r = 0; r < R; r++) {
        const cell = grid[r][c];
        if (cell && !cell.isMerged) {
          foundWidth = cell.widthPx / cell.colSpan;
          break;
        }
      }
    }
    colWidthsPx[c] = foundWidth || (targetWidthPx / maxCols);
  }

  const effectiveTableWidthPx =
    parsePxVal(tableEl.getAttribute("data-docx-table-width")) || targetWidthPx;

  const sum = colWidthsPx.reduce((a, b) => a + b, 0);
  if (sum > 0) {
    const ratio = Math.min(parentWidthPx, effectiveTableWidthPx) / sum;
    for (let i = 0; i < maxCols; i++) {
      colWidthsPx[i] *= ratio;
    }
  }

  const finalTblTwips = Math.round(colWidthsPx.reduce((a, b) => a + b, 0) * 15);

  let tblGrid = "<w:tblGrid>";
  colWidthsPx.forEach((w) => {
    tblGrid += `<w:gridCol w:w="${Math.max(120, Math.round(w * 15))}"/>`;
  });
  tblGrid += "</w:tblGrid>";

  let tblPr = "";
  tblPr += layoutMode === "contents"
    ? '<w:tblW w:w="0" w:type="auto"/>'
    : `<w:tblW w:w="${finalTblTwips || tblWTwips}" w:type="dxa"/>`;
  tblPr += `<w:jc w:val="${align}"/>`;
  tblPr += '<w:tblCellSpacing w:w="0" w:type="dxa"/>';
  tblPr += layoutMode === "contents"
    ? '<w:tblLayout w:type="autofit"/>'
    : '<w:tblLayout w:type="fixed"/>';

  const isTableBorderless =
    tableEl.getAttribute("border") === "0" ||
    tableEl.getAttribute("data-docx-has-borders") === "0" ||
    isExplicitBorderNone(styles["border"]);

  const tblExplicitBorder = parseBorder(styles["border"]);
  const defTblBorder = isTableBorderless
    ? { val: "none", sz: "0", space: "0", color: "auto" }
    : tblExplicitBorder || { val: "single", sz: "4", space: "0", color: "CBD5E1" };

  const tblBorders = `<w:tblBorders>
    <w:top w:val="${defTblBorder.val}" w:sz="${defTblBorder.sz}" w:space="0" w:color="${defTblBorder.color}"/>
    <w:left w:val="${defTblBorder.val}" w:sz="${defTblBorder.sz}" w:space="0" w:color="${defTblBorder.color}"/>
    <w:bottom w:val="${defTblBorder.val}" w:sz="${defTblBorder.sz}" w:space="0" w:color="${defTblBorder.color}"/>
    <w:right w:val="${defTblBorder.val}" w:sz="${defTblBorder.sz}" w:space="0" w:color="${defTblBorder.color}"/>
    <w:insideH w:val="${defTblBorder.val}" w:sz="${defTblBorder.sz}" w:space="0" w:color="${defTblBorder.color}"/>
    <w:insideV w:val="${defTblBorder.val}" w:sz="${defTblBorder.sz}" w:space="0" w:color="${defTblBorder.color}"/>
  </w:tblBorders>`;
  tblPr += tblBorders;

  const hexBg = parseColorToHex(styles["background-color"] || tableEl.getAttribute("data-docx-bg"));
  if (hexBg) {
    tblPr += `<w:shd w:val="clear" w:color="auto" w:fill="${hexBg}"/>`;
  }

  const buildCellBordersXml = (el: HTMLElement) => {
    const elStyles = parseStyleAttr(el.getAttribute("style"));
    const sides = ["top", "left", "bottom", "right"] as const;
    let tcBdr = "";
    sides.forEach((side) => {
      const inlineSide = elStyles[`border-${side}`];
      const inlineAll = elStyles["border"];
      const stamped = el.getAttribute(`data-docx-bdr-${side}`);
      if (
        isExplicitBorderNone(inlineSide) ||
        (inlineSide === undefined && isExplicitBorderNone(inlineAll)) ||
        (!inlineSide && !inlineAll && isExplicitBorderNone(stamped))
      ) {
        tcBdr += `<w:${side} w:val="none" w:sz="0" w:space="0" w:color="auto"/>`;
      } else {
        const parsed = parseBorder(inlineSide || inlineAll || stamped);
        if (parsed) {
          tcBdr += `<w:${side} w:val="${parsed.val}" w:sz="${parsed.sz}" w:space="0" w:color="${parsed.color}"/>`;
        }
      }
    });
    return tcBdr ? `<w:tcBorders>${tcBdr}</w:tcBorders>` : "";
  };

  let rowsXml = "";
  for (let r = 0; r < R; r++) {
    const tr = rows[r];
    const trStyles = parseStyleAttr(tr.getAttribute("style"));

    const trHPx = parsePxVal(trStyles["height"]) ?? parsePxVal(tr.getAttribute("height"));
    const trComputedHPx = parsePxVal(tr.getAttribute("data-docx-height"));
    const maxCellComputedHPx = Array.from(tr.cells).reduce<number | null>((maxH, cell) => {
      const cStyles = parseStyleAttr(cell.getAttribute("style"));
      const ch =
        parsePxVal(cStyles["height"]) ??
        parsePxVal(cell.getAttribute("data-docx-height")) ??
        parsePxVal(cell.getAttribute("height"));
      if (ch === null) return maxH;
      return maxH === null ? ch : Math.max(maxH, ch);
    }, null);
    const effectiveRowHPx = [trHPx, trComputedHPx, maxCellComputedHPx].reduce<number | null>((mx, v) => {
      if (v === null || v <= 0) return mx;
      return mx === null ? v : Math.max(mx, v);
    }, null);

    const breakInside = (trStyles["break-inside"] || trStyles["page-break-inside"] || "")
      .trim()
      .toLowerCase();
    const isHeaderRow = tr.parentElement?.tagName.toLowerCase() === "thead";
    const rowSplitLimitPx =
      maxContentHeightPx && maxContentHeightPx > 100
        ? Math.max(100, Math.round(maxContentHeightPx * 0.85))
        : Number.POSITIVE_INFINITY;
    const allowRowSplit =
      !isHeaderRow &&
      (breakInside === "auto"
        ? effectiveRowHPx !== null && effectiveRowHPx > rowSplitLimitPx * 0.5
        : breakInside === "avoid"
          ? effectiveRowHPx !== null &&
            maxContentHeightPx !== undefined &&
            maxContentHeightPx > 100 &&
            effectiveRowHPx > maxContentHeightPx
          : effectiveRowHPx !== null && effectiveRowHPx > rowSplitLimitPx);

    let trPr = allowRowSplit ? "" : "<w:cantSplit/>";
    if (isHeaderRow) {
      trPr += "<w:tblHeader/>";
    }
    if (trHPx) {
      trPr += `<w:trHeight w:val="${Math.round(trHPx * 15)}" w:hRule="atLeast"/>`;
    }
    if (ctx.diagnostics && !state.isHeaderFooter) {
      ctx.diagnostics.tableRows.totalRows++;
      if (allowRowSplit) {
        ctx.diagnostics.tableRows.splittableRows++;
      } else {
        ctx.diagnostics.tableRows.cantSplitRows++;
      }
      if (effectiveRowHPx !== null && ctx.diagnostics.tableRows.rowHeightsPx.length < 40) {
        ctx.diagnostics.tableRows.rowHeightsPx.push(Math.round(effectiveRowHPx * 100) / 100);
      }
    }

    let cellsXml = "";
    for (let c = 0; c < maxCols; c++) {
      const cell = grid[r][c];
      if (!cell) {
        cellsXml += `<w:tc><w:tcPr><w:tcW w:w="${Math.max(120, Math.round(colWidthsPx[c] * 15))}" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr></w:p></w:tc>`;
        continue;
      }

      const spanCount = Math.max(1, cell.colSpan || 1);
      const spannedWidthPx = colWidthsPx
        .slice(c, c + spanCount)
        .reduce((acc, w) => acc + w, 0) || cell.widthPx * spanCount;
      const spannedTwips = Math.max(120, Math.round(spannedWidthPx * 15));

      if (cell.isMerged) {
        if (cell.isVMergeContinue && !cell.isHMergeContinue) {
          let tcPr = `<w:tcW w:w="${spannedTwips}" w:type="dxa"/>`;
          if (spanCount > 1) {
            tcPr += `<w:gridSpan w:val="${spanCount}"/>`;
          }
          tcPr += '<w:vMerge w:val="continue"/>';
          if (cell.sourceElement) {
            tcPr += buildCellBordersXml(cell.sourceElement);
            const srcStyles = parseStyleAttr(cell.sourceElement.getAttribute("style"));
            const srcBg =
              parseColorToHex(srcStyles["background-color"]) ||
              parseColorToHex(cell.sourceElement.getAttribute("data-docx-bg")) ||
              parseColorToHex(cell.sourceElement.getAttribute("bgcolor"));
            if (srcBg) {
              tcPr += `<w:shd w:val="clear" w:color="auto" w:fill="${srcBg}"/>`;
            }
          }
          cellsXml += `<w:tc><w:tcPr>${tcPr}</w:tcPr><w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr></w:p></w:tc>`;
        }
        continue;
      }

      const td = cell.element!;
      const tdStyles = parseStyleAttr(td.getAttribute("style"));
      const isHeaderCell = td.tagName.toLowerCase() === "th";

      let tcPr = "";
      tcPr += `<w:tcW w:w="${spannedTwips}" w:type="dxa"/>`;

      if (spanCount > 1) {
        tcPr += `<w:gridSpan w:val="${spanCount}"/>`;
      }
      if (cell.rowSpan > 1) {
        tcPr += '<w:vMerge w:val="restart"/>';
      }

      tcPr += buildCellBordersXml(td);

      const cellBg =
        parseColorToHex(tdStyles["background-color"]) ||
        parseColorToHex(td.getAttribute("data-docx-bg")) ||
        parseColorToHex(td.getAttribute("bgcolor")) ||
        (isHeaderCell ? "F8FAFC" : null);
      if (cellBg) {
        tcPr += `<w:shd w:val="clear" w:color="auto" w:fill="${cellBg}"/>`;
      }

      const cellShorthandPad = parseMarginShorthand(tdStyles["padding"]);
      const padTop = tdStyles["padding-top"] || cellShorthandPad.top || td.getAttribute("data-docx-pad-top");
      const padBottom = tdStyles["padding-bottom"] || cellShorthandPad.bottom || td.getAttribute("data-docx-pad-bottom");
      const padLeft = tdStyles["padding-left"] || cellShorthandPad.left || td.getAttribute("data-docx-pad-left");
      const padRight = tdStyles["padding-right"] || cellShorthandPad.right || td.getAttribute("data-docx-pad-right");
      const topMarTwips = pxToTwips(padTop ? (parsePxVal(padTop) ?? EDITOR_TYPOGRAPHY.table.cellPaddingTopPx) : EDITOR_TYPOGRAPHY.table.cellPaddingTopPx);
      const bottomMarTwips = pxToTwips(padBottom ? (parsePxVal(padBottom) ?? EDITOR_TYPOGRAPHY.table.cellPaddingBottomPx) : EDITOR_TYPOGRAPHY.table.cellPaddingBottomPx);
      const leftMarTwips = pxToTwips(padLeft ? (parsePxVal(padLeft) ?? EDITOR_TYPOGRAPHY.table.cellPaddingLeftPx) : EDITOR_TYPOGRAPHY.table.cellPaddingLeftPx);
      const rightMarTwips = pxToTwips(padRight ? (parsePxVal(padRight) ?? EDITOR_TYPOGRAPHY.table.cellPaddingRightPx) : EDITOR_TYPOGRAPHY.table.cellPaddingRightPx);
      tcPr += `<w:tcMar><w:top w:w="${topMarTwips}" w:type="dxa"/><w:left w:w="${leftMarTwips}" w:type="dxa"/><w:bottom w:w="${bottomMarTwips}" w:type="dxa"/><w:right w:w="${rightMarTwips}" w:type="dxa"/></w:tcMar>`;

      const vAlign = tdStyles["vertical-align"] || td.getAttribute("data-docx-valign") || td.getAttribute("valign");
      if (vAlign) {
        const wVAlign = vAlign === "middle" ? "center" : vAlign;
        if (["top", "center", "bottom"].includes(wVAlign)) {
          tcPr += `<w:vAlign w:val="${wVAlign}"/>`;
        }
      }

      const cellFontFamily = tdStyles["font-family"] || td.getAttribute("data-docx-font-family") || state.fontFamily;
      const cellFontSize =
        tdStyles["font-size"] ||
        td.getAttribute("data-docx-font-size") ||
        state.fontSize ||
        `${EDITOR_TYPOGRAPHY.bodyFontSizePx}px`;
      const cellColor = tdStyles["color"] || td.getAttribute("data-docx-color") || state.color;

      const cellHtml = td.innerHTML;
      let cellOOXML = parseHtmlToOOXML(
        cellHtml,
        {
          cw: spannedWidthPx,
          partRels: state.partRels,
          isTableCell: true,
          fontFamily: cellFontFamily,
          fontSize: cellFontSize,
          color: cellColor,
        },
        ctx
      );
      if (isHeaderCell && !/<w:b\/>/.test(cellOOXML) && cellOOXML.includes("<w:r>")) {
        cellOOXML = cellOOXML
          .replace(/<w:r><w:rPr>/g, "<w:r><w:rPr><w:b/>")
          .replace(/<w:r>(?!<w:rPr>)/g, "<w:r><w:rPr><w:b/></w:rPr>");
      }
      const cellAlign = normalizeJc(tdStyles["text-align"] || td.getAttribute("align") || td.getAttribute("data-docx-align"));
      if (cellAlign && cellAlign !== "left" && !/<w:jc\b/.test(cellOOXML)) {
        cellOOXML = cellOOXML
          .replace(/<\/w:pPr>/g, `<w:jc w:val="${cellAlign}"/></w:pPr>`)
          .replace(/<w:p>(?!<w:pPr>)/g, `<w:p><w:pPr><w:jc w:val="${cellAlign}"/></w:pPr>`);
      }

      if (!cellOOXML.trim() || !cellOOXML.trimEnd().endsWith("</w:p>") && !cellOOXML.trimEnd().endsWith("<w:p/>")) {
        cellOOXML += '<w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr></w:p>';
      }
      if (r === 0 && c === 0 && tblBmStarts) {
        if (cellOOXML.includes("<w:p/>")) {
          cellOOXML = cellOOXML.replace("<w:p/>", `<w:p>${tblBmStarts}${tblBmEnds}</w:p>`);
        } else if (cellOOXML.includes("<w:p>") && cellOOXML.includes("</w:p>")) {
          cellOOXML = cellOOXML.replace("<w:p>", `<w:p>${tblBmStarts}`).replace("</w:p>", `${tblBmEnds}</w:p>`);
        }
      }

      cellsXml += `<w:tc><w:tcPr>${tcPr}</w:tcPr>${cellOOXML}</w:tc>`;
    }

    rowsXml += `<w:tr>`;
    if (trPr) rowsXml += `<w:trPr>${trPr}</w:trPr>`;
    rowsXml += cellsXml;
    rowsXml += `</w:tr>`;
  }

  return `<w:tbl><w:tblPr>${tblPr}</w:tblPr>${tblGrid}${rowsXml}</w:tbl>`;
}

function cleanHtmlChanges(html: string, accept: boolean): string {
  if (!html || typeof document === "undefined") return html || "";
  const temp = document.createElement("div");
  temp.innerHTML = html;

  temp.querySelectorAll("ins, del, [data-tc]").forEach((node) => {
    const el = node as HTMLElement;
    const tc = el.getAttribute("data-tc") || el.tagName.toLowerCase();
    if (tc === "ins") {
      if (accept) {
        const parent = el.parentNode;
        if (parent) {
          while (el.firstChild) parent.insertBefore(el.firstChild, el);
          parent.removeChild(el);
        }
      } else {
        el.remove();
      }
    } else if (tc === "del") {
      if (accept) {
        el.remove();
      } else {
        const parent = el.parentNode;
        if (parent) {
          while (el.firstChild) parent.insertBefore(el.firstChild, el);
          parent.removeChild(el);
        }
      }
    } else if (tc === "format") {
      if (accept) {
        if (el.tagName === "SPAN" && el.childNodes.length > 0) {
          const parent = el.parentNode;
          if (parent) {
            while (el.firstChild) parent.insertBefore(el.firstChild, el);
            parent.removeChild(el);
          }
        } else {
          el.removeAttribute("data-tc");
          el.removeAttribute("data-change-type");
          el.removeAttribute("data-old");
          el.removeAttribute("data-new");
          el.removeAttribute("data-user");
          el.removeAttribute("data-ts");
          el.removeAttribute("data-date");
        }
      } else {
        const type = el.getAttribute("data-change-type");
        const oldVal = el.getAttribute("data-old");
        if (type && oldVal !== null) {
          if (type === "bold") el.style.fontWeight = oldVal;
          else if (type === "italic") el.style.fontStyle = oldVal;
          else if (type === "underline") el.style.textDecoration = oldVal;
          else if (type === "font") el.style.fontFamily = oldVal;
          else if (type === "size") el.style.fontSize = oldVal;
          else if (type === "color") el.style.color = oldVal;
          else if (type === "align") el.style.textAlign = oldVal;
          else if (type === "line-spacing") el.style.lineHeight = oldVal;
          else if (type === "indent") el.style.paddingLeft = oldVal;
        }
        if (el.tagName === "SPAN") {
          const parent = el.parentNode;
          if (parent) {
            while (el.firstChild) parent.insertBefore(el.firstChild, el);
            parent.removeChild(el);
          }
        } else {
          el.removeAttribute("data-tc");
          el.removeAttribute("data-change-type");
          el.removeAttribute("data-old");
          el.removeAttribute("data-new");
          el.removeAttribute("data-user");
          el.removeAttribute("data-ts");
          el.removeAttribute("data-date");
        }
      }
    }
  });

  return temp.innerHTML;
}

function buildPgBordersXml(sec: SectionModel, fallbackPb?: SectionModel["pageBorders"], useExactOverride = false): string {
  const pb = useExactOverride ? fallbackPb : (sec.pageBordersConfig ?? sec.pageBorders ?? fallbackPb);
  if (!pb || pb.setting === "none" || pb.style === "none") return "";

  const type =
    pb.setting ||
    (pb.style === "box"
      ? "box"
      : pb.style === "shadow"
        ? "shadow"
        : pb.style === "3d"
          ? "3d"
          : "custom");

  let display = "allPages";
  if (pb.applyTo === "firstPage") display = "firstPage";
  else if (pb.applyTo === "exceptFirstPage") display = "notFirstPage";

  let xml = `<w:pgBorders w:display="${display}" w:offsetFrom="page" w:zOrder="back">`;

  const lineStyle =
    pb.lineStyle ||
    (pb.style === "dashed"
      ? "dashed"
      : pb.style === "dotted"
        ? "dotted"
        : pb.style === "double"
          ? "double"
          : pb.style === "dash-dot"
            ? "dashDot"
            : pb.style === "thick-solid"
              ? "solid"
              : "solid");

  const sideBorder = {
    style: lineStyle,
    color: pb.color || "#000000",
    width: pb.width || 1,
    art: pb.art,
  };

  const defaultAllSides = pb.setting !== "custom";
  const dist = pb.distance;
  const renderSideXml = (
    sideTag: "top" | "left" | "bottom" | "right",
    enabled?: boolean
  ) => {
    const isEnabled = enabled ?? defaultAllSides;
    if (!isEnabled || (!sideBorder.width && !sideBorder.art)) {
      return "";
    }
    const spacePt = Math.max(0, Math.min(31, Math.round((dist?.[sideTag] ?? 24) * 0.75)));

    if (sideBorder.art && sideBorder.art !== "none") {
      let artVal: string;
      let sz: string;
      let color: string;
      if (sideBorder.art === "double-red") {
        artVal = "double";
        sz = "24";
        color = "EF4444";
      } else if (sideBorder.art === "stars") {
        artVal = "stars";
        sz = "24";
        color = "EAB308";
      } else {
        artVal = "dashed";
        sz = "16";
        color = parseColorToHex(sideBorder.color) || "000000";
      }
      return `<w:${sideTag} w:val="${artVal}" w:sz="${sz}" w:space="${spacePt}" w:color="${color}"/>`;
    }

    let val = "single";
    const s = sideBorder.style.trim();
    if (s === "solid") val = "single";
    else if (s === "double") val = "double";
    else if (s === "dashed") val = "dashed";
    else if (s === "dotted") val = "dotted";
    else if (s === "dashDot" || s === "dash-dot") val = "dashDot";
    else if (s === "dashDotDot" || s === "dash-dot-dot") val = "dashDotDot";
    else if (s === "triple") val = "triple";
    else if (s === "thickThin" || s === "thick-thin") val = "thickThin";
    else if (s === "thinThick" || s === "thin-thick") val = "thinThick";
    else if (s === "wave") val = "wave";
    else if (s === "doubleWave" || s === "double-wave") val = "doubleWave";
    else if (s === "groove") val = "threeDBackground";
    else if (s === "ridge") val = "threeDEngrave";
    else if (s === "inset") val = "inset";
    else if (s === "outset") val = "outset";

    const rawPtWidth = sideBorder.width || 1.5;
    const ptWidth =
      pb.lineStyle === "thick-solid" || pb.style === "thick-solid"
        ? Math.max(4, rawPtWidth * 1.5)
        : rawPtWidth;
    const szVal = Math.round(ptWidth * 8);
    const sz = String(Math.max(2, Math.min(96, szVal)));
    const colorHex = parseColorToHex(sideBorder.color) || "000000";
    const isShadow = type === "shadow" ? ' w:shadow="true"' : "";

    return `<w:${sideTag} w:val="${val}" w:sz="${sz}" w:space="${spacePt}" w:color="${colorHex}"${isShadow}/>`;
  };

  xml += renderSideXml("top", pb.top);
  xml += renderSideXml("left", pb.left);
  xml += renderSideXml("bottom", pb.bottom);
  xml += renderSideXml("right", pb.right);

  xml += "</w:pgBorders>";
  return xml;
}

// ── Page-break / Section-break OOXML Helpers ────────────────────────────────

function isHtmlPageBlank(html: string): boolean {
  const trimmed = (html || "").trim();
  if (!trimmed) return true;
  if (/<(?:img|svg|canvas|table|iframe|hr|input|textarea|object)\b/i.test(trimmed)) return false;
  if (/data-(?:object-type|shape-type|smartart-id|chart-id|picture-id|icon-id)=/i.test(trimmed)) return false;
  if (/class\s*=\s*["'][^"']*\b(?:chart-container|smartart-container)\b/i.test(trimmed)) return false;
  const plain = trimmed
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .trim();
  return plain.length === 0;
}

interface TopLevelBlockSpan {
  tag: "p" | "tbl";
  start: number;
  end: number;
  selfClosing?: boolean;
}

/** Finds top-level <w:p> and <w:tbl> blocks without descending into nested cells or textboxes. */
function findTopLevelBlocks(xml: string): TopLevelBlockSpan[] {
  const blocks: TopLevelBlockSpan[] = [];
  const tokenRe = /<(\/?)(w:p|w:tbl)(?=\s|>|\/)[^>]*?(\/?)>/g;
  let tblDepth = 0;
  let pDepth = 0;
  let activeTag: "p" | "tbl" | null = null;
  let activeStart = -1;
  let m: RegExpExecArray | null;

  while ((m = tokenRe.exec(xml)) !== null) {
    const isClose = m[1] === "/";
    const tag = m[2] === "w:p" ? "p" : "tbl";
    const isSelfClosing = m[3] === "/";

    if (isSelfClosing) {
      if (!isClose && tblDepth === 0 && pDepth === 0) {
        blocks.push({ tag, start: m.index, end: m.index + m[0].length, selfClosing: true });
      }
      continue;
    }

    if (!isClose) {
      if (tblDepth === 0 && pDepth === 0) {
        activeTag = tag;
        activeStart = m.index;
      }
      if (tag === "tbl") tblDepth++;
      else pDepth++;
    } else {
      if (tag === "tbl") tblDepth = Math.max(0, tblDepth - 1);
      else pDepth = Math.max(0, pDepth - 1);
      if (tblDepth === 0 && pDepth === 0 && activeTag === tag && activeStart >= 0) {
        blocks.push({ tag, start: activeStart, end: m.index + m[0].length });
        activeTag = null;
        activeStart = -1;
      }
    }
  }
  return blocks;
}

function isStandalonePageBreakBlock(blockXml: string): boolean {
  const withoutPPr = blockXml.replace(/<w:pPr>[\s\S]*?<\/w:pPr>/, "");
  return /^<w:p(?:\s[^>]*)?>\s*(?:<w:bookmarkStart\b[^>]*\/>\s*)*<w:r>(?:\s*<w:rPr>[\s\S]*?<\/w:rPr>)?\s*<w:br\s+w:type="page"\s*\/>\s*<\/w:r>(?:\s*<w:bookmarkEnd\b[^>]*\/>\s*)*<\/w:p>$/.test(
    withoutPPr.trim()
  );
}

function isEmptyDummyParagraphBlock(blockXml: string): boolean {
  const t = blockXml.trim();
  if (t === "<w:p/>") return true;
  if (!t.startsWith("<w:p")) return false;
  if (/<(?:w:t|w:drawing|w:pict|w:fldSimple|w:tbl|w:br|w:bookmarkStart|w:pageBreakBefore|w:sectPr)\b/.test(t)) {
    return false;
  }
  return /^<w:p(?:\s[^>]*)?>(?:\s*<w:pPr>[\s\S]*?<\/w:pPr>)?\s*<\/w:p>$/.test(t);
}

/**
 * Removes redundant page-boundary breaks so every page transition emits exactly one break,
 * while preserving intentional manual breaks and intentional blank/empty paragraphs intact.
 */
function stripRedundantBoundaryXml(
  pageXml: string,
  opts: { isBlankPage: boolean; hasBreakBefore: boolean; hasBreakAfter: boolean }
): string {
  if (opts.isBlankPage) {
    return pageXml.trim() || "<w:p/>";
  }
  let out = pageXml.trim();
  let blocks = findTopLevelBlocks(out);

  // Strip redundant leading standalone page-break paragraphs only when the FlowGroup itself
  // already emits <w:pageBreakBefore/> (avoids double break while preserving intentional leading breaks).
  if (opts.hasBreakBefore) {
    while (blocks.length > 1 && blocks[0].tag === "p" && isStandalonePageBreakBlock(out.slice(blocks[0].start, blocks[0].end))) {
      out = (out.slice(0, blocks[0].start) + out.slice(blocks[0].end)).trim();
      blocks = findTopLevelBlocks(out);
    }
  }

  // Strip redundant trailing standalone page-break paragraphs only when the following FlowGroup
  // or section break already starts on a new page (preserves intentional trailing page breaks).
  if (opts.hasBreakAfter) {
    while (
      blocks.length > 1 &&
      blocks[blocks.length - 1].tag === "p" &&
      isStandalonePageBreakBlock(out.slice(blocks[blocks.length - 1].start, blocks[blocks.length - 1].end))
    ) {
      const last = blocks[blocks.length - 1];
      out = (out.slice(0, last.start) + out.slice(last.end)).trim();
      blocks = findTopLevelBlocks(out);
    }
  }

  return out || "<w:p/>";
}

/** Inserts <w:pageBreakBefore/> in valid CT_PPr schema order inside the first <w:p> of a page. */
function injectPageBreakBefore(pageXml: string): string {
  const m = /<w:p(?:\s[^>]*)?(?:\/>|>)/.exec(pageXml);
  if (!m) {
    return `<w:p><w:pPr><w:pageBreakBefore/></w:pPr></w:p>\n${pageXml}`;
  }
  const idx = m.index;
  const openTag = m[0];
  if (openTag.endsWith("/>")) {
    return (
      pageXml.slice(0, idx) +
      "<w:p><w:pPr><w:pageBreakBefore/></w:pPr></w:p>" +
      pageXml.slice(idx + openTag.length)
    );
  }

  const afterOpen = idx + openTag.length;
  const rest = pageXml.slice(afterOpen);
  if (rest.startsWith("<w:pPr>")) {
    const pPrEndRel = rest.indexOf("</w:pPr>");
    if (pPrEndRel >= 0) {
      const pPrInner = rest.slice("<w:pPr>".length, pPrEndRel);
      if (/<w:pageBreakBefore\b/.test(pPrInner)) {
        return pageXml;
      }
      const anchorRe = /^(?:\s*(?:<w:pStyle\b[^>]*\/>|<w:keepNext\b[^>]*\/>|<w:keepLines\b[^>]*\/>))*/;
      const anchorMatch = anchorRe.exec(pPrInner);
      const insertAt = anchorMatch ? anchorMatch[0].length : 0;
      const updatedPPrInner =
        pPrInner.slice(0, insertAt) + "<w:pageBreakBefore/>" + pPrInner.slice(insertAt);
      return (
        pageXml.slice(0, afterOpen) +
        `<w:pPr>${updatedPPrInner}</w:pPr>` +
        rest.slice(pPrEndRel + "</w:pPr>".length)
      );
    }
  }

  return (
    pageXml.slice(0, afterOpen) +
    "<w:pPr><w:pageBreakBefore/></w:pPr>" +
    rest
  );
}

/**
 * Attaches a non-final section's <w:sectPr> inside the last real top-level paragraph's <w:pPr>,
 * avoiding an extra trailing empty paragraph. Only falls back to a 1pt carrier paragraph if ending in a table.
 */
function attachSectPrToSectionEnd(sectionBodyXml: string, sectPrXml: string): string {
  const trimmed = sectionBodyXml.trimEnd();
  const blocks = findTopLevelBlocks(trimmed);
  const lastBlock = blocks[blocks.length - 1];

  if (lastBlock && lastBlock.tag === "p" && lastBlock.end === trimmed.length) {
    if (lastBlock.selfClosing) {
      return (
        trimmed.slice(0, lastBlock.start) +
        `<w:p><w:pPr>${sectPrXml}</w:pPr></w:p>`
      );
    }
    const pSlice = trimmed.slice(lastBlock.start, lastBlock.end);
    const openMatch = /^<w:p(?:\s[^>]*)?>/.exec(pSlice);
    if (openMatch) {
      const openEnd = openMatch[0].length;
      const afterOpen = pSlice.slice(openEnd);
      if (afterOpen.startsWith("<w:pPr>")) {
        const pPrEnd = afterOpen.indexOf("</w:pPr>");
        if (pPrEnd >= 0) {
          const updatedP =
            pSlice.slice(0, openEnd + pPrEnd) +
            sectPrXml +
            pSlice.slice(openEnd + pPrEnd);
          return trimmed.slice(0, lastBlock.start) + updatedP;
        }
      }
      const updatedP =
        pSlice.slice(0, openEnd) + `<w:pPr>${sectPrXml}</w:pPr>` + afterOpen;
      return trimmed.slice(0, lastBlock.start) + updatedP;
    }
  }

  // Section ends in a table (or has no top-level paragraph): append ultra-compact 1pt carrier paragraph
  return `${trimmed}\n<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/><w:rPr><w:sz w:val="2"/></w:rPr>${sectPrXml}</w:pPr></w:p>`;
}

function isExplicitPageBreakNode(el: Element | null): boolean {
  if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
  const h = el as HTMLElement;
  if (h.classList.contains("page-break") || h.hasAttribute("data-page-break")) return true;
  const st = (h.getAttribute("style") || "").toLowerCase();
  return (
    /page-break-before\s*:\s*always/.test(st) ||
    /break-before\s*:\s*page/.test(st) ||
    /page-break-after\s*:\s*always/.test(st) ||
    /break-after\s*:\s*page/.test(st)
  );
}

function hasExplicitBreakAtStart(html: string): boolean {
  if (!html || !/(page-break|data-page-break|break-before|break-after)/i.test(html)) return false;
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
  const root = doc.body.firstElementChild;
  return isExplicitPageBreakNode(root?.firstElementChild ?? null);
}

function hasExplicitBreakAtEnd(html: string): boolean {
  if (!html || !/(page-break|data-page-break|break-before|break-after)/i.test(html)) return false;
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
  const root = doc.body.firstElementChild;
  return isExplicitPageBreakNode(root?.lastElementChild ?? null);
}

function isTrailingBoundaryCaretPlaceholder(el: Element | null): boolean {
  if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
  if (el.getAttribute("data-editor-caret") !== "true") return false;
  const tag = el.tagName.toLowerCase();
  if (tag !== "p" && tag !== "div") return false;
  const rawText = (el.textContent || "").replace(/[\u200B-\u200D\uFEFF]/g, "");
  if (rawText.trim() !== "" || rawText.includes("\u00A0")) return false;
  if (
    el.querySelector(
      "img, svg, canvas, table, hr, input, textarea, a, ins, del, [data-field], [data-bookmark], [data-bookmark-id], .page-break, .column-break, [data-page-break], [data-column-break]"
    )
  ) {
    return false;
  }
  return el.querySelectorAll("br").length <= 1;
}

/**
 * Merges consecutive automatically paginated editor page HTML fragments into one continuous flow,
 * rejoining split paragraphs, lists, and continuation tables cleanly so Word paginates naturally.
 */
function mergeContinuousPagesHtml(pagesHtml: string[]): string {
  if (pagesHtml.length === 0) return "";
  if (pagesHtml.length === 1) return pagesHtml[0];

  const parser = new DOMParser();
  const baseDoc = parser.parseFromString(`<div>${pagesHtml[0]}</div>`, "text/html");
  const baseRoot = (baseDoc.body.firstElementChild || baseDoc.body) as HTMLElement;

  const restoreEdgeSpacing = (targetEl: HTMLElement, contEl: HTMLElement) => {
    const contMb = contEl.style.marginBottom || contEl.getAttribute("data-docx-margin-bottom");
    if (contMb && !targetEl.style.marginBottom) {
      targetEl.setAttribute("data-docx-margin-bottom", contMb);
    }
  };

  for (let i = 1; i < pagesHtml.length; i++) {
    const nextDoc = parser.parseFromString(`<div>${pagesHtml[i]}</div>`, "text/html");
    const nextRoot = (nextDoc.body.firstElementChild || nextDoc.body) as HTMLElement;

    // Strip only explicitly tagged editor caret placeholders at the bottom edge of an auto-paginated page
    if (baseRoot.children.length > 1 && isTrailingBoundaryCaretPlaceholder(baseRoot.lastElementChild)) {
      baseRoot.lastElementChild?.remove();
    }

    const lastBaseEl = baseRoot.lastElementChild as HTMLElement | null;
    const firstNextEl = nextRoot.firstElementChild as HTMLElement | null;
    const lastTag = lastBaseEl?.tagName.toLowerCase() || "";
    const firstTag = firstNextEl?.tagName.toLowerCase() || "";

    if (
      lastBaseEl &&
      firstNextEl &&
      lastTag === "table" &&
      firstTag === "table" &&
      firstNextEl.getAttribute("data-continued-table") === "true"
    ) {
      let targetTbody = lastBaseEl.querySelector(":scope > tbody");
      if (!targetTbody) {
        targetTbody = baseDoc.createElement("tbody");
        lastBaseEl.appendChild(targetTbody);
      }
      const contBodyRows = Array.from(
        firstNextEl.querySelectorAll<HTMLTableRowElement>(":scope > tbody > tr, :scope > tr")
      ).filter((tr) => tr.parentElement?.tagName.toLowerCase() !== "thead");
      contBodyRows.forEach((tr) => {
        targetTbody!.appendChild(baseDoc.importNode(tr, true));
      });
      restoreEdgeSpacing(lastBaseEl, firstNextEl);
      firstNextEl.remove();
    } else if (
      lastBaseEl &&
      firstNextEl &&
      (lastTag === "p" || lastTag === "blockquote") &&
      firstTag === lastTag &&
      firstNextEl.getAttribute("data-continued-paragraph") === "true"
    ) {
      const prevText = lastBaseEl.textContent || "";
      const nextText = firstNextEl.textContent || "";
      if (prevText.length > 0 && nextText.length > 0 && !/\s$/.test(prevText) && !/^\s/.test(nextText)) {
        lastBaseEl.appendChild(baseDoc.createTextNode(" "));
      }
      Array.from(firstNextEl.childNodes).forEach((child) => {
        lastBaseEl.appendChild(baseDoc.importNode(child, true));
      });
      restoreEdgeSpacing(lastBaseEl, firstNextEl);
      firstNextEl.remove();
    } else if (
      lastBaseEl &&
      firstNextEl &&
      (lastTag === "ul" || lastTag === "ol") &&
      firstTag === lastTag &&
      (firstNextEl.getAttribute("data-continued-list") === "true" ||
        (lastTag === "ol" &&
          (() => {
            const prevStart = parseInt(lastBaseEl.getAttribute("start") || "1", 10);
            const prevCount = lastBaseEl.querySelectorAll(":scope > li").length;
            const nextStart = parseInt(firstNextEl.getAttribute("start") || "", 10);
            return Number.isFinite(nextStart) && nextStart === prevStart + prevCount;
          })()))
    ) {
      Array.from(firstNextEl.children).forEach((li) => {
        if (li.tagName.toLowerCase() === "li") {
          lastBaseEl.appendChild(baseDoc.importNode(li, true));
        }
      });
      restoreEdgeSpacing(lastBaseEl, firstNextEl);
      firstNextEl.remove();
    } else if (firstNextEl) {
      // Undo CSS :first-child margin-top trimming at auto-page edges when flowing mid-page in Word
      if (
        firstNextEl.getAttribute("data-docx-margin-top") === "0px" &&
        !firstNextEl.style.marginTop &&
        ["h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "ul", "ol", "table", "figure"].includes(firstTag)
      ) {
        firstNextEl.removeAttribute("data-docx-margin-top");
      }
    }

    Array.from(nextRoot.childNodes).forEach((n) => {
      baseRoot.appendChild(baseDoc.importNode(n, true));
    });
  }

  return baseRoot.innerHTML;
}

// ── Main Export Function ──────────────────────────────────────────────────────
export async function generateWordDocx(
  model: DocumentModel,
  options: {
    tableAutoFitMode?: "fixed" | "contents" | "window";
    exportMarkupMode?: "markup" | "final" | "original";
  } = {},
): Promise<Blob> {
  if (typeof window === "undefined") {
    return new Blob([], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
  }

  const zip = new JSZip();
  const cleanMode = options.exportMarkupMode ?? "markup";
  const preprocessHtml = (html: string): string => {
    if (cleanMode === "final") {
      return cleanHtmlChanges(html, true);
    }
    if (cleanMode === "original") {
      return cleanHtmlChanges(html, false);
    }
    return html;
  };

  const ctxMediaFiles: { filename: string; data: string; base64: boolean }[] = [];
  const imageCounterRef = { value: 1 };
  const bookmarkCounterRef = { value: 0 };
  const usedBookmarkNames = new Set<string>();
  const targetMap = new Map<string, string>();

  let relIdCounter = 10;
  const getNextRelId = () => `rId${relIdCounter++}`;

  const registerTarget = (raw: string | null | undefined) => {
    if (!raw) return;
    const trimmed = raw.trim();
    if (!trimmed || targetMap.has(trimmed)) return;
    const s = sanitizeBookmarkName(trimmed);
    targetMap.set(trimmed, s);
    targetMap.set(trimmed.toLowerCase(), s);
  };

  model.pages.forEach((page) => {
    const rawHtml = model.pageHtml[page.id];
    if (!rawHtml) return;
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(`<div>${rawHtml}</div>`, "text/html");
      doc.querySelectorAll("[id], [data-bookmark], [data-bookmark-id], [name]").forEach((el) => {
        const bm = el.getAttribute("data-bookmark");
        if (bm && bm.trim()) {
          const s = sanitizeBookmarkName(bm.trim());
          registerTarget(bm);
          const id = el.getAttribute("id");
          if (id) {
            targetMap.set(id.trim(), s);
            targetMap.set(id.trim().toLowerCase(), s);
          }
          const bmId = el.getAttribute("data-bookmark-id");
          if (bmId) {
            targetMap.set(bmId.trim(), s);
            targetMap.set(bmId.trim().toLowerCase(), s);
          }
        } else {
          registerTarget(el.getAttribute("id"));
          registerTarget(el.getAttribute("data-bookmark-id"));
          registerTarget(el.getAttribute("name"));
        }
      });
    } catch {
      // Ignore pre-scan errors
    }
  });

  const diagnostics: ExportDiagnostics = {
    editorPageCount: model.pages.length,
    manualBreakCount: 0,
    automaticBreakCount: 0,
    blankPageCount: 0,
    flowGroupCount: 0,
    exportChunkCount: 0,
    sections: [],
    lineHeights: [],
    paragraphSpacings: {
      count: 0,
      maxBeforeTwips: 0,
      maxAfterTwips: 0,
      samples: [],
    },
    tableRows: {
      totalRows: 0,
      cantSplitRows: 0,
      splittableRows: 0,
      rowHeightsPx: [],
    },
  };

  const ctx: ExportContext = {
    mediaFiles: ctxMediaFiles,
    getNextRelId,
    imgCounter: imageCounterRef,
    bookmarkCounter: bookmarkCounterRef,
    usedBookmarkNames,
    targetMap,
    diagnostics,
  };

  const docRels: RelationshipItem[] = [
    { id: "rIdStyles", type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles", target: "styles.xml" },
    { id: "rIdSettings", type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings", target: "settings.xml" },
  ];

  const docBgHex = parseColorToHex(model.pageColor || model.sections[0]?.pageColor);

  const makeSolidBgDataUrl = (hex: string): string => {
    try {
      if (typeof document === "undefined") return "";
      const c = document.createElement("canvas");
      c.width = 2;
      c.height = 2;
      const g = c.getContext("2d");
      if (!g) return "";
      g.fillStyle = `#${hex}`;
      g.fillRect(0, 0, 2, 2);
      return c.toDataURL("image/png");
    } catch {
      return "";
    }
  };

  let wmShapeCounter = 1;
  const compactCarrierPPr =
    '<w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/><w:rPr><w:sz w:val="2"/><w:szCs w:val="2"/></w:rPr></w:pPr>';
  const buildHeaderExtrasXml = (sec: SectionModel, secIdx: number, headerRels: RelationshipItem[]): string => {
    let extra = "";
    const secLayout = resolveSectionLayout(sec, 1);
    const isL = secLayout.orientation === "landscape";
    const paperW = secLayout.pageWidthPx;
    const paperH = secLayout.pageHeightPx;

    // 1) Per-section Page Color if it differs from document-wide <w:background>
    const secBgHex = parseColorToHex(sec.pageColor);
    if (secBgHex && secBgHex !== (docBgHex || "FFFFFF") && (model.sections.length > 1 || !docBgHex)) {
      const bgPng = makeSolidBgDataUrl(secBgHex);
      if (bgPng) {
        const bgRel = handleImage(bgPng, headerRels, ctx);
        if (bgRel) {
          const cx = pxToEmu(paperW);
          const cy = pxToEmu(paperH);
          const idNum = ctx.imgCounter.value + 3000;
          extra += `<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="0" behindDoc="1" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionV><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/><wp:docPr id="${idNum}" name="PageColor_${idNum}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${idNum}" name="PageColor_${idNum}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${bgRel.rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>`;
        }
      }
    }

    // 2) Watermark (text OR image, behind content on every page of section)
    const modelFallbackWm: SectionModel["watermark"] | undefined =
      secIdx === 0 && model.watermarkConfig && model.watermarkConfig.type !== "none"
        ? {
            text: model.watermarkConfig.type === "text" ? model.watermarkConfig.text : undefined,
            image: model.watermarkConfig.type === "image" ? model.watermarkConfig.imageSrc : undefined,
            opacity: model.watermarkConfig.opacity,
            color: model.watermarkConfig.color,
            font: model.watermarkConfig.fontFamily,
            rotation: model.watermarkConfig.rotation,
            scale: model.watermarkConfig.scale,
          }
        : undefined;
    const wm: SectionModel["watermark"] | undefined =
      sec.watermark ??
      (sec.linkToPrevious ? getSourceHeaderSection(model, sec)?.watermark : undefined) ??
      modelFallbackWm;
    if (wm?.text) {
      const wmColorHex = parseColorToHex(wm.color) || "64748B";
      const wmOpacity = Math.max(0.05, Math.min(1, wm.opacity ?? 0.18)).toFixed(2);
      const wmFont = cleanFontFamily(wm.font) || "Calibri";
      const fontPt = wm.fontSize && wm.fontSize !== "auto" ? Number(wm.fontSize) : isL ? 72 : 54;
      const rotDeg =
        wm.rotation === "horizontal"
          ? 0
          : typeof wm.rotation === "number"
            ? wm.rotation
            : -45;
      const boxW = Math.min(Math.round(paperW * 0.72), Math.max(240, Math.round(wm.text.length * fontPt * 0.68)));
      const boxH = Math.round(fontPt * 1.4);
      const wmId = wmShapeCounter++;
      extra += `<w:r><w:rPr><w:noProof/></w:rPr><w:pict><v:shapetype id="_x0000_t136" coordsize="21600,21600" o:spt="136" adj="10800" path="m@7,l@8,m@5,21600l@6,21600e"><v:formulas><v:f eqn="sum #0 0 10800"/><v:f eqn="prod #0 2 1"/><v:f eqn="sum 21600 0 @1"/><v:f eqn="sum 0 0 @2"/><v:f eqn="sum 21600 0 @3"/><v:f eqn="if @0 @3 0"/><v:f eqn="if @0 21600 @1"/><v:f eqn="if @0 0 @2"/><v:f eqn="if @0 @4 21600"/><v:f eqn="mid @5 @6"/><v:f eqn="mid @8 @5"/><v:f eqn="mid @7 @8"/><v:f eqn="mid @6 @7"/><v:f eqn="sum @6 0 @5"/></v:formulas><v:path textpathok="t" o:connecttype="custom" o:connectlocs="@9,0;@10,10800;@11,21600;@12,10800" o:connectangles="270,180,90,0"/><v:textpath on="t" fitshape="t"/><v:handles><v:h position="#0,bottomRight" xrange="6629,14971"/></v:handles><o:lock v:ext="edit" text="t" shapetype="t"/></v:shapetype><v:shape id="PowerPlusWaterMarkObject_${wmId}" o:spid="_x0000_s${2048 + wmId}" type="#_x0000_t136" style="position:absolute;margin-left:0;margin-top:0;width:${boxW}pt;height:${boxH}pt;rotation:${rotDeg};z-index:-251657216;mso-position-horizontal:center;mso-position-horizontal-relative:margin;mso-position-vertical:center;mso-position-vertical-relative:margin" o:allowincell="f" fillcolor="#${wmColorHex}" stroked="f"><v:fill opacity="${wmOpacity}"/><v:textpath style="font-family:&quot;${esc(wmFont)}&quot;;font-size:${fontPt}pt" string="${esc(wm.text)}"/></v:shape></w:pict></w:r>`;
    } else if (wm?.image) {
      const wmRel = handleImage(wm.image, headerRels, ctx);
      if (wmRel) {
        let wPx = 420;
        let hPx = 300;
        const dimMatch = typeof wm.scale === "string" ? wm.scale.match(/^(\d+)x(\d+)$/) : null;
        if (dimMatch) {
          wPx = parseInt(dimMatch[1], 10) || 420;
          hPx = parseInt(dimMatch[2], 10) || 300;
        }
        const cx = pxToEmu(wPx);
        const cy = pxToEmu(hPx);
        const idNum = ctx.imgCounter.value + 4000;
        const blipAttr = wmRel.isExternal ? `r:link="${wmRel.rId}"` : `r:embed="${wmRel.rId}"`;
        extra += `<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="1" behindDoc="1" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:align>center</wp:align></wp:positionH><wp:positionV relativeFrom="page"><wp:align>center</wp:align></wp:positionV><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/><wp:docPr id="${idNum}" name="Watermark_${idNum}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${idNum}" name="Watermark_${idNum}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip ${blipAttr}/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>`;
      }
    }
    return extra;
  };

  const sectionHFRels = model.sections.map((sec, secIdx) => {
    const srcHeader = getSourceHeaderSection(model, sec);
    const srcFooter = getSourceFooterSection(model, sec);
    const cw = sectionContentWidthPx(sec);

    const getAutoPageNumberSpec = (html: string, targetSlot: "header" | "footer"): { align: "left" | "center" | "right"; fieldName: string } | null => {
      if (!sec.showPageNumbers) return null;
      const pos = sec.pageNumberPosition === "header" ? "header" : "footer";
      if (pos !== targetSlot) return null;
      if (/data-field\s*=\s*["']?(page-number|page-x|page-x-of-y|x-of-y)/i.test(html)) {
        return null;
      }
      const rawAlign = sec.pageNumberAlignment || "center";
      const align = rawAlign === "left" || rawAlign === "right" ? rawAlign : "center";
      const cfg = sec.pageNumberConfig;
      const fieldName = cfg?.showPageXofY
        ? "page-x-of-y"
        : cfg?.showPageX
          ? "page-x"
          : sec.pageNumberStyle === "Page X of Y"
            ? "page-x-of-y"
            : "page-number";
      return { align, fieldName };
    };

    const normalH = preprocessHtml(srcHeader.headerHtml || srcHeader.header || "");
    const normalF = preprocessHtml(srcFooter.footerHtml || srcFooter.footer || "");
    const firstH = sec.differentFirstPage ? preprocessHtml(srcHeader.firstHeaderHtml || srcHeader.firstHeader || "") : "";
    const firstF = sec.differentFirstPage ? preprocessHtml(srcFooter.firstFooterHtml || srcFooter.firstFooter || "") : "";
    const evenH = sec.differentOddEven ? preprocessHtml(srcHeader.evenHeaderHtml || srcHeader.evenHeader || "") : "";
    const evenF = sec.differentOddEven ? preprocessHtml(srcFooter.evenFooterHtml || srcFooter.evenFooter || "") : "";

    const result: Record<string, string> = {};

    const writeHFPart = (
      html: string,
      name: string,
      type: string,
      includeHeaderExtras = false,
      allowAutoPageNum = true
    ) => {
      const partRels: RelationshipItem[] = [];
      const extrasXml = includeHeaderExtras && type === "header" ? buildHeaderExtrasXml(sec, secIdx, partRels) : "";
      const pnSpec = allowAutoPageNum ? getAutoPageNumberSpec(html, type as "header" | "footer") : null;
      if (html.trim() || pnSpec || extrasXml.trim()) {
        const rId = getNextRelId();
        const filename = `${name}_${sec.id}.xml`;
        docRels.push({
          id: rId,
          type: `http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}`,
          target: filename,
        });

        let contentXml = "";
        if (!html.trim() && pnSpec) {
          const pnHtml = `<p style="text-align:${pnSpec.align};font-size:10pt;color:#4B5563;"><span data-field="${pnSpec.fieldName}"></span></p>`;
          contentXml = parseHtmlToOOXML(pnHtml, { cw, partRels, isHeaderFooter: true }, ctx);
        } else {
          contentXml = html.trim()
            ? parseHtmlToOOXML(html, { cw, partRels, isHeaderFooter: true }, ctx)
            : "";
          if (pnSpec && contentXml.trim()) {
            const pnRunsRaw = parseHtmlToOOXML(
              `<p style="font-size:10pt;color:#4B5563;"><span data-field="${pnSpec.fieldName}"></span></p>`,
              { cw, partRels, isHeaderFooter: true },
              ctx
            );
            const pnInner = pnRunsRaw
              .replace(/^<w:p(?:\s[^>]*)?>\s*(?:<w:pPr>[\s\S]*?<\/w:pPr>)?/, "")
              .replace(/<\/w:p>\s*$/, "");
            const cwTwips = Math.max(1440, pxToTwips(cw));
            const firstPClose = contentXml.indexOf("</w:p>");
            // Keep header/footer text + auto page number on ONE single horizontal row (matching Workspace flex bar)
            // so 2-line stacked header/footer paragraphs do not compress body height in Word.
            if (firstPClose >= 0 && pnInner.trim()) {
              const firstPChunk = contentXml.slice(0, firstPClose);
              const tabVal = pnSpec.align === "center" ? "center" : "right";
              const tabPosTwips = pnSpec.align === "center" ? Math.round(cwTwips / 2) : cwTwips;
              const tabDef = `<w:tabs><w:tab w:val="${tabVal}" w:pos="${tabPosTwips}"/></w:tabs>`;
              let updatedFirstP = firstPChunk;
              if (updatedFirstP.includes("<w:pPr>")) {
                updatedFirstP = updatedFirstP.includes("<w:spacing")
                  ? updatedFirstP.replace("<w:spacing", `${tabDef}<w:spacing`)
                  : updatedFirstP.replace("</w:pPr>", `${tabDef}</w:pPr>`);
              } else {
                updatedFirstP = updatedFirstP.replace(/<w:p(\s[^>]*)?>/, `$&<w:pPr>${tabDef}</w:pPr>`);
              }
              if (pnSpec.align === "left") {
                const pPrEndIdx = updatedFirstP.indexOf("</w:pPr>");
                const insertPos =
                  pPrEndIdx >= 0
                    ? pPrEndIdx + "</w:pPr>".length
                    : (updatedFirstP.match(/<w:p(?:\s[^>]*)?>/)?.[0].length ?? 0) +
                      updatedFirstP.indexOf("<w:p");
                contentXml =
                  updatedFirstP.slice(0, insertPos) +
                  `${pnInner}<w:r><w:tab/></w:r>` +
                  updatedFirstP.slice(insertPos) +
                  contentXml.slice(firstPClose);
              } else {
                contentXml =
                  updatedFirstP +
                  `<w:r><w:tab/></w:r>${pnInner}` +
                  contentXml.slice(firstPClose);
              }
            } else if (pnInner.trim()) {
              contentXml += `<w:p><w:pPr><w:jc w:val="${pnSpec.align}"/></w:pPr>${pnInner}</w:p>`;
            }
          }
        }
        if (extrasXml.trim()) {
          // Inject watermark/pageColor runs into the first real paragraph so headers take 0pt extra vertical space,
          // falling back to a 1pt zero-spacing carrier paragraph when header text itself is empty.
          const firstPClose = contentXml.indexOf("</w:p>");
          if (firstPClose >= 0) {
            contentXml = contentXml.slice(0, firstPClose) + extrasXml + contentXml.slice(firstPClose);
          } else {
            contentXml = `<w:p>${compactCarrierPPr}${extrasXml}</w:p>${contentXml}`;
          }
        }
        contentXml = contentXml || "<w:p/>";

        const wrapperTag = type === "header" ? "w:hdr" : "w:ftr";
        const partXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<${wrapperTag} xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
               xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
               xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
               xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
               xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"
               xmlns:v="urn:schemas-microsoft-com:vml"
               xmlns:o="urn:schemas-microsoft-com:office:office">
  ${contentXml}
</${wrapperTag}>`;

        zip.file(`word/${filename}`, partXml);

        if (partRels.length > 0) {
          let relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`;
          partRels.forEach((r) => {
            const tm = r.targetMode ? ` TargetMode="${r.targetMode}"` : "";
            relsXml += `\n  <Relationship Id="${r.id}" Type="${r.type}" Target="${esc(r.target)}"${tm}/>`;
          });
          relsXml += "\n</Relationships>";
          zip.file(`word/_rels/${filename}.rels`, relsXml);
        }

        return rId;
      }
      return "";
    };

    const nHId = writeHFPart(normalH, "header", "header", true, true);
    if (nHId) result.normalHeader = nHId;

    const nFId = writeHFPart(normalF, "footer", "footer", false, true);
    if (nFId) result.normalFooter = nFId;

    if (sec.differentFirstPage) {
      const fHId = writeHFPart(firstH, "first_header", "header", true, sec.showPageNumberOnFirstPage !== false);
      if (fHId) result.firstHeader = fHId;

      const fFId = writeHFPart(firstF, "first_footer", "footer", false, sec.showPageNumberOnFirstPage !== false);
      if (fFId) result.firstFooter = fFId;
    }

    if (sec.differentOddEven) {
      const eHId = writeHFPart(evenH, "even_header", "header", true, true);
      if (eHId) result.evenHeader = eHId;

      const eFId = writeHFPart(evenF, "even_footer", "footer", false, true);
      if (eFId) result.evenFooter = eFId;
    }

    return { sectionId: sec.id, rels: result };
  });

  let bodyXml = "";
  const buildColsXml = (sec: SectionModel, cwPx: number): string => {
    const colCfg = sec.columnsConfig ?? sec.columns;
    const colCount = colCfg?.count ?? 1;
    const colSpaceTwips = Math.max(0, Math.round((colCfg?.gap ?? 48) * 15));
    if (colCfg?.type === "left" || colCfg?.type === "right") {
      const usableTwips = Math.max(1440, Math.round(cwPx * 15) - colSpaceTwips);
      const narrowW = Math.round(usableTwips / 3);
      const wideW = Math.max(720, usableTwips - narrowW);
      const w1 = colCfg.type === "left" ? narrowW : wideW;
      const w2 = colCfg.type === "left" ? wideW : narrowW;
      return `<w:cols w:num="2" w:space="${colSpaceTwips}" w:equalWidth="0"><w:col w:w="${w1}" w:space="${colSpaceTwips}"/><w:col w:w="${w2}"/></w:cols>`;
    }
    if (colCount > 1) {
      return `<w:cols w:num="${colCount}" w:space="${colSpaceTwips}"/>`;
    }
    return "";
  };

  // Group contiguous pages by section in exact model.pages order so isolated orientation changes
  // (e.g., Page 3 landscape) stay between surrounding portrait sections and never leak or reorder.
  const sectionById = new Map(model.sections.map((s) => [s.id, s]));
  const fallbackSection = model.sections[0];
  type SectionRun = {
    sec: SectionModel;
    pages: typeof model.pages;
    isFirstRunOfSection: boolean;
  };
  const orderedRuns: SectionRun[] = [];
  const seenSectionIds = new Set<string>();

  model.pages.forEach((page) => {
    const sec = sectionById.get(page.sectionId) ?? fallbackSection;
    if (!sec) return;
    const prevRun = orderedRuns[orderedRuns.length - 1];
    if (prevRun && prevRun.sec.id === sec.id) {
      prevRun.pages.push(page);
    } else {
      const isFirstRunOfSection = !seenSectionIds.has(sec.id);
      seenSectionIds.add(sec.id);
      orderedRuns.push({ sec, pages: [page], isFirstRunOfSection });
    }
  });

  // Expand each contiguous section run into border sub-chunks if per-page PageBorders overrides exist
  type ExportChunk = {
    sec: SectionModel;
    pages: typeof model.pages;
    overridePb?: SectionModel["pageBorders"];
    useOverride: boolean;
    isFirstChunkOfSection: boolean;
  };
  const exportChunks: ExportChunk[] = [];

  orderedRuns.forEach((run) => {
    const { sec, pages, isFirstRunOfSection } = run;
    const hasPerPageBorderOverrides = pages.some((p) => p.pageBorders !== undefined);
    if (!hasPerPageBorderOverrides) {
      exportChunks.push({
        sec,
        pages,
        useOverride: false,
        isFirstChunkOfSection: isFirstRunOfSection,
      });
      return;
    }

    type PageGroup = { borderKey: string; overridePb?: SectionModel["pageBorders"]; pages: typeof pages };
    const groups: PageGroup[] = [];
    pages.forEach((page, pi) => {
      const effectivePb =
        page.pageBorders !== undefined
          ? page.pageBorders
          : (() => {
              const sb = sec.pageBordersConfig ?? sec.pageBorders;
              if (!sb) return undefined;
              if (sb.applyTo === "firstPage") return pi === 0 ? sb : { setting: "none" as const };
              if (sb.applyTo === "exceptFirstPage") return pi > 0 ? sb : { setting: "none" as const };
              return sb;
            })();
      const key = JSON.stringify(effectivePb || null);
      const last = groups[groups.length - 1];
      if (last && last.borderKey === key) {
        last.pages.push(page);
      } else {
        groups.push({ borderKey: key, overridePb: effectivePb, pages: [page] });
      }
    });

    groups.forEach((grp, gi) => {
      exportChunks.push({
        sec,
        pages: grp.pages,
        overridePb: grp.overridePb,
        useOverride: true,
        isFirstChunkOfSection: isFirstRunOfSection && gi === 0,
      });
    });
  });

  exportChunks.forEach((chunk, chunkIdx) => {
    const { sec, pages, overridePb, useOverride, isFirstChunkOfSection } = chunk;
    const secLayout = resolveSectionLayout(sec, 1);
    const paperW = secLayout.pageWidthPx;
    const paperH = secLayout.pageHeightPx;
    const mg = secLayout.marginsPx;
    const hDist = secLayout.headerTopDistancePx;
    const fDist = secLayout.footerBottomDistancePx;
    const cw = secLayout.contentWidthPx;
    const ch = secLayout.contentHeightPx;

    diagnostics.exportChunkCount = exportChunks.length;
    if (isFirstChunkOfSection) {
      diagnostics.sections.push({
        sectionIndex: diagnostics.sections.length,
        sectionId: sec.id,
        orientation: sec.orientation || "portrait",
        pageWidthPx: paperW,
        pageHeightPx: paperH,
        pageWidthTwips: Math.round(paperW * 15),
        pageHeightTwips: Math.round(paperH * 15),
        marginsPx: { ...mg },
        marginsTwips: {
          top: Math.round(mg.top * 15),
          bottom: Math.round(mg.bottom * 15),
          left: Math.round(mg.left * 15),
          right: Math.round(mg.right * 15),
        },
        contentWidthPx: cw,
        contentHeightPx: ch,
        contentWidthTwips: Math.round(cw * 15),
        contentHeightTwips: Math.round(ch * 15),
        fontFamily: EDITOR_TYPOGRAPHY.fontFamilyName,
        fontSizePx: EDITOR_TYPOGRAPHY.bodyFontSizePx,
      });
    }

    const cfg = sec.pageNumberConfig;
    const rawFmt = cfg?.format ?? (sec.pageNumberFormat ? (sec.pageNumberFormat === "1" ? "arabic" : sec.pageNumberFormat === "i" ? "roman-lower" : sec.pageNumberFormat === "I" ? "roman-upper" : sec.pageNumberFormat === "a" ? "alpha-lower" : "alpha-upper") : "arabic");
    const fmt = rawFmt ?? "arabic";
    const fmtMap: Record<string, string> = {
      arabic: "decimal",
      "roman-lower": "lowerRoman",
      "roman-upper": "upperRoman",
      "alpha-lower": "lowerLetter",
      "alpha-upper": "upperLetter",
    };
    const start = cfg?.startAt ?? sec.pageNumberStartAt ?? sec.pageNumberStart;
    const hasStart = start !== undefined && start !== null;
    const pgNumTypeXml = `<w:pgNumType w:fmt="${fmtMap[fmt] ?? "decimal"}"${hasStart ? ` w:start="${start}"` : ""}/>`;

    const hfRel = sectionHFRels.find((r) => r.sectionId === sec.id)?.rels || {};
    let hfRefs = "";
    if (hfRel.normalHeader) hfRefs += `<w:headerReference w:type="default" r:id="${hfRel.normalHeader}"/>`;
    if (hfRel.normalFooter) hfRefs += `<w:footerReference w:type="default" r:id="${hfRel.normalFooter}"/>`;
    if (sec.differentFirstPage) {
      if (hfRel.firstHeader) hfRefs += `<w:headerReference w:type="first" r:id="${hfRel.firstHeader}"/>`;
      if (hfRel.firstFooter) hfRefs += `<w:footerReference w:type="first" r:id="${hfRel.firstFooter}"/>`;
    }
    if (sec.differentOddEven) {
      if (hfRel.evenHeader) hfRefs += `<w:headerReference w:type="even" r:id="${hfRel.evenHeader}"/>`;
      if (hfRel.evenFooter) hfRefs += `<w:footerReference w:type="even" r:id="${hfRel.evenFooter}"/>`;
    }

    const paperSizeName = sec.paperSizeConfig?.name ?? sec.paperSize?.name;
    const paperCode = getPaperSizeCode(paperSizeName);
    const pgSzXml = `<w:pgSz w:w="${Math.round(paperW * 15)}" w:h="${Math.round(paperH * 15)}" w:orient="${sec.orientation === "landscape" ? "landscape" : "portrait"}"${paperCode ? ` w:code="${paperCode}"` : ""}/>`;
    const pgMarXml = `<w:pgMar w:top="${Math.round(mg.top * 15)}" w:bottom="${Math.round(mg.bottom * 15)}" w:left="${Math.round(mg.left * 15)}" w:right="${Math.round(mg.right * 15)}" w:header="${Math.round(hDist * 15)}" w:footer="${Math.round(fDist * 15)}" w:gutter="${Math.round((sec.gutter ?? 0) * 15)}"/>`;
    const colsXml = buildColsXml(sec, cw);
    const titlePgXml = sec.differentFirstPage && isFirstChunkOfSection ? "<w:titlePg/>" : "";
    const typeXml = chunkIdx > 0 ? '<w:type w:val="nextPage"/>' : "";

    type FlowGroup = { rawPagesHtml: string[]; hasBreakBefore: boolean; isBlankGroup: boolean };
    const flowGroups: FlowGroup[] = [];

    pages.forEach((page, pi) => {
      const rawHtml = model.pageHtml[page.id] ?? "";
      const isBlank = isHtmlPageBlank(rawHtml);
      if (isBlank) diagnostics.blankPageCount++;
      const ph = preprocessHtml(rawHtml);

      if (pi === 0) {
        if (chunkIdx > 0) diagnostics.manualBreakCount++;
        flowGroups.push({ rawPagesHtml: [ph], hasBreakBefore: false, isBlankGroup: isBlank });
        return;
      }

      const prevGroup = flowGroups[flowGroups.length - 1];
      const prevPh = prevGroup.rawPagesHtml[prevGroup.rawPagesHtml.length - 1] ?? "";
      const isManualOrExplicitBreak =
        Boolean(page.manualBreak) ||
        isBlank ||
        prevGroup.isBlankGroup ||
        hasExplicitBreakAtEnd(prevPh) ||
        hasExplicitBreakAtStart(ph);

      if (isManualOrExplicitBreak) {
        diagnostics.manualBreakCount++;
        flowGroups.push({ rawPagesHtml: [ph], hasBreakBefore: true, isBlankGroup: isBlank });
      } else {
        diagnostics.automaticBreakCount++;
        prevGroup.rawPagesHtml.push(ph);
      }
    });

    diagnostics.flowGroupCount += flowGroups.length;
    const isLastChunk = chunkIdx === exportChunks.length - 1;
    let chunkBodyXml = "";
    flowGroups.forEach((grp, grpIdx) => {
      const mergedHtml =
        grp.rawPagesHtml.length === 1
          ? grp.rawPagesHtml[0]
          : mergeContinuousPagesHtml(grp.rawPagesHtml);
      const parsedXml = parseHtmlToOOXML(
        mergedHtml,
        { cw, maxContentHeightPx: ch, partRels: docRels },
        ctx
      );
      const hasBreakAfter = grpIdx < flowGroups.length - 1 || !isLastChunk;
      const cleanedXml = stripRedundantBoundaryXml(parsedXml, {
        isBlankPage: grp.isBlankGroup,
        hasBreakBefore: grp.hasBreakBefore,
        hasBreakAfter,
      });
      const groupXml = grp.hasBreakBefore ? injectPageBreakBefore(cleanedXml) : cleanedXml;
      chunkBodyXml += `${groupXml}\n`;
    });

    const pgBordersXml = useOverride
      ? buildPgBordersXml(sec, overridePb, true)
      : buildPgBordersXml(sec);
    const sectPrXml = `<w:sectPr>
      ${hfRefs}
      ${typeXml}
      ${pgSzXml}
      ${pgMarXml}
      ${pgBordersXml}
      ${pgNumTypeXml}
      ${colsXml}
      ${titlePgXml}
    </w:sectPr>`;

    const isFinalChunk = chunkIdx === exportChunks.length - 1;
    if (isFinalChunk) {
      bodyXml += `${chunkBodyXml}\n${sectPrXml}`;
    } else {
      bodyXml += `${attachSectPrToSectionEnd(chunkBodyXml, sectPrXml)}\n`;
    }
  });

  const bgXml = docBgHex && docBgHex !== "FFFFFF" ? `\n  <w:background w:color="${docBgHex}"/>` : "";

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
            xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
            xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
            xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
            xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">${bgXml}
  <w:body>
    ${bodyXml}
  </w:body>
</w:document>`;

  zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`);

  let docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`;
  docRels.forEach((rel) => {
    const tm = rel.targetMode ? ` TargetMode="${rel.targetMode}"` : "";
    docRelsXml += `\n  <Relationship Id="${rel.id}" Type="${rel.type}" Target="${esc(rel.target)}"${tm}/>`;
  });
  docRelsXml += "\n</Relationships>";
  zip.file("word/_rels/document.xml.rels", docRelsXml);

  zip.file("word/document.xml", documentXml);

  const h1T = EDITOR_TYPOGRAPHY.headings.h1;
  const h2T = EDITOR_TYPOGRAPHY.headings.h2;
  const h3T = EDITOR_TYPOGRAPHY.headings.h3;
  const h4T = EDITOR_TYPOGRAPHY.headings.h4;
  const h5T = EDITOR_TYPOGRAPHY.headings.h5;
  const h6T = EDITOR_TYPOGRAPHY.headings.h6;
  const bodyLineAuto = Math.max(240, Math.round(EDITOR_TYPOGRAPHY.bodyLineHeight * 240));
  const hLineAuto = (tok: { lineHeight: number }) =>
    Math.max(240, Math.round(tok.lineHeight * 240));

  zip.file("word/styles.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="${EDITOR_TYPOGRAPHY.fontFamilyName}" w:hAnsi="${EDITOR_TYPOGRAPHY.fontFamilyName}" w:cs="${EDITOR_TYPOGRAPHY.fontFamilyName}"/>
        <w:sz w:val="${EDITOR_TYPOGRAPHY.bodyHalfPt}"/>
        <w:szCs w:val="${EDITOR_TYPOGRAPHY.bodyHalfPt}"/>
        <w:lang w:val="en-US"/>
      </w:rPr>
    </w:rPrDefault>
    <w:pPrDefault>
      <w:pPr>
        <w:spacing w:before="0" w:after="0" w:line="${bodyLineAuto}" w:lineRule="auto"/>
      </w:pPr>
    </w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:spacing w:before="0" w:after="${pxToTwips(EDITOR_TYPOGRAPHY.paragraph.marginBottomPx)}" w:line="${bodyLineAuto}" w:lineRule="auto"/>
    </w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="${EDITOR_TYPOGRAPHY.fontFamilyName}" w:hAnsi="${EDITOR_TYPOGRAPHY.fontFamilyName}" w:cs="${EDITOR_TYPOGRAPHY.fontFamilyName}"/>
      <w:sz w:val="${EDITOR_TYPOGRAPHY.bodyHalfPt}"/>
      <w:szCs w:val="${EDITOR_TYPOGRAPHY.bodyHalfPt}"/>
      <w:lang w:val="en-US"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1" w:customStyle="1">
    <w:name w:val="heading 1"/>
    <w:basedOn w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:keepNext/>
      <w:keepLines/>
      <w:spacing w:before="${pxToTwips(h1T.marginTopPx)}" w:after="${pxToTwips(h1T.marginBottomPx)}" w:line="${hLineAuto(h1T)}" w:lineRule="auto"/>
      <w:outlineLvl w:val="0"/>
    </w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="${EDITOR_TYPOGRAPHY.fontFamilyName}" w:hAnsi="${EDITOR_TYPOGRAPHY.fontFamilyName}"/>
      <w:b/>
      <w:sz w:val="${h1T.halfPt}"/>
      <w:szCs w:val="${h1T.halfPt}"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2" w:customStyle="1">
    <w:name w:val="heading 2"/>
    <w:basedOn w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:keepNext/>
      <w:keepLines/>
      <w:spacing w:before="${pxToTwips(h2T.marginTopPx)}" w:after="${pxToTwips(h2T.marginBottomPx)}" w:line="${hLineAuto(h2T)}" w:lineRule="auto"/>
      <w:outlineLvl w:val="1"/>
    </w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="${EDITOR_TYPOGRAPHY.fontFamilyName}" w:hAnsi="${EDITOR_TYPOGRAPHY.fontFamilyName}"/>
      <w:b/>
      <w:sz w:val="${h2T.halfPt}"/>
      <w:szCs w:val="${h2T.halfPt}"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading3" w:customStyle="1">
    <w:name w:val="heading 3"/>
    <w:basedOn w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:keepNext/>
      <w:keepLines/>
      <w:spacing w:before="${pxToTwips(h3T.marginTopPx)}" w:after="${pxToTwips(h3T.marginBottomPx)}" w:line="${hLineAuto(h3T)}" w:lineRule="auto"/>
      <w:outlineLvl w:val="2"/>
    </w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="${EDITOR_TYPOGRAPHY.fontFamilyName}" w:hAnsi="${EDITOR_TYPOGRAPHY.fontFamilyName}"/>
      <w:b/>
      <w:sz w:val="${h3T.halfPt}"/>
      <w:szCs w:val="${h3T.halfPt}"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading4" w:customStyle="1">
    <w:name w:val="heading 4"/>
    <w:basedOn w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:spacing w:before="${pxToTwips(h4T.marginTopPx)}" w:after="${pxToTwips(h4T.marginBottomPx)}" w:line="${hLineAuto(h4T)}" w:lineRule="auto"/>
      <w:outlineLvl w:val="3"/>
    </w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="${EDITOR_TYPOGRAPHY.fontFamilyName}" w:hAnsi="${EDITOR_TYPOGRAPHY.fontFamilyName}"/>
      <w:b/>
      <w:sz w:val="${h4T.halfPt}"/>
      <w:szCs w:val="${h4T.halfPt}"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading5" w:customStyle="1">
    <w:name w:val="heading 5"/>
    <w:basedOn w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:spacing w:before="${pxToTwips(h5T.marginTopPx)}" w:after="${pxToTwips(h5T.marginBottomPx)}" w:line="${hLineAuto(h5T)}" w:lineRule="auto"/>
      <w:outlineLvl w:val="4"/>
    </w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="${EDITOR_TYPOGRAPHY.fontFamilyName}" w:hAnsi="${EDITOR_TYPOGRAPHY.fontFamilyName}"/>
      <w:b/>
      <w:sz w:val="${h5T.halfPt}"/>
      <w:szCs w:val="${h5T.halfPt}"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading6" w:customStyle="1">
    <w:name w:val="heading 6"/>
    <w:basedOn w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:spacing w:before="${pxToTwips(h6T.marginTopPx)}" w:after="${pxToTwips(h6T.marginBottomPx)}" w:line="${hLineAuto(h6T)}" w:lineRule="auto"/>
      <w:outlineLvl w:val="5"/>
    </w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="${EDITOR_TYPOGRAPHY.fontFamilyName}" w:hAnsi="${EDITOR_TYPOGRAPHY.fontFamilyName}"/>
      <w:b/>
      <w:sz w:val="${h6T.halfPt}"/>
      <w:szCs w:val="${h6T.halfPt}"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading7" w:customStyle="1">
    <w:name w:val="heading 7"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr>
      <w:outlineLvl w:val="6"/>
    </w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/>
      <w:b/>
      <w:sz w:val="28"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading8" w:customStyle="1">
    <w:name w:val="heading 8"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr>
      <w:outlineLvl w:val="7"/>
    </w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/>
      <w:b/>
      <w:sz w:val="26"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading9" w:customStyle="1">
    <w:name w:val="heading 9"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr>
      <w:outlineLvl w:val="8"/>
    </w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/>
      <w:b/>
      <w:sz w:val="24"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Title" w:customStyle="1">
    <w:name w:val="Title"/>
    <w:basedOn w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:spacing w:before="0" w:after="120"/>
    </w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/>
      <w:b/>
      <w:sz w:val="72"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="TableTitle" w:customStyle="1">
    <w:name w:val="Table Title"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr>
      <w:spacing w:before="0" w:after="0" w:line="${bodyLineAuto}" w:lineRule="auto"/>
    </w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/>
      <w:sz w:val="${EDITOR_TYPOGRAPHY.bodyHalfPt}"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Caption" w:customStyle="1">
    <w:name w:val="Caption"/>
    <w:basedOn w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:spacing w:before="0" w:after="0" w:line="${bodyLineAuto}" w:lineRule="auto"/>
    </w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/>
      <w:i/>
      <w:sz w:val="20"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="FigureCaption" w:customStyle="1">
    <w:name w:val="Figure Caption"/>
    <w:basedOn w:val="Caption"/>
    <w:qFormat/>
    <w:pPr>
      <w:spacing w:before="0" w:after="0" w:line="${bodyLineAuto}" w:lineRule="auto"/>
      <w:jc w:val="center"/>
    </w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/>
      <w:i/>
      <w:sz w:val="20"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="FootnoteText" w:customStyle="1">
    <w:name w:val="footnote text"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr>
      <w:spacing w:before="0" w:after="0" w:line="${bodyLineAuto}" w:lineRule="auto"/>
    </w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/>
      <w:sz w:val="18"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="ListParagraph" w:customStyle="1">
    <w:name w:val="List Paragraph"/>
    <w:basedOn w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:spacing w:before="0" w:after="0" w:line="${bodyLineAuto}" w:lineRule="auto"/>
      <w:ind w:left="360"/>
    </w:pPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="NoSpacing" w:customStyle="1">
    <w:name w:val="No Spacing"/>
    <w:basedOn w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/>
    </w:pPr>
  </w:style>
  <w:style w:type="character" w:styleId="Hyperlink">
    <w:name w:val="Hyperlink"/>
    <w:basedOn w:val="DefaultParagraphFont"/>
    <w:uiPriority w:val="99"/>
    <w:unhideWhenUsed/>
    <w:rPr>
      <w:color w:val="0563C1" w:themeColor="hyperlink"/>
      <w:u w:val="single"/>
    </w:rPr>
  </w:style>
  <w:style w:type="character" w:styleId="FollowedHyperlink">
    <w:name w:val="FollowedHyperlink"/>
    <w:basedOn w:val="DefaultParagraphFont"/>
    <w:uiPriority w:val="99"/>
    <w:unhideWhenUsed/>
    <w:rPr>
      <w:color w:val="954F72" w:themeColor="followedHyperlink"/>
      <w:u w:val="single"/>
    </w:rPr>
  </w:style>
</w:styles>`);

  const hasOddEven = model.sections.some((s) => s.differentOddEven);
  const hasMirroredMargins = model.sections.some((s) => s.marginPreset === "mirrored");
  const hasBgShape = Boolean(docBgHex && docBgHex !== "FFFFFF");
  zip.file("word/settings.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  ${hasBgShape ? "<w:displayBackgroundShape/>" : ""}
  ${hasOddEven ? "<w:evenAndOddHeaders/>" : ""}
  ${hasMirroredMargins ? "<w:mirrorMargins/>" : ""}
  <w:defaultTabStop w:val="720"/>
</w:settings>`);

  ctxMediaFiles.forEach((file) => {
    zip.file(file.filename, file.data, { base64: file.base64 });
  });

  let contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Default Extension="jpeg" ContentType="image/jpeg"/>
  <Default Extension="jpg" ContentType="image/jpeg"/>
  <Default Extension="gif" ContentType="image/gif"/>
  <Default Extension="webp" ContentType="image/webp"/>
  <Default Extension="svg" ContentType="image/svg+xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>`;

  docRels.forEach((rel) => {
    if (rel.type.includes("relationships/header")) {
      contentTypesXml += `\n  <Override PartName="/word/${rel.target}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>`;
    } else if (rel.type.includes("relationships/footer")) {
      contentTypesXml += `\n  <Override PartName="/word/${rel.target}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>`;
    }
  });
  contentTypesXml += `\n</Types>`;
  zip.file("[Content_Types].xml", contentTypesXml);

  // Temporary export diagnostics comparing editor layout state vs generated document.xml & styles.xml
  const docSectPrCount = (documentXml.match(/<w:sectPr\b/g) || []).length;
  const docPageBreakBeforeCount = (documentXml.match(/<w:pageBreakBefore\s*\/>/g) || []).length;
  const docExplicitPageBrCount = (documentXml.match(/<w:br\s+w:type="page"\s*\/>/g) || []).length;
  const docEmptyParagraphCount = findTopLevelBlocks(bodyXml).filter(
    (b) => b.tag === "p" && isEmptyDummyParagraphBlock(bodyXml.slice(b.start, b.end))
  ).length;
  const stylesXmlContent = (await zip.file("word/styles.xml")?.async("string")) || "";
  const normalStyleSpacingMatch = stylesXmlContent.match(
    /<w:style\b[^>]*w:styleId="Normal"[\s\S]*?(<w:spacing\b[^>]*\/>)/
  );
  console.info("[DOCX Export Diagnostics]", {
    editorVsDocx: {
      editorPageCount: diagnostics.editorPageCount,
      flowGroupCount: diagnostics.flowGroupCount,
      exportChunkCount: diagnostics.exportChunkCount,
      manualBreakCount: diagnostics.manualBreakCount,
      automaticBreakCount: diagnostics.automaticBreakCount,
      blankPageCount: diagnostics.blankPageCount,
      docXmlSectPrCount: docSectPrCount,
      docXmlPageBreakBeforeCount: docPageBreakBeforeCount,
      docXmlExplicitPageBrCount: docExplicitPageBrCount,
      docXmlEmptyParagraphCount: docEmptyParagraphCount,
    },
    sections: diagnostics.sections,
    typographyAndStyles: {
      editorBodyFontFamily: EDITOR_TYPOGRAPHY.fontFamilyName,
      editorBodyFontSizePx: EDITOR_TYPOGRAPHY.bodyFontSizePx,
      stylesXmlNormalSpacing: normalStyleSpacingMatch?.[1] || null,
      stylesXmlBodyHalfPt: EDITOR_TYPOGRAPHY.bodyHalfPt,
    },
    lineHeights: diagnostics.lineHeights,
    paragraphSpacings: diagnostics.paragraphSpacings,
    tableRows: diagnostics.tableRows,
  });

  return zip.generateAsync({
    type: "blob",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
}
