/**
 * Centralized Single Source of Truth for document page dimensions, margins,
 * header/footer allocation, typography, and unit conversions shared across
 * the live editor workspace, DOCX export, PDF export, and Print Preview.
 */

import type { PageBorderConfig, SectionModel } from "../store/documentModel";

export const CSS_PX_PER_INCH = 96;
export const PT_PER_INCH = 72;
export const TWIPS_PER_PT = 20;
export const TWIPS_PER_PX = 15; // 1440 twips/in / 96 px/in
export const EMU_PER_PX = 9525; // 914400 EMU/in / 96 px/in
export const MM_PER_INCH = 25.4;

export const DEFAULT_PAPER_SIZE = {
  name: "Letter",
  width: 816,
  height: 1056,
} as const;

export const DEFAULT_MARGINS_PX = {
  top: 96,
  bottom: 96,
  left: 96,
  right: 96,
} as const;

export const DEFAULT_HEADER_FOOTER_DIST_PX = 48;

export interface TypographyStyleToken {
  fontSizePx: number;
  fontSizePt: number;
  halfPt: number;
  fontWeight: number;
  lineHeight: number;
  marginTopPx: number;
  marginBottomPx: number;
}

export const EDITOR_TYPOGRAPHY = {
  fontFamilyName: "Calibri",
  fontFamilyCss: "Calibri, 'Segoe UI', Arial, sans-serif",
  bodyFontSizePx: 14, // Tailwind text-sm (0.875rem) = 14px = 10.5pt
  bodyFontSizePt: 10.5,
  bodyHalfPt: 21,
  bodyLineHeight: 1.35,
  headerFooterFontSizePx: 10,
  headerFooterFontSizePt: 7.5,
  headerFooterHalfPt: 15,
  paragraph: {
    fontSizePx: 14,
    fontSizePt: 10.5,
    halfPt: 21,
    fontWeight: 400,
    lineHeight: 1.35,
    marginTopPx: 0,
    marginBottomPx: 8, // Tailwind mb-2
  } satisfies TypographyStyleToken,
  headings: {
    h1: { fontSizePx: 24, fontSizePt: 18, halfPt: 36, fontWeight: 700, lineHeight: 1.25, marginTopPx: 20, marginBottomPx: 12 },
    h2: { fontSizePx: 20, fontSizePt: 15, halfPt: 30, fontWeight: 600, lineHeight: 1.35, marginTopPx: 16, marginBottomPx: 10 },
    h3: { fontSizePx: 18, fontSizePt: 13.5, halfPt: 27, fontWeight: 600, lineHeight: 1.35, marginTopPx: 12, marginBottomPx: 8 },
    h4: { fontSizePx: 16, fontSizePt: 12, halfPt: 24, fontWeight: 600, lineHeight: 1.35, marginTopPx: 10, marginBottomPx: 6 },
    h5: { fontSizePx: 15, fontSizePt: 11.25, halfPt: 23, fontWeight: 600, lineHeight: 1.35, marginTopPx: 8, marginBottomPx: 4 },
    h6: { fontSizePx: 14, fontSizePt: 10.5, halfPt: 21, fontWeight: 600, lineHeight: 1.35, marginTopPx: 8, marginBottomPx: 4 },
  } as Record<string, TypographyStyleToken>,
  list: {
    marginTopPx: 8, // Tailwind my-2
    marginBottomPx: 8,
    paddingLeftPx: 24, // Tailwind pl-6
    itemMarginTopPx: 0,
    itemMarginBottomPx: 0,
  },
  table: {
    marginTopPx: 12, // Tailwind my-3
    marginBottomPx: 12,
    cellPaddingTopPx: 6, // Tailwind py-1.5
    cellPaddingBottomPx: 6,
    cellPaddingLeftPx: 10, // Tailwind px-2.5
    cellPaddingRightPx: 10,
    defaultBorderColorHex: "CBD5E1",
  },
} as const;

export function pxToPt(px: number): number {
  return Math.round((px / CSS_PX_PER_INCH) * PT_PER_INCH * 10) / 10;
}

export function pxToHalfPt(px: number): number {
  return Math.max(2, Math.round((px / CSS_PX_PER_INCH) * PT_PER_INCH * 2));
}

export function ptToHalfPt(pt: number): number {
  return Math.max(2, Math.round(pt * 2));
}

export function ptToPx(pt: number): number {
  return (pt / PT_PER_INCH) * CSS_PX_PER_INCH;
}

export function pxToTwips(px: number): number {
  return Math.round(px * TWIPS_PER_PX);
}

export function pxToEmu(px: number): number {
  return Math.round(px * EMU_PER_PX);
}

export function pxToMm(px: number): number {
  return Math.round(((px * MM_PER_INCH) / CSS_PX_PER_INCH) * 100) / 100;
}

export function pxToIn(px: number): number {
  return Math.round((px / CSS_PX_PER_INCH) * 1000) / 1000;
}

/** Parses a CSS length value (px, pt, cm, mm, in, pc, q, rem, or unitless px) into CSS pixels. */
export function parseCssLengthToPx(v: string | null | undefined): number | null {
  if (!v) return null;
  const s = v.trim().toLowerCase();
  if (!s || s === "auto" || s === "normal" || s.endsWith("%")) return null;
  const num = parseFloat(s);
  if (!Number.isFinite(num)) return null;
  if (s.endsWith("px")) return num;
  if (s.endsWith("pt")) return (num / PT_PER_INCH) * CSS_PX_PER_INCH;
  if (s.endsWith("pc")) return num * 16;
  if (s.endsWith("mm")) return (num / MM_PER_INCH) * CSS_PX_PER_INCH;
  if (s.endsWith("cm")) return (num / 2.54) * CSS_PX_PER_INCH;
  if (s.endsWith("q")) return ((num * 0.25) / MM_PER_INCH) * CSS_PX_PER_INCH;
  if (s.endsWith("in")) return num * CSS_PX_PER_INCH;
  if (s.endsWith("rem")) return num * 16;
  if (/^-?\d+(\.\d+)?$/.test(s)) return num;
  return null;
}

export interface ResolvedSectionLayout {
  orientation: "portrait" | "landscape";
  paperName: string;
  baseWidthPx: number;
  baseHeightPx: number;
  pageWidthPx: number;
  pageHeightPx: number;
  marginsPx: { top: number; bottom: number; left: number; right: number };
  effectiveMarginsPx: { top: number; bottom: number; left: number; right: number };
  gutterPx: number;
  headerTopDistancePx: number;
  footerBottomDistancePx: number;
  headerHeightPx: number;
  footerHeightPx: number;
  headerPaddingTopPx: number;
  headerPaddingBottomPx: number;
  footerPaddingTopPx: number;
  footerPaddingBottomPx: number;
  contentWidthPx: number;
  contentHeightPx: number;
  columns: { type: "one" | "two" | "three" | "left" | "right" | "custom"; count: number; gap?: number };
  pageBorders?: PageBorderConfig;
  pageColor?: string;
}

/**
 * Resolves exact paper geometry, mirrored/gutter margins, header/footer slots,
 * and usable content dimensions identically across Editor, DOCX, PDF, and Print Preview.
 */
export function resolveSectionLayout(
  section: Partial<SectionModel> | undefined,
  pageNumber = 1,
  options?: { isDraft?: boolean; isImportedPdfPage?: boolean }
): ResolvedSectionLayout {
  const isDraft = Boolean(options?.isDraft);
  const isImportedPdfPage = Boolean(options?.isImportedPdfPage);

  const orientation: "portrait" | "landscape" =
    section?.orientation === "landscape" ? "landscape" : "portrait";

  const paper = section?.paperSizeConfig ?? section?.paperSize;
  const paperName = paper?.name || DEFAULT_PAPER_SIZE.name;
  const baseWidthPx = paper?.width ?? DEFAULT_PAPER_SIZE.width;
  const baseHeightPx = paper?.height ?? DEFAULT_PAPER_SIZE.height;

  const isLandscape = orientation === "landscape";
  const longSide = Math.max(baseWidthPx, baseHeightPx);
  const shortSide = Math.min(baseWidthPx, baseHeightPx);
  const pageWidthPx = isLandscape ? longSide : shortSide;
  const pageHeightPx = isLandscape ? shortSide : longSide;

  const rawMg = section?.marginConfig;
  const marginsPx = {
    top: rawMg?.top ?? DEFAULT_MARGINS_PX.top,
    bottom: rawMg?.bottom ?? DEFAULT_MARGINS_PX.bottom,
    left: rawMg?.left ?? DEFAULT_MARGINS_PX.left,
    right: rawMg?.right ?? DEFAULT_MARGINS_PX.right,
  };

  const gutterPx = section?.gutter ?? 0;
  const isMirrored = section?.marginPreset === "mirrored";
  const isRightHandPage = pageNumber % 2 === 1;

  const effectiveLeft =
    marginsPx.left + (gutterPx && (!isMirrored || isRightHandPage) ? gutterPx : 0);
  const effectiveRight =
    marginsPx.right + (gutterPx && isMirrored && !isRightHandPage ? gutterPx : 0);

  const effectiveMarginsPx = {
    top: marginsPx.top,
    bottom: marginsPx.bottom,
    left: effectiveLeft,
    right: effectiveRight,
  };

  const headerTopDistancePx = section?.headerTopDistance ?? DEFAULT_HEADER_FOOTER_DIST_PX;
  const footerBottomDistancePx = section?.footerBottomDistance ?? DEFAULT_HEADER_FOOTER_DIST_PX;

  const headerHeightPx = isImportedPdfPage || isDraft ? 0 : marginsPx.top;
  const footerHeightPx = isImportedPdfPage || isDraft ? 0 : marginsPx.bottom;

  const headerPaddingTopPx = isDraft ? 0 : Math.max(4, headerTopDistancePx - 16);
  const headerPaddingBottomPx = isDraft ? 0 : 8;
  const footerPaddingTopPx = isDraft ? 0 : 8;
  const footerPaddingBottomPx = isDraft ? 0 : Math.max(4, footerBottomDistancePx - 16);

  const contentWidthPx = Math.max(120, pageWidthPx - effectiveLeft - effectiveRight);
  const contentHeightPx = isImportedPdfPage
    ? pageHeightPx
    : Math.max(100, pageHeightPx - headerHeightPx - footerHeightPx);

  const columns = section?.columnsConfig ?? section?.columns ?? { type: "one" as const, count: 1 };
  const pageBorders = section?.pageBordersConfig ?? section?.pageBorders;

  return {
    orientation,
    paperName,
    baseWidthPx,
    baseHeightPx,
    pageWidthPx,
    pageHeightPx,
    marginsPx,
    effectiveMarginsPx,
    gutterPx,
    headerTopDistancePx,
    footerBottomDistancePx,
    headerHeightPx,
    footerHeightPx,
    headerPaddingTopPx,
    headerPaddingBottomPx,
    footerPaddingTopPx,
    footerPaddingBottomPx,
    contentWidthPx,
    contentHeightPx,
    columns,
    pageBorders,
    pageColor: section?.pageColor,
  };
}

/** Normalizes web-only UI fonts (such as Geist Variable) to Word-safe Calibri when no explicit font was set. */
export function cleanExportFontFamily(
  val: string | null | undefined,
  fallback = EDITOR_TYPOGRAPHY.fontFamilyName
): string | undefined {
  if (!val) return undefined;
  const generic = new Set([
    "sans-serif",
    "serif",
    "monospace",
    "cursive",
    "fantasy",
    "system-ui",
    "ui-sans-serif",
    "ui-serif",
    "ui-monospace",
  ]);
  const candidates = val
    .split(",")
    .map((f) => f.trim().replace(/^['"]+|['"]+$/g, ""))
    .filter(Boolean);
  const specific = candidates.find((f) => !generic.has(f.toLowerCase()));
  if (!specific) return undefined;
  if (/^geist(?:\s+variable)?$/i.test(specific)) {
    return fallback;
  }
  return specific.slice(0, 64);
}
