import type { DocumentModel, PageModel, SectionModel } from "../store/documentModel";
import { DEFAULT_PAPER_SIZE } from "./documentLayoutConfig";

export interface SnapshotOptions {
  /** When true, rasterizes figures (Pictures, SmartArt, Charts, Shapes, Icons) to high-res PNGs and stamps computed styles for DOCX. */
  forDocx?: boolean;
}

const DEFAULT_SECTION: SectionModel = {
  id: "s1",
  header: "",
  footer: "",
  differentFirstPage: false,
  differentOddEven: false,
  firstHeader: "",
  firstFooter: "",
  evenHeader: "",
  evenFooter: "",
  showPageNumbers: false,
};

export const EDITOR_CHROME_SELECTORS = [
  '[data-editor-ui="true"]',
  ".resize-handle",
  ".rotate-handle",
  "[data-table-control]",
  "[data-hf-label]",
  ".page-placeholder",
  '[data-placeholder="true"]',
  ".chart-spreadsheet-editor",
].join(", ");

const FIGURE_MOUNT_CLASSES = [
  "editor-chart-figure",
  "editor-chart-mount",
  "editor-picture-figure",
  "editor-picture-mount",
  "editor-shape-figure",
  "editor-shape-mount",
  "editor-icon-figure",
  "editor-icon-mount",
  "editor-smartart-figure",
  "editor-smartart-mount",
];

const FIGURE_ALL_SELECTOR =
  ".editor-chart-figure, .editor-picture-figure, .editor-shape-figure, .editor-icon-figure, .editor-smartart-figure, figure[data-picture-figure='true'], figure[data-smartart-figure='true'], figure[data-shape-figure='true'], figure[data-icon-figure='true'], figure[data-chart-figure='true']";

/**
 * Finds the editable content container for a rendered editor page.
 */
export function findLivePageContentElement(pageId: string): HTMLElement | null {
  if (typeof document === "undefined") return null;
  return (
    (document.querySelector(`[data-editor-page="${pageId}"]`) as HTMLElement | null) ||
    (document.querySelector(`section[data-page-id="${pageId}"] [data-editor-page]`) as HTMLElement | null) ||
    (document.querySelector(`section[data-page-id="${pageId}"] [contenteditable="true"]`) as HTMLElement | null) ||
    (document.querySelector(`[data-page-id="${pageId}"] [contenteditable]`) as HTMLElement | null)
  );
}

/**
 * Finds all live page section elements currently mounted in the workspace.
 */
export function getLivePageSections(): HTMLElement[] {
  if (typeof document === "undefined") return [];
  const sections = Array.from(document.querySelectorAll("section[data-page-id]")) as HTMLElement[];
  if (sections.length > 0) return sections;
  const fallbackPages = Array.from(document.querySelectorAll("[data-editor-page]")) as HTMLElement[];
  return fallbackPages;
}

function getZoomScale(el: HTMLElement | null): number {
  if (!el) return 1;
  const sec = el.closest("section[data-page-id]") as HTMLElement | null;
  if (!sec || !sec.offsetWidth) return 1;
  const rect = sec.getBoundingClientRect();
  return rect.width > 0 ? rect.width / sec.offsetWidth : 1;
}

function getElementRotationDeg(el: HTMLElement): number {
  let current: HTMLElement | null = el;
  let totalDeg = 0;
  for (let depth = 0; depth < 4 && current; depth++) {
    const inlineTransform = current.style?.transform || "";
    const match = inlineTransform.match(/rotate\(\s*([+-]?\d*\.?\d+)deg\s*\)/i);
    if (match) {
      totalDeg += parseFloat(match[1]) || 0;
    } else if (typeof window !== "undefined") {
      const computed = window.getComputedStyle(current).transform;
      if (computed && computed !== "none" && computed.startsWith("matrix(")) {
        const vals = computed
          .slice(7, -1)
          .split(",")
          .map((n) => parseFloat(n.trim()));
        if (vals.length >= 2 && !Number.isNaN(vals[0]) && !Number.isNaN(vals[1])) {
          const angle = Math.round((Math.atan2(vals[1], vals[0]) * 180) / Math.PI);
          if (Math.abs(angle) > 0.5) totalDeg += angle;
        }
      }
    }
    if (current.hasAttribute("data-editor-page")) break;
    current = current.parentElement;
  }
  return totalDeg;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Failed to convert blob to data URL"));
    };
    reader.onerror = () => reject(reader.error || new Error("FileReader error"));
    reader.readAsDataURL(blob);
  });
}

function loadImage(src: string, timeoutMs = 3000): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    const timer = setTimeout(() => resolve(null), timeoutMs);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = src;
  });
}

function parseCropInsets(el: HTMLElement | null): { top: number; right: number; bottom: number; left: number } | null {
  if (!el || typeof window === "undefined") return null;
  const cp = el.style.clipPath || window.getComputedStyle(el).clipPath || "";
  const m = cp.match(/inset\(\s*([\d.]+)%(?:\s+([\d.]+)%)?(?:\s+([\d.]+)%)?(?:\s+([\d.]+)%)?/i);
  if (!m) return null;
  const top = parseFloat(m[1]) || 0;
  const right = m[2] !== undefined ? parseFloat(m[2]) : top;
  const bottom = m[3] !== undefined ? parseFloat(m[3]) : top;
  const left = m[4] !== undefined ? parseFloat(m[4]) : right;
  if (top === 0 && right === 0 && bottom === 0 && left === 0) return null;
  return { top, right, bottom, left };
}

function drawImageToPngDataUrl(
  img: HTMLImageElement,
  displayWidth: number,
  displayHeight: number,
  options?: {
    rotateDeg?: number;
    flipH?: boolean;
    flipV?: boolean;
    opacity?: number;
    hasShadow?: boolean;
    borderWidth?: number;
    borderColor?: string;
    borderRadius?: number;
    crop?: { top: number; right: number; bottom: number; left: number } | null;
  }
): { dataUrl: string; width: number; height: number } | null {
  try {
    const baseW = Math.max(1, Math.round(displayWidth || img.naturalWidth || 300));
    const baseH = Math.max(1, Math.round(displayHeight || img.naturalHeight || 200));
    const rotateDeg = options?.rotateDeg ?? 0;
    const scale = 2; // 2x DPI for sharp output in Word/PDF
    const pad = options?.hasShadow ? 14 : options?.borderWidth ? Math.ceil(options.borderWidth) + 2 : 0;
    const rad = (rotateDeg * Math.PI) / 180;
    const cos = Math.abs(Math.cos(rad));
    const sin = Math.abs(Math.sin(rad));
    const boxW = Math.max(1, Math.round(baseW * cos + baseH * sin + pad * 2));
    const boxH = Math.max(1, Math.round(baseW * sin + baseH * cos + pad * 2));

    const canvas = document.createElement("canvas");
    canvas.width = Math.min(2400, boxW * scale);
    canvas.height = Math.min(2400, boxH * scale);
    const actualScale = Math.min(canvas.width / boxW, canvas.height / boxH);

    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.scale(actualScale, actualScale);
    ctx.translate(boxW / 2, boxH / 2);
    if (rotateDeg !== 0) ctx.rotate(rad);
    ctx.scale(options?.flipH ? -1 : 1, options?.flipV ? -1 : 1);
    if (options?.opacity !== undefined && options.opacity < 1) {
      ctx.globalAlpha = Math.max(0, Math.min(1, options.opacity));
    }

    if (options?.hasShadow) {
      ctx.shadowColor = "rgba(0, 0, 0, 0.22)";
      ctx.shadowBlur = 12;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 4;
    }

    // Apply crop percentages cleanly to source/dest rect
    const crop = options?.crop;
    const nw = img.naturalWidth || baseW;
    const nh = img.naturalHeight || baseH;
    const sx = crop ? (crop.left / 100) * nw : 0;
    const sy = crop ? (crop.top / 100) * nh : 0;
    const sw = crop ? Math.max(1, nw * (1 - (crop.left + crop.right) / 100)) : nw;
    const sh = crop ? Math.max(1, nh * (1 - (crop.top + crop.bottom) / 100)) : nh;

    const dx = -baseW / 2 + (crop ? (crop.left / 100) * baseW : 0);
    const dy = -baseH / 2 + (crop ? (crop.top / 100) * baseH : 0);
    const dw = crop ? Math.max(1, baseW * (1 - (crop.left + crop.right) / 100)) : baseW;
    const dh = crop ? Math.max(1, baseH * (1 - (crop.top + crop.bottom) / 100)) : baseH;

    if (options?.borderRadius && options.borderRadius > 0) {
      const r = Math.min(options.borderRadius, baseW / 2, baseH / 2);
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(-baseW / 2, -baseH / 2, baseW, baseH, r);
      ctx.clip();
      ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
      ctx.restore();
    } else {
      ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
    }

    if (options?.borderWidth && options.borderWidth > 0) {
      ctx.shadowColor = "transparent";
      ctx.shadowBlur = 0;
      ctx.lineWidth = options.borderWidth;
      ctx.strokeStyle = options.borderColor || "#000000";
      ctx.strokeRect(-baseW / 2, -baseH / 2, baseW, baseH);
    }

    const dataUrl = canvas.toDataURL("image/png");
    if (!dataUrl || dataUrl === "data:,") return null;
    return { dataUrl, width: boxW, height: boxH };
  } catch {
    return null;
  }
}

/**
 * Inlines essential computed presentation attributes onto a cloned SVG tree
 * so standalone SVG serialization keeps colors, strokes, and typography.
 */
function prepareSvgCloneForSerialization(
  liveSvg: SVGSVGElement,
  clonedSvg: SVGSVGElement,
  fallbackW = 320,
  fallbackH = 200
): { width: number; height: number } {
  const scale = getZoomScale(liveSvg as unknown as HTMLElement);
  const rect = liveSvg.getBoundingClientRect();
  const attrW = parseFloat(liveSvg.getAttribute("width") || "0");
  const attrH = parseFloat(liveSvg.getAttribute("height") || "0");
  const vb = liveSvg.viewBox?.baseVal;

  const width = Math.max(16, Math.round((rect.width ? rect.width / scale : 0) || attrW || (vb && vb.width) || fallbackW));
  const height = Math.max(16, Math.round((rect.height ? rect.height / scale : 0) || attrH || (vb && vb.height) || fallbackH));

  clonedSvg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clonedSvg.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");
  clonedSvg.setAttribute("width", String(width));
  clonedSvg.setAttribute("height", String(height));
  if (!clonedSvg.getAttribute("viewBox")) {
    if (vb && vb.width > 0 && vb.height > 0) {
      clonedSvg.setAttribute("viewBox", `${vb.x} ${vb.y} ${vb.width} ${vb.height}`);
    } else {
      clonedSvg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    }
  }

  const rootColor = typeof window !== "undefined" ? window.getComputedStyle(liveSvg).color : "#000000";
  if (rootColor && !clonedSvg.getAttribute("color")) {
    clonedSvg.style.color = rootColor;
  }

  const liveNodes = Array.from(liveSvg.querySelectorAll("*"));
  const cloneNodes = Array.from(clonedSvg.querySelectorAll("*"));
  const styleProps = [
    "fill",
    "fill-opacity",
    "stroke",
    "stroke-width",
    "stroke-dasharray",
    "stroke-linecap",
    "stroke-linejoin",
    "stroke-opacity",
    "opacity",
    "font-family",
    "font-size",
    "font-weight",
    "text-anchor",
    "dominant-baseline",
    "color",
    "display",
    "visibility",
  ];

  const len = Math.min(liveNodes.length, cloneNodes.length);
  for (let i = 0; i < len; i++) {
    const src = liveNodes[i] as SVGElement;
    const dst = cloneNodes[i] as SVGElement;
    if (typeof window === "undefined") break;
    const cs = window.getComputedStyle(src);
    if (cs.display === "none" || cs.visibility === "hidden") {
      dst.setAttribute("display", "none");
      continue;
    }
    for (const prop of styleProps) {
      const val = cs.getPropertyValue(prop);
      if (val && val !== "none" && val !== "normal" && !dst.style.getPropertyValue(prop)) {
        if (prop === "fill" && (val === "currentColor" || val === "currentcolor")) {
          dst.style.setProperty(prop, cs.color || rootColor || "#000000");
        } else if (prop === "stroke" && (val === "currentColor" || val === "currentcolor")) {
          dst.style.setProperty(prop, cs.color || rootColor || "#000000");
        } else {
          dst.style.setProperty(prop, val);
        }
      }
    }
    const explicitFill = src.getAttribute("fill");
    if (explicitFill === "none") {
      dst.style.setProperty("fill", "none");
    }
  }

  return { width, height };
}

async function rasterizeSvgElementToPng(
  liveSvg: SVGSVGElement,
  fallbackW = 320,
  fallbackH = 200,
  transformOpts?: { rotateDeg?: number; flipH?: boolean; flipV?: boolean; opacity?: number; hasShadow?: boolean }
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  try {
    const clonedSvg = liveSvg.cloneNode(true) as SVGSVGElement;
    const { width, height } = prepareSvgCloneForSerialization(liveSvg, clonedSvg, fallbackW, fallbackH);
    const svgString = new XMLSerializer().serializeToString(clonedSvg);
    const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgString)}`;

    const img = await loadImage(svgDataUrl);
    if (!img) return null;
    return drawImageToPngDataUrl(img, width, height, transformOpts);
  } catch {
    return null;
  }
}

async function resolveImageToPngDataUrl(
  liveImg: HTMLImageElement,
  cloneImg?: HTMLImageElement
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  const scale = getZoomScale(liveImg);
  const rect = liveImg.getBoundingClientRect();
  const attrW = parseFloat(cloneImg?.getAttribute("width") || liveImg.getAttribute("width") || "0");
  const attrH = parseFloat(cloneImg?.getAttribute("height") || liveImg.getAttribute("height") || "0");
  const styleW = parseFloat(cloneImg?.style.width || liveImg.style.width || "0");
  const styleH = parseFloat(cloneImg?.style.height || liveImg.style.height || "0");
  const src = cloneImg?.getAttribute("src") || liveImg.currentSrc || liveImg.getAttribute("src") || liveImg.src || "";

  const wrapperEl = liveImg.closest<HTMLElement>(".editor-picture-mount > div, .editor-picture-figure") || liveImg.parentElement;
  const wrapperStyles = wrapperEl && typeof window !== "undefined" ? window.getComputedStyle(wrapperEl) : null;
  const imgClip = parseCropInsets(liveImg.parentElement) || parseCropInsets(liveImg);
  const rotateDeg = getElementRotationDeg(liveImg);
  const transformCss = (wrapperEl?.style.transform || wrapperStyles?.transform || "").toLowerCase();
  const flipH = transformCss.includes("scalex(-1)");
  const flipV = transformCss.includes("scaley(-1)");
  const opacity = wrapperStyles ? parseFloat(wrapperStyles.opacity) : 1;
  const hasShadow = Boolean(
    wrapperStyles &&
      ((wrapperStyles.boxShadow && wrapperStyles.boxShadow !== "none") ||
        (wrapperStyles.filter && wrapperStyles.filter.includes("drop-shadow")))
  );
  const borderWidth = wrapperStyles ? parseFloat(wrapperStyles.borderTopWidth) || 0 : 0;
  const borderColor = wrapperStyles?.borderTopColor || "#000000";
  const borderRadius = wrapperStyles ? parseFloat(wrapperStyles.borderTopLeftRadius) || 0 : 0;

  const unrotatedW =
    liveImg.offsetWidth ||
    styleW ||
    attrW ||
    (rect.width ? rect.width / scale : 0) ||
    liveImg.naturalWidth ||
    300;
  const unrotatedH =
    liveImg.offsetHeight ||
    styleH ||
    attrH ||
    (rect.height ? rect.height / scale : 0) ||
    liveImg.naturalHeight ||
    200;

  const hasVisualFX =
    Math.abs(rotateDeg) >= 0.5 ||
    flipH ||
    flipV ||
    opacity < 0.99 ||
    hasShadow ||
    borderWidth > 0 ||
    borderRadius > 0 ||
    Boolean(imgClip);

  // Fast path only for plain unstyled raster images
  if (/^data:image\/(png|jpeg|jpg|gif);base64,/i.test(src) && !hasVisualFX) {
    return {
      dataUrl: src,
      width: Math.round((rect.width ? rect.width / scale : 0) || unrotatedW),
      height: Math.round((rect.height ? rect.height / scale : 0) || unrotatedH),
    };
  }

  const drawOpts = {
    rotateDeg,
    flipH,
    flipV,
    opacity,
    hasShadow,
    borderWidth,
    borderColor,
    borderRadius,
    crop: imgClip,
  };

  if (liveImg.complete && liveImg.naturalWidth > 0) {
    const rendered = drawImageToPngDataUrl(liveImg, unrotatedW, unrotatedH, drawOpts);
    if (rendered) return rendered;
  }

  if (src) {
    try {
      const resp = await fetch(src);
      if (resp.ok) {
        const blob = await resp.blob();
        const rawDataUrl = await blobToDataUrl(blob);
        if (/^data:image\/(png|jpeg|jpg|gif);base64,/i.test(rawDataUrl) && !hasVisualFX) {
          return {
            dataUrl: rawDataUrl,
            width: Math.round((rect.width ? rect.width / scale : 0) || unrotatedW),
            height: Math.round((rect.height ? rect.height / scale : 0) || unrotatedH),
          };
        }
        const tmpImg = await loadImage(rawDataUrl);
        if (tmpImg) {
          const png = drawImageToPngDataUrl(tmpImg, unrotatedW, unrotatedH, drawOpts);
          if (png) return png;
        }
      }
    } catch {
      // Cross-origin fetch blocked; keep original URL fallback
    }
  }

  return null;
}

/**
 * Inlines essential computed CSS onto an entire live HTML+SVG subtree so `<foreignObject>` renders
 * Tailwind flex/grid cards, gradients, shadows, rotated elements, SmartArt nodes, and Chart frames accurately.
 */
const FOREIGN_OBJECT_STYLE_PROPS = [
  "display",
  "position",
  "top",
  "right",
  "bottom",
  "left",
  "flex-direction",
  "flex-wrap",
  "justify-content",
  "align-items",
  "align-content",
  "flex",
  "flex-grow",
  "flex-shrink",
  "gap",
  "row-gap",
  "column-gap",
  "grid-template-columns",
  "grid-template-rows",
  "width",
  "height",
  "min-width",
  "max-width",
  "min-height",
  "max-height",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "box-sizing",
  "border-top-width",
  "border-top-style",
  "border-top-color",
  "border-right-width",
  "border-right-style",
  "border-right-color",
  "border-bottom-width",
  "border-bottom-style",
  "border-bottom-color",
  "border-left-width",
  "border-left-style",
  "border-left-color",
  "border-top-left-radius",
  "border-top-right-radius",
  "border-bottom-right-radius",
  "border-bottom-left-radius",
  "background-color",
  "background-image",
  "background-size",
  "background-position",
  "color",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "line-height",
  "letter-spacing",
  "text-align",
  "white-space",
  "word-break",
  "opacity",
  "box-shadow",
  "filter",
  "clip-path",
  "transform",
  "transform-origin",
  "object-fit",
  "object-position",
  "overflow",
  "z-index",
  "vertical-align",
  "list-style",
];

function measureShadowExtentPx(shadowOrFilter: string): number {
  if (!shadowOrFilter || shadowOrFilter === "none") return 0;
  let maxExt = 0;
  // Split comma-separated shadow layers outside rgba()/rgb()
  const layers = shadowOrFilter.split(/,(?![^(]*\))/);
  for (const layer of layers) {
    const pxMatches = layer.match(/-?\d+(?:\.\d+)?px/g);
    if (!pxMatches || pxMatches.length === 0) continue;
    const nums = pxMatches.map((m) => parseFloat(m) || 0);
    const ox = Math.abs(nums[0] ?? 0);
    const oy = Math.abs(nums[1] ?? 0);
    const blur = Math.max(0, nums[2] ?? 0);
    const spread = Math.max(0, nums[3] ?? 0);
    // Subtle card shadows (e.g. Tailwind shadow-xs / shadow-sm with blur <= 3px) fit cleanly without extra box padding
    if (blur <= 3 && spread <= 1 && ox <= 2 && oy <= 2) continue;
    maxExt = Math.max(maxExt, blur + spread + Math.max(ox, oy));
  }
  return maxExt;
}

function measureVisibleShadowPad(liveRoot: HTMLElement): number {
  if (typeof window === "undefined") return 0;
  let maxExt = 0;
  const all = [liveRoot, ...Array.from(liveRoot.querySelectorAll<HTMLElement>("*"))];
  for (const el of all) {
    if (el.closest('[data-editor-ui="true"], button, .resize-handle, .rotate-handle')) continue;
    const cs = window.getComputedStyle(el);
    if (cs.boxShadow && cs.boxShadow !== "none") {
      maxExt = Math.max(maxExt, measureShadowExtentPx(cs.boxShadow));
    }
    if (cs.filter && cs.filter !== "none" && cs.filter.includes("drop-shadow")) {
      maxExt = Math.max(maxExt, measureShadowExtentPx(cs.filter));
    }
  }
  if (maxExt <= 4) return 0;
  return Math.min(8, Math.ceil(maxExt * 0.4));
}

function measureVisibleContentBox(liveMount: HTMLElement): { width: number; height: number; pad: number } {
  const scale = getZoomScale(liveMount);
  const rootRect = liveMount.getBoundingClientRect();
  const rootCs = window.getComputedStyle(liveMount);
  const isClippedMount =
    rootCs.overflow === "hidden" ||
    rootCs.overflow === "clip" ||
    rootCs.overflowY === "hidden" ||
    rootCs.overflowX === "hidden";

  let minL = rootRect.left;
  let minT = rootRect.top;
  let maxR = rootRect.right;
  let maxB = rootRect.bottom;

  if (!isClippedMount) {
    liveMount.querySelectorAll<HTMLElement>("*").forEach((el) => {
      if (
        el.closest('[data-editor-ui="true"], button, .resize-handle, .rotate-handle, .chart-spreadsheet-editor, [role="toolbar"]')
      ) {
        return;
      }
      const cs = window.getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") return;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      if (r.left < minL) minL = r.left;
      if (r.top < minT) minT = r.top;
      if (r.right > maxR) maxR = r.right;
      if (r.bottom > maxB) maxB = r.bottom;
    });
  }

  const width = Math.max(16, Math.ceil((maxR - minL) / scale) || liveMount.offsetWidth || 320);
  const height = Math.max(16, Math.ceil((maxB - minT) / scale) || liveMount.offsetHeight || 200);
  const pad = measureVisibleShadowPad(liveMount);
  return { width, height, pad };
}

/**
 * Rasterizes an entire live figure mount (SmartArt cards+SVGs, Charts+Titles+Legends,
 * Shapes+Rotation+Text, Icons+Rotation+Color, Styled Pictures) to a crisp 2x PNG via `<foreignObject>`.
 */
async function rasterizeMountViaForeignObject(
  liveMount: HTMLElement
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  if (typeof window === "undefined") return null;

  try {
    const { width, height, pad } = measureVisibleContentBox(liveMount);
    const clone = liveMount.cloneNode(true) as HTMLElement;

    // 1) Inline computed styles on ALL matching live -> clone nodes BEFORE removing any node
    const liveList: Element[] = [liveMount, ...Array.from(liveMount.querySelectorAll("*"))];
    const cloneList: Element[] = [clone, ...Array.from(clone.querySelectorAll("*"))];
    const len = Math.min(liveList.length, cloneList.length);

    for (let i = 0; i < len; i++) {
      const liveNode = liveList[i];
      const cloneNode = cloneList[i];
      if (liveNode.tagName !== cloneNode.tagName) continue;

      if (cloneNode instanceof SVGElement && liveNode instanceof SVGElement) {
        if (cloneNode.tagName.toLowerCase() === "svg") {
          prepareSvgCloneForSerialization(liveNode as SVGSVGElement, cloneNode as SVGSVGElement, width, height);
        }
        continue;
      }

      if (liveNode instanceof HTMLElement && cloneNode instanceof HTMLElement) {
        const cs = window.getComputedStyle(liveNode);
        for (const prop of FOREIGN_OBJECT_STYLE_PROPS) {
          const val = cs.getPropertyValue(prop);
          if (!val) continue;
          // Do not carry selection ring shadows or dark-mode text inversion onto white paper
          if (prop === "color" && isDarkInheritedDefaultWhite(liveNode, val)) {
            cloneNode.style.setProperty(prop, "#111827");
          } else {
            cloneNode.style.setProperty(prop, val);
          }
        }
        // Strip selection border rings on outer wrapper clones
        if (
          cloneNode.classList.contains("ring-2") ||
          cloneNode.classList.contains("ring-1") ||
          cloneNode.classList.contains("chart-editing-workspace")
        ) {
          cloneNode.style.boxShadow = "none";
          cloneNode.style.outline = "none";
          cloneNode.style.border = "none";
        }
      }
    }

    // 2) Convert <input>/<textarea> values & canvases using live pairs cleanly
    convertInputsToStaticSpans(liveMount, clone);
    replaceCanvasesWithImages(liveMount, clone);

    // 3) Resolve all <img> tags inside clone to clean data URLs so foreignObject never taints canvas
    const liveImgs = Array.from(liveMount.querySelectorAll<HTMLImageElement>("img"));
    const cloneImgs = Array.from(clone.querySelectorAll<HTMLImageElement>("img"));
    await Promise.all(
      cloneImgs.map(async (cImg, idx) => {
        const src = cImg.getAttribute("src") || "";
        if (/^data:image\/(png|jpeg|jpg|gif);base64,/i.test(src)) return;
        const lImg = liveImgs[idx];
        if (lImg && lImg.complete && lImg.naturalWidth > 0) {
          const direct = drawImageToPngDataUrl(lImg, lImg.offsetWidth || lImg.naturalWidth, lImg.offsetHeight || lImg.naturalHeight);
          if (direct) {
            cImg.setAttribute("src", direct.dataUrl);
            return;
          }
        }
        if (src && !src.startsWith("data:image/")) {
          try {
            const resp = await fetch(src);
            if (resp.ok) {
              const b64 = await blobToDataUrl(await resp.blob());
              cImg.setAttribute("src", b64);
            }
          } catch {
            // ignore unreachable cross-origin image
          }
        }
      })
    );

    // 4) Strip all interactive chrome from visual clone
    stripEditorChromeFromClone(clone);

    const totalW = width + pad * 2;
    const totalH = height + pad * 2;
    // Reset outer mount margin inside centered foreignObject viewport
    clone.style.margin = "0";
    const serializedHtml = new XMLSerializer().serializeToString(clone);

    const foSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${totalW}" height="${totalH}" viewBox="0 0 ${totalW} ${totalH}"><foreignObject x="0" y="0" width="${totalW}" height="${totalH}"><div xmlns="http://www.w3.org/1999/xhtml" style="width:${totalW}px;height:${totalH}px;padding:${pad}px;box-sizing:border-box;display:flex;align-items:center;justify-content:center;background:transparent;overflow:visible;font-family:Calibri, 'Segoe UI', Arial, sans-serif;">${serializedHtml}</div></foreignObject></svg>`;

    const foImg = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(foSvg)}`, 4000);
    if (!foImg) return null;

    const dpr = 2;
    const canvas = document.createElement("canvas");
    canvas.width = Math.min(2400, totalW * dpr);
    canvas.height = Math.min(2400, totalH * dpr);
    const scaleFactor = Math.min(canvas.width / totalW, canvas.height / totalH);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.scale(scaleFactor, scaleFactor);
    ctx.drawImage(foImg, 0, 0, totalW, totalH);
    const pngDataUrl = canvas.toDataURL("image/png");
    if (!pngDataUrl || pngDataUrl === "data:," || pngDataUrl.length < 100) return null;

    return { dataUrl: pngDataUrl, width: totalW, height: totalH };
  } catch {
    return null;
  }
}

/**
 * Strips interactive editor chrome (handles, selection rings, toolbars, placeholders)
 * and decouples hydration mount classes from a cloned page tree.
 */
export function stripEditorChromeFromClone(root: HTMLElement): void {
  root.querySelectorAll(EDITOR_CHROME_SELECTORS).forEach((el) => el.remove());

  root.querySelectorAll<HTMLElement>("[contenteditable]").forEach((el) => {
    el.removeAttribute("contenteditable");
  });

  root.querySelectorAll<HTMLElement>("[data-figure-selected]").forEach((el) => {
    el.removeAttribute("data-figure-selected");
    el.style.outline = "none";
    el.style.boxShadow = "none";
  });

  root.querySelectorAll<HTMLElement>(".ring-2, .ring-1, .ring-brand, .ring-primary").forEach((el) => {
    el.classList.remove("ring-2", "ring-1", "ring-brand", "ring-primary");
  });

  // Inside figure containers, strip any leftover interactive buttons/menus/resize grips
  root.querySelectorAll<HTMLElement>(FIGURE_ALL_SELECTOR).forEach((fig) => {
    fig.querySelectorAll("button, [role='toolbar'], .absolute.-top-11, .w-56").forEach((btn) => btn.remove());
    fig.querySelectorAll<HTMLElement>("*").forEach((child) => {
      const cls = typeof child.className === "string" ? child.className : "";
      if (
        cls.includes("cursor-nwse-resize") ||
        cls.includes("cursor-nesw-resize") ||
        cls.includes("cursor-ew-resize") ||
        cls.includes("cursor-ns-resize") ||
        cls.includes("cursor-grab")
      ) {
        child.remove();
      }
    });
  });

  // Decouple hydration mount classes on clones so MutationObservers ignore exported trees
  FIGURE_MOUNT_CLASSES.forEach((cls) => {
    root.querySelectorAll(`.${cls}`).forEach((el) => {
      el.classList.remove(cls);
      el.setAttribute(`data-exported-${cls}`, "true");
    });
  });
}

function isDarkInheritedDefaultWhite(el: HTMLElement, rgb: string): boolean {
  if (typeof document === "undefined") return false;
  if (!document.documentElement.classList.contains("dark")) return false;
  if (el.style.color) return false;
  return rgb === "rgb(255, 255, 255)" || rgb === "rgba(255, 255, 255, 1)";
}

/**
 * Stamps live computed style metadata (`data-docx-*`) onto cloned nodes
 * so Tailwind utility styling transfers faithfully to Word OOXML.
 */
function stampComputedMetadataForDocx(liveRoot: HTMLElement, cloneRoot: HTMLElement): void {
  if (typeof window === "undefined") return;

  const zoomScale = getZoomScale(liveRoot) || 1;
  const liveAll = Array.from(liveRoot.querySelectorAll<HTMLElement>("*"));
  const cloneAll = Array.from(cloneRoot.querySelectorAll<HTMLElement>("*"));
  const count = Math.min(liveAll.length, cloneAll.length);

  for (let i = 0; i < count; i++) {
    const liveEl = liveAll[i];
    const cloneEl = cloneAll[i];
    if (liveEl.tagName !== cloneEl.tagName) continue;
    if (
      liveEl.matches(
        '.page-break, [data-page-break], .column-break, [data-column-break], [data-editor-ui="true"], .page-placeholder, [data-placeholder="true"], [data-table-control]'
      ) ||
      liveEl.closest('[data-editor-ui="true"]')
    ) {
      continue;
    }

    const tag = liveEl.tagName.toLowerCase();
    const cs = window.getComputedStyle(liveEl);

    if (tag === "table") {
      const rect = liveEl.getBoundingClientRect();
      if (rect.width > 0) {
        cloneEl.setAttribute("data-docx-table-width", String(Math.round(rect.width / zoomScale)));
      }
      if (cs.marginTop) cloneEl.setAttribute("data-docx-margin-top", cs.marginTop);
      if (cs.marginBottom) cloneEl.setAttribute("data-docx-margin-bottom", cs.marginBottom);
      const cells = liveEl.querySelectorAll("td, th");
      if (cells.length > 0) {
        const firstCellCs = window.getComputedStyle(cells[0]);
        cloneEl.setAttribute(
          "data-docx-has-borders",
          firstCellCs.borderTopStyle !== "none" && parseFloat(firstCellCs.borderTopWidth) > 0 ? "1" : "0"
        );
      }
    } else if (tag === "tr") {
      const rect = liveEl.getBoundingClientRect();
      if (rect.height > 0) {
        cloneEl.setAttribute("data-docx-height", String(Math.round(rect.height / zoomScale)));
      }
    } else if (tag === "col") {
      const rect = liveEl.getBoundingClientRect();
      if (rect.width > 0) {
        cloneEl.setAttribute("data-docx-width", String(Math.round(rect.width / zoomScale)));
      }
    } else if (tag === "td" || tag === "th") {
      const rect = liveEl.getBoundingClientRect();
      if (rect.width > 0) {
        cloneEl.setAttribute("data-docx-width", String(Math.round(rect.width / zoomScale)));
      }
      if (rect.height > 0) {
        cloneEl.setAttribute("data-docx-height", String(Math.round(rect.height / zoomScale)));
      }
      cloneEl.setAttribute("data-docx-bdr-top", `${cs.borderTopWidth}|${cs.borderTopStyle}|${cs.borderTopColor}`);
      cloneEl.setAttribute("data-docx-bdr-right", `${cs.borderRightWidth}|${cs.borderRightStyle}|${cs.borderRightColor}`);
      cloneEl.setAttribute("data-docx-bdr-bottom", `${cs.borderBottomWidth}|${cs.borderBottomStyle}|${cs.borderBottomColor}`);
      cloneEl.setAttribute("data-docx-bdr-left", `${cs.borderLeftWidth}|${cs.borderLeftStyle}|${cs.borderLeftColor}`);
      if (cs.paddingTop) cloneEl.setAttribute("data-docx-pad-top", cs.paddingTop);
      if (cs.paddingRight) cloneEl.setAttribute("data-docx-pad-right", cs.paddingRight);
      if (cs.paddingBottom) cloneEl.setAttribute("data-docx-pad-bottom", cs.paddingBottom);
      if (cs.paddingLeft) cloneEl.setAttribute("data-docx-pad-left", cs.paddingLeft);
      if (cs.backgroundColor && cs.backgroundColor !== "rgba(0, 0, 0, 0)" && cs.backgroundColor !== "transparent") {
        cloneEl.setAttribute("data-docx-bg", cs.backgroundColor);
      }
      if (cs.textAlign) cloneEl.setAttribute("data-docx-align", cs.textAlign);
      if (cs.verticalAlign) cloneEl.setAttribute("data-docx-valign", cs.verticalAlign);
      if (cs.fontWeight) cloneEl.setAttribute("data-docx-weight", cs.fontWeight);
      if (cs.fontSize) cloneEl.setAttribute("data-docx-font-size", cs.fontSize);
      if (cs.fontFamily) cloneEl.setAttribute("data-docx-font-family", cs.fontFamily);
      if (cs.color && !isDarkInheritedDefaultWhite(liveEl, cs.color)) {
        cloneEl.setAttribute("data-docx-color", cs.color);
      }
    } else if (tag === "figure") {
      const rect = liveEl.getBoundingClientRect();
      if (rect.width > 0) cloneEl.setAttribute("data-docx-width", String(Math.round(rect.width / zoomScale)));
      if (rect.height > 0) cloneEl.setAttribute("data-docx-height", String(Math.round(rect.height / zoomScale)));
      if (cs.marginTop) cloneEl.setAttribute("data-docx-margin-top", cs.marginTop);
      if (cs.marginBottom) cloneEl.setAttribute("data-docx-margin-bottom", cs.marginBottom);
    } else if (tag === "ul" || tag === "ol") {
      if (cs.marginTop) cloneEl.setAttribute("data-docx-margin-top", cs.marginTop);
      if (cs.marginBottom) cloneEl.setAttribute("data-docx-margin-bottom", cs.marginBottom);
      if (cs.paddingLeft) cloneEl.setAttribute("data-docx-padding-left", cs.paddingLeft);
      if (cs.marginLeft) cloneEl.setAttribute("data-docx-margin-left", cs.marginLeft);
    } else if (
      tag === "p" ||
      tag === "h1" ||
      tag === "h2" ||
      tag === "h3" ||
      tag === "h4" ||
      tag === "h5" ||
      tag === "h6" ||
      tag === "blockquote" ||
      tag === "pre" ||
      tag === "li" ||
      tag === "figcaption" ||
      (tag === "div" &&
        !liveEl.closest(
          ".editor-smartart-figure, .editor-chart-figure, .editor-shape-figure, .editor-icon-figure, .editor-picture-figure, [data-editor-ui='true']"
        ))
    ) {
      const isMultiBlockDivWrapper =
        tag === "div" &&
        Array.from(liveEl.children).some((c) =>
          ["p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "table", "figure", "blockquote"].includes(
            c.tagName.toLowerCase()
          )
        );
      const isInsideHf = Boolean(liveEl.closest("[data-hf-type]"));

      if (!isMultiBlockDivWrapper) {
        if (cs.fontSize) cloneEl.setAttribute("data-docx-font-size", cs.fontSize);
        if (cs.fontFamily) cloneEl.setAttribute("data-docx-font-family", cs.fontFamily);
        if (cs.fontWeight) cloneEl.setAttribute("data-docx-weight", cs.fontWeight);
        if (cs.color && !isDarkInheritedDefaultWhite(liveEl, cs.color)) {
          cloneEl.setAttribute("data-docx-color", cs.color);
        }
        if (cs.backgroundColor && cs.backgroundColor !== "rgba(0, 0, 0, 0)" && cs.backgroundColor !== "transparent") {
          cloneEl.setAttribute("data-docx-bg", cs.backgroundColor);
        }
        if (cs.textAlign) cloneEl.setAttribute("data-docx-align", cs.textAlign);

        // Preserve proportional unitless line-height (e.g. 1.15, 1.35, 1.5, 2) separately from physical lengths (px/pt)
        const inlineLh = (liveEl.style.lineHeight || "").trim();
        if (inlineLh && inlineLh.toLowerCase() !== "normal") {
          cloneEl.setAttribute("data-docx-line-height", inlineLh);
        } else if (cs.lineHeight && cs.lineHeight !== "normal") {
          const fsPx = parseFloat(cs.fontSize);
          const lhPx = parseFloat(cs.lineHeight);
          if (Number.isFinite(fsPx) && fsPx > 0 && Number.isFinite(lhPx) && lhPx > 0) {
            const ratio = Math.round((lhPx / fsPx) * 100) / 100;
            cloneEl.setAttribute("data-docx-line-height", String(ratio));
          }
        }
      }

      if (!isInsideHf) {
        if (cs.marginTop) cloneEl.setAttribute("data-docx-margin-top", cs.marginTop);
        if (cs.marginBottom) cloneEl.setAttribute("data-docx-margin-bottom", cs.marginBottom);
      } else {
        if (liveEl.style.marginTop) cloneEl.setAttribute("data-docx-margin-top", liveEl.style.marginTop);
        if (liveEl.style.marginBottom) cloneEl.setAttribute("data-docx-margin-bottom", liveEl.style.marginBottom);
      }

      if (cs.marginLeft && cs.marginLeft !== "0px") {
        cloneEl.setAttribute("data-docx-margin-left", cs.marginLeft);
      } else if (liveEl.style.paddingLeft && liveEl.style.paddingLeft !== "0px") {
        cloneEl.setAttribute("data-docx-margin-left", liveEl.style.paddingLeft);
      }
      if (cs.marginRight && cs.marginRight !== "0px") {
        cloneEl.setAttribute("data-docx-margin-right", cs.marginRight);
      }
      if (cs.textIndent && cs.textIndent !== "0px") {
        cloneEl.setAttribute("data-docx-text-indent", cs.textIndent);
      }
      if (cs.borderTopStyle !== "none" && parseFloat(cs.borderTopWidth) > 0) {
        cloneEl.setAttribute("data-docx-bdr-top", `${cs.borderTopWidth}|${cs.borderTopStyle}|${cs.borderTopColor}`);
      }
      if (cs.borderRightStyle !== "none" && parseFloat(cs.borderRightWidth) > 0) {
        cloneEl.setAttribute("data-docx-bdr-right", `${cs.borderRightWidth}|${cs.borderRightStyle}|${cs.borderRightColor}`);
      }
      if (cs.borderBottomStyle !== "none" && parseFloat(cs.borderBottomWidth) > 0) {
        cloneEl.setAttribute("data-docx-bdr-bottom", `${cs.borderBottomWidth}|${cs.borderBottomStyle}|${cs.borderBottomColor}`);
      }
      if (cs.borderLeftStyle !== "none" && parseFloat(cs.borderLeftWidth) > 0) {
        cloneEl.setAttribute("data-docx-bdr-left", `${cs.borderLeftWidth}|${cs.borderLeftStyle}|${cs.borderLeftColor}`);
      }
    } else if (tag === "span" || tag === "a" || tag === "strong" || tag === "b" || tag === "em" || tag === "i" || tag === "u" || tag === "s") {
      if (liveEl.style.fontSize || cs.fontSize) {
        cloneEl.setAttribute("data-docx-font-size", liveEl.style.fontSize || cs.fontSize);
      }
      if (liveEl.style.fontFamily) {
        cloneEl.setAttribute("data-docx-font-family", liveEl.style.fontFamily);
      }
      if (liveEl.style.color || (cs.color && !isDarkInheritedDefaultWhite(liveEl, cs.color))) {
        cloneEl.setAttribute("data-docx-color", liveEl.style.color || cs.color);
      }
      if (liveEl.style.backgroundColor) {
        cloneEl.setAttribute("data-docx-bg", liveEl.style.backgroundColor);
      }
    } else if (tag === "img") {
      const rect = liveEl.getBoundingClientRect();
      if (rect.width > 0) cloneEl.setAttribute("data-docx-width", String(Math.round(rect.width / zoomScale)));
      if (rect.height > 0) cloneEl.setAttribute("data-docx-height", String(Math.round(rect.height / zoomScale)));
    }
  }
}

/**
 * Replaces live `<input>` and `<textarea>` inside cloned elements (e.g. chart titles, SmartArt labels)
 * with styled `<span>` elements carrying the live value.
 */
export function convertInputsToStaticSpans(liveRoot: HTMLElement, cloneRoot: HTMLElement): void {
  const liveInputs = Array.from(liveRoot.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea"));
  const cloneInputs = Array.from(cloneRoot.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea"));

  const len = Math.min(liveInputs.length, cloneInputs.length);
  for (let i = 0; i < len; i++) {
    const liveInput = liveInputs[i];
    const cloneInput = cloneInputs[i];
    if (liveInput.closest('[data-editor-ui="true"], .chart-spreadsheet-editor')) {
      cloneInput.remove();
      continue;
    }
    const val = (liveInput.value || liveInput.getAttribute("value") || "").trim();
    if (!val) {
      cloneInput.remove();
      continue;
    }

    const span = document.createElement("span");
    if (liveInput.className) {
      span.className = liveInput.className;
    }
    span.textContent = val;
    if (typeof window !== "undefined") {
      const cs = window.getComputedStyle(liveInput);
      span.style.fontFamily = cs.fontFamily;
      span.style.fontSize = cs.fontSize;
      span.style.fontWeight = cs.fontWeight;
      span.style.color = isDarkInheritedDefaultWhite(liveInput, cs.color) ? "#111827" : cs.color;
      span.style.textAlign = cs.textAlign;
      span.style.lineHeight = cs.lineHeight;
    }
    span.style.display = "block";
    span.style.width = "100%";
    span.style.textAlign = span.style.textAlign || "center";
    cloneInput.parentNode?.replaceChild(span, cloneInput);
  }
}

/**
 * Snapshots all live `<canvas>` elements inside `liveRoot` as PNG `<img>` tags in `cloneRoot`.
 */
export function replaceCanvasesWithImages(liveRoot: HTMLElement, cloneRoot: HTMLElement): void {
  const liveCanvases = Array.from(liveRoot.querySelectorAll<HTMLCanvasElement>("canvas"));
  const cloneCanvases = Array.from(cloneRoot.querySelectorAll<HTMLCanvasElement>("canvas"));

  const len = Math.min(liveCanvases.length, cloneCanvases.length);
  for (let i = 0; i < len; i++) {
    const srcCanvas = liveCanvases[i];
    const dstCanvas = cloneCanvases[i];
    try {
      const dataUrl = srcCanvas.toDataURL("image/png");
      if (!dataUrl || dataUrl === "data:,") continue;
      const rect = srcCanvas.getBoundingClientRect();
      const scale = getZoomScale(srcCanvas);
      const w = Math.max(16, Math.round((rect.width ? rect.width / scale : 0) || srcCanvas.width || 320));
      const h = Math.max(16, Math.round((rect.height ? rect.height / scale : 0) || srcCanvas.height || 200));
      const img = document.createElement("img");
      img.src = dataUrl;
      img.alt = "Chart";
      img.style.width = `${w}px`;
      img.style.height = `${h}px`;
      img.style.display = "block";
      img.style.maxWidth = "100%";
      img.setAttribute("data-docx-width", String(w));
      img.setAttribute("data-docx-height", String(h));
      dstCanvas.parentNode?.replaceChild(img, dstCanvas);
    } catch {
      // Canvas tainted or unavailable
    }
  }
}

interface ResolvedFigurePlacement {
  wrapMode: string;
  alignment: string;
  x: number;
  y: number;
  zIndex: number;
}

function extractFigurePlacementMetadata(liveFigure: HTMLElement): ResolvedFigurePlacement {
  let configObj: Record<string, any> = {};
  for (const attr of [
    "data-picture-config",
    "data-chart-config",
    "data-smartart-config",
    "data-shape-config",
    "data-icon-config",
  ]) {
    const raw = liveFigure.getAttribute(attr);
    if (raw) {
      try {
        configObj = JSON.parse(decodeURIComponent(raw));
        break;
      } catch {
        // ignore invalid json
      }
    }
  }

  // Figures inside table cells must remain inline in Word so cell grids never corrupt
  const isInsideTableCell = Boolean(liveFigure.closest("td, th"));
  const cs = typeof window !== "undefined" ? window.getComputedStyle(liveFigure) : null;

  let wrapMode =
    liveFigure.getAttribute("data-wrap-mode") ||
    liveFigure.getAttribute("data-chart-wrap") ||
    configObj.wrapMode ||
    "";

  if (!wrapMode) {
    if (liveFigure.style.position === "absolute" || cs?.position === "absolute") {
      const zVal = parseInt(liveFigure.style.zIndex || cs?.zIndex || "10", 10);
      wrapMode = zVal < 0 || zVal === 0 || zVal === 1 ? "behind" : "inFront";
    } else if (liveFigure.style.float === "left" || liveFigure.style.float === "right") {
      wrapMode = "square";
    } else {
      wrapMode = "inline";
    }
  }
  if (isInsideTableCell) {
    wrapMode = "inline";
  }

  let alignment =
    liveFigure.getAttribute("data-wrap-align") ||
    configObj.alignment ||
    "";
  if (!alignment) {
    if (liveFigure.style.float === "right" || cs?.float === "right") alignment = "right";
    else if (liveFigure.style.float === "left" || cs?.float === "left") alignment = "left";
    else if (liveFigure.style.marginLeft === "auto" && liveFigure.style.marginRight === "auto") alignment = "center";
    else if (liveFigure.style.marginLeft === "auto") alignment = "right";
    else alignment = "left";
  }

  const zRaw =
    liveFigure.getAttribute("data-z-index") ||
    (configObj.zIndex !== undefined ? String(configObj.zIndex) : "") ||
    liveFigure.style.zIndex ||
    cs?.zIndex ||
    "";
  let zIndex = parseInt(zRaw, 10);
  if (Number.isNaN(zIndex)) {
    zIndex = wrapMode === "behind" ? -1 : wrapMode === "inFront" ? 25 : 10;
  }

  // Coordinates: absolute wrap modes (behind/inFront) use page-relative bounds when mounted inside section
  let x = Number(configObj.x ?? configObj.position?.x ?? parseFloat(liveFigure.style.left || "0")) || 0;
  let y = Number(configObj.y ?? configObj.position?.y ?? parseFloat(liveFigure.style.top || "0")) || 0;

  if ((wrapMode === "behind" || wrapMode === "inFront") && typeof window !== "undefined") {
    const sec = liveFigure.closest("section[data-page-id]") as HTMLElement | null;
    if (sec) {
      const scale = getZoomScale(liveFigure);
      const figRect = liveFigure.getBoundingClientRect();
      const secRect = sec.getBoundingClientRect();
      if (figRect.width > 0 && secRect.width > 0) {
        x = Math.max(0, Math.round((figRect.left - secRect.left) / scale));
        y = Math.max(0, Math.round((figRect.top - secRect.top) / scale));
      }
    }
  } else {
    const tMatch = (liveFigure.style.transform || "").match(/translate\(\s*([+-]?\d*\.?\d+)px\s*,\s*([+-]?\d*\.?\d+)px/i);
    if (tMatch) {
      x = parseFloat(tMatch[1]) || x;
      y = parseFloat(tMatch[2]) || y;
    }
  }

  return { wrapMode, alignment, x, y, zIndex };
}

/**
 * Fallback helper when foreignObject rasterization returns null for a figure mount.
 */
async function fallbackRasterizeFigureMount(
  liveMount: HTMLElement,
  cloneMount: HTMLElement,
  liveFigure: HTMLElement
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  // 1) Try <img> picture directly
  const liveImg = liveMount.querySelector<HTMLImageElement>("img");
  const cloneImg = cloneMount.querySelector<HTMLImageElement>("img");
  if (liveImg) {
    const res = await resolveImageToPngDataUrl(liveImg, cloneImg || undefined);
    if (res) return res;
  }

  // 2) Try primary <svg> inside figure mount (with wrapper rotation/flip/opacity/shadow)
  const liveSvg = liveMount.querySelector<SVGSVGElement>("svg");
  if (liveSvg) {
    const rect = liveFigure.getBoundingClientRect();
    const wrapperEl = (liveSvg.parentElement?.closest<HTMLElement>("[style*='transform'], [style*='rotate']") || liveMount) as HTMLElement;
    const cs = typeof window !== "undefined" ? window.getComputedStyle(wrapperEl) : null;
    const tCss = (wrapperEl.style.transform || cs?.transform || "").toLowerCase();
    return rasterizeSvgElementToPng(liveSvg, rect.width || 320, rect.height || 200, {
      rotateDeg: getElementRotationDeg(wrapperEl),
      flipH: tCss.includes("scalex(-1)"),
      flipV: tCss.includes("scaley(-1)"),
      opacity: cs ? parseFloat(cs.opacity) : 1,
      hasShadow: Boolean(cs && ((cs.boxShadow && cs.boxShadow !== "none") || (cs.filter && cs.filter !== "none"))),
    });
  }

  return null;
}

async function prepareCloneForDocxExport(liveEl: HTMLElement): Promise<string> {
  const clone = liveEl.cloneNode(true) as HTMLElement;

  // 1) Stamp computed styles BEFORE mutating clone DOM structure
  stampComputedMetadataForDocx(liveEl, clone);

  // 2) Collect ALL live-to-clone figure AND standalone element pairs BEFORE mutating clone DOM structure
  const standaloneSvgs: Array<{ liveSvg: SVGSVGElement; cloneSvg: SVGSVGElement }> = [];
  {
    const liveSvgs = Array.from(liveEl.querySelectorAll<SVGSVGElement>("svg"));
    const cloneSvgs = Array.from(clone.querySelectorAll<SVGSVGElement>("svg"));
    for (let i = 0; i < Math.min(liveSvgs.length, cloneSvgs.length); i++) {
      const ls = liveSvgs[i];
      const cs = cloneSvgs[i];
      if (ls.closest('[data-editor-ui="true"], button, .resize-handle, .rotate-handle') || ls.closest(FIGURE_ALL_SELECTOR)) {
        continue;
      }
      standaloneSvgs.push({ liveSvg: ls, cloneSvg: cs });
    }
  }
  const standaloneImgs: Array<{ liveImg: HTMLImageElement; cloneImg: HTMLImageElement }> = [];
  {
    const liveImgs = Array.from(liveEl.querySelectorAll<HTMLImageElement>("img"));
    const cloneImgs = Array.from(clone.querySelectorAll<HTMLImageElement>("img"));
    for (let i = 0; i < Math.min(liveImgs.length, cloneImgs.length); i++) {
      const li = liveImgs[i];
      const ci = cloneImgs[i];
      if (li.closest('[data-editor-ui="true"], button') || li.closest(FIGURE_ALL_SELECTOR)) {
        continue;
      }
      standaloneImgs.push({ liveImg: li, cloneImg: ci });
    }
  }
  const standaloneInputPairs: Array<{ liveInput: HTMLInputElement | HTMLTextAreaElement; cloneInput: HTMLInputElement | HTMLTextAreaElement }> = [];
  {
    const liveInputs = Array.from(liveEl.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea"));
    const cloneInputs = Array.from(clone.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea"));
    for (let i = 0; i < Math.min(liveInputs.length, cloneInputs.length); i++) {
      if (liveInputs[i].closest(FIGURE_ALL_SELECTOR)) continue;
      standaloneInputPairs.push({ liveInput: liveInputs[i], cloneInput: cloneInputs[i] });
    }
  }
  const standaloneCanvasPairs: Array<{ srcCanvas: HTMLCanvasElement; dstCanvas: HTMLCanvasElement }> = [];
  {
    const liveCanvases = Array.from(liveEl.querySelectorAll<HTMLCanvasElement>("canvas"));
    const cloneCanvases = Array.from(clone.querySelectorAll<HTMLCanvasElement>("canvas"));
    for (let i = 0; i < Math.min(liveCanvases.length, cloneCanvases.length); i++) {
      if (liveCanvases[i].closest(FIGURE_ALL_SELECTOR)) continue;
      standaloneCanvasPairs.push({ srcCanvas: liveCanvases[i], dstCanvas: cloneCanvases[i] });
    }
  }

  const liveFigures = Array.from(liveEl.querySelectorAll<HTMLElement>(FIGURE_ALL_SELECTOR));
  const cloneFigures = Array.from(clone.querySelectorAll<HTMLElement>(FIGURE_ALL_SELECTOR));
  const figureTasks: Array<{ liveFig: HTMLElement; cloneFig: HTMLElement; mountSelector: string }> = [];

  for (let i = 0; i < Math.min(liveFigures.length, cloneFigures.length); i++) {
    const lf = liveFigures[i];
    const cf = cloneFigures[i];
    if (lf.closest('[data-editor-ui="true"]')) continue;
    const mountSelector =
      ".editor-smartart-mount, .editor-chart-mount, .editor-shape-mount, .editor-icon-mount, .editor-picture-mount";
    if (lf.querySelector(mountSelector)) {
      figureTasks.push({ liveFig: lf, cloneFig: cf, mountSelector });
    }
  }

  // Rasterize each whole figure mount (Pictures, SmartArt, Charts, Shapes, Icons) to ONE crisp 2x PNG
  await Promise.all(
    figureTasks.map(async ({ liveFig, cloneFig, mountSelector }) => {
      const liveMount = liveFig.querySelector<HTMLElement>(mountSelector);
      const cloneMount = cloneFig.querySelector<HTMLElement>(mountSelector);
      if (!liveMount || !cloneMount) return;

      const placement = extractFigurePlacementMetadata(liveFig);
      cloneFig.setAttribute("data-docx-rasterized", "true");
      cloneFig.setAttribute("data-wrap-mode", placement.wrapMode);
      cloneFig.setAttribute("data-wrap-align", placement.alignment);
      cloneFig.setAttribute("data-docx-x", String(placement.x));
      cloneFig.setAttribute("data-docx-y", String(placement.y));
      cloneFig.setAttribute("data-docx-zindex", String(placement.zIndex));

      let png = await rasterizeMountViaForeignObject(liveMount);
      if (!png) {
        png = await fallbackRasterizeFigureMount(liveMount, cloneMount, liveFig);
      }

      if (png) {
        const physicalBox = measureVisibleContentBox(liveMount);
        const img = document.createElement("img");
        img.src = png.dataUrl;
        img.alt = liveFig.getAttribute("aria-label") || liveFig.getAttribute("data-shape-type") || "Figure";
        img.width = physicalBox.width;
        img.height = physicalBox.height;
        img.style.width = `${physicalBox.width}px`;
        img.style.height = `${physicalBox.height}px`;
        img.style.display = "block";
        img.style.maxWidth = "100%";
        img.setAttribute("data-docx-width", String(physicalBox.width));
        img.setAttribute("data-docx-height", String(physicalBox.height));

        cloneMount.innerHTML = "";
        cloneMount.appendChild(img);

        // Clear rotation/crop configs so Word OOXML never applies rotation or crop a second time
        cloneFig.style.transform = "";
        cloneFig.removeAttribute("data-picture-config");
        cloneFig.removeAttribute("data-shape-config");
        cloneFig.removeAttribute("data-icon-config");
        cloneFig.removeAttribute("data-chart-config");
        cloneFig.removeAttribute("data-smartart-config");
      }
    })
  );

  // 3) Convert pre-paired standalone inputs & canvases cleanly
  for (const { liveInput, cloneInput } of standaloneInputPairs) {
    if (!clone.contains(cloneInput)) continue;
    if (liveInput.closest('[data-editor-ui="true"], .chart-spreadsheet-editor')) {
      cloneInput.remove();
      continue;
    }
    const val = (liveInput.value || liveInput.getAttribute("value") || "").trim();
    if (!val) {
      cloneInput.remove();
      continue;
    }
    const span = document.createElement("span");
    if (liveInput.className) span.className = liveInput.className;
    span.textContent = val;
    if (typeof window !== "undefined") {
      const cs = window.getComputedStyle(liveInput);
      span.style.fontFamily = cs.fontFamily;
      span.style.fontSize = cs.fontSize;
      span.style.fontWeight = cs.fontWeight;
      span.style.color = isDarkInheritedDefaultWhite(liveInput, cs.color) ? "#111827" : cs.color;
      span.style.textAlign = cs.textAlign;
      span.style.lineHeight = cs.lineHeight;
    }
    span.style.display = "block";
    span.style.width = "100%";
    span.style.textAlign = span.style.textAlign || "center";
    cloneInput.parentNode?.replaceChild(span, cloneInput);
  }
  for (const { srcCanvas, dstCanvas } of standaloneCanvasPairs) {
    if (!clone.contains(dstCanvas)) continue;
    try {
      const dataUrl = srcCanvas.toDataURL("image/png");
      if (!dataUrl || dataUrl === "data:,") continue;
      const rect = srcCanvas.getBoundingClientRect();
      const scale = getZoomScale(srcCanvas);
      const w = Math.max(16, Math.round((rect.width ? rect.width / scale : 0) || srcCanvas.width || 320));
      const h = Math.max(16, Math.round((rect.height ? rect.height / scale : 0) || srcCanvas.height || 200));
      const img = document.createElement("img");
      img.src = dataUrl;
      img.alt = "Chart";
      img.style.width = `${w}px`;
      img.style.height = `${h}px`;
      img.style.display = "block";
      img.style.maxWidth = "100%";
      img.setAttribute("data-docx-width", String(w));
      img.setAttribute("data-docx-height", String(h));
      dstCanvas.parentNode?.replaceChild(img, dstCanvas);
    } catch {
      // Canvas tainted or unavailable
    }
  }
  stripEditorChromeFromClone(clone);

  await Promise.all(
    standaloneSvgs.map(async ({ liveSvg, cloneSvg }) => {
      if (!clone.contains(cloneSvg)) return;
      if (cloneSvg.closest("[data-docx-rasterized='true']")) return;
      const rect = liveSvg.getBoundingClientRect();
      const png = await rasterizeSvgElementToPng(liveSvg, rect.width || 240, rect.height || 160);
      if (!png) return;

      const img = document.createElement("img");
      img.src = png.dataUrl;
      img.alt = "Graphic";
      img.style.width = `${png.width}px`;
      img.style.height = `${png.height}px`;
      img.style.display = "block";
      img.style.maxWidth = "100%";
      img.setAttribute("data-docx-width", String(png.width));
      img.setAttribute("data-docx-height", String(png.height));
      cloneSvg.parentNode?.replaceChild(img, cloneSvg);
    })
  );

  await Promise.all(
    standaloneImgs.map(async ({ liveImg, cloneImg }) => {
      if (!clone.contains(cloneImg)) return;
      if (cloneImg.closest("[data-docx-rasterized='true']")) return;
      const resolved = await resolveImageToPngDataUrl(liveImg, cloneImg);
      if (resolved) {
        cloneImg.setAttribute("src", resolved.dataUrl);
        cloneImg.style.width = `${resolved.width}px`;
        cloneImg.style.height = `${resolved.height}px`;
        cloneImg.setAttribute("data-docx-width", String(resolved.width));
        cloneImg.setAttribute("data-docx-height", String(resolved.height));
      }
    })
  );

  return clone.innerHTML;
}

async function bakeWatermarkImageForDocx(
  wm: NonNullable<SectionModel["watermark"]>
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  if (!wm.image || typeof document === "undefined") return null;
  try {
    let resolvedSrc = wm.image;
    if (!resolvedSrc.startsWith("data:image/")) {
      const resp = await fetch(resolvedSrc);
      if (!resp.ok) return null;
      resolvedSrc = await blobToDataUrl(await resp.blob());
    }
    const img = await loadImage(resolvedSrc, 4000);
    if (!img) return null;
    const rawScale = wm.scale === "auto" || !wm.scale ? 1 : Math.max(0.1, Number(wm.scale) / 100 || 1);
    const maxDim = Math.round(420 * rawScale);
    const aspect = (img.naturalHeight || 300) / Math.max(1, img.naturalWidth || 400);
    const baseW = Math.min(620, maxDim);
    const baseH = Math.max(40, Math.round(baseW * aspect));
    const rotateDeg =
      typeof wm.rotation === "number"
        ? wm.rotation
        : wm.rotation === "horizontal"
          ? 0
          : -45;
    return drawImageToPngDataUrl(img, baseW, baseH, {
      rotateDeg,
      opacity: wm.opacity ?? 0.15,
    });
  } catch {
    return null;
  }
}

async function resolveStoredHtmlFragmentImages(html: string): Promise<string> {
  if (!html || !html.includes("<img") || typeof DOMParser === "undefined") return html;
  try {
    const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
    const root = doc.body.firstElementChild as HTMLElement | null;
    if (!root) return html;
    const imgs = Array.from(root.querySelectorAll<HTMLImageElement>("img"));
    await Promise.all(
      imgs.map(async (img) => {
        const src = img.getAttribute("src") || "";
        if (!src || /^data:image\/(png|jpeg|jpg|gif);base64,/i.test(src)) return;
        try {
          const resp = await fetch(src);
          if (resp.ok) {
            const b64 = await blobToDataUrl(await resp.blob());
            img.setAttribute("src", b64);
          }
        } catch {
          // ignore unreachable external url
        }
      })
    );
    stripEditorChromeFromClone(root);
    return root.innerHTML;
  } catch {
    return html;
  }
}

/**
 * Captures actively edited headers/footers and prepares watermark & stored header/footer media for export.
 */
async function mergeLiveHeadersAndFooters(
  sections: SectionModel[],
  pages: PageModel[],
  forDocx: boolean
): Promise<SectionModel[]> {
  const updated = sections.map((sec) => ({
    ...sec,
    columns: sec.columns ?? sec.columnsConfig,
    paperSize: sec.paperSize ?? sec.paperSizeConfig,
    pageBorders: sec.pageBorders ?? sec.pageBordersConfig,
  }));

  if (typeof document !== "undefined") {
    // Only capture live active editable header/footer elements (so static page-number pills are never baked in)
    const activeHfEditables = Array.from(
      document.querySelectorAll<HTMLElement>('[data-hf-type][contenteditable="true"]')
    );

    await Promise.all(
      activeHfEditables.map(async (editable) => {
        const kind = editable.getAttribute("data-hf-type");
        if (kind !== "header" && kind !== "footer") return;

        const sectionEl = editable.closest("section[data-page-id]") as HTMLElement | null;
        const pageId =
          editable.getAttribute("data-page-id") ||
          sectionEl?.getAttribute("data-page-id") ||
          "";
        const pageIndex = Math.max(
          0,
          pages.findIndex((p) => p.id === pageId)
        );
        const pageObj = pages[pageIndex];
        const secId =
          pageObj?.sectionId || sectionEl?.getAttribute("data-section-id") || updated[0]?.id;

        let rootIdx = updated.findIndex((s) => s.id === secId);
        if (rootIdx < 0) rootIdx = 0;
        while (rootIdx > 0 && updated[rootIdx].linkToPrevious) {
          rootIdx--;
        }
        const linkedIndices = new Set<number>([rootIdx]);
        for (let i = rootIdx + 1; i < updated.length; i++) {
          if (updated[i].linkToPrevious) linkedIndices.add(i);
          else break;
        }

        let html = "";
        if (forDocx) {
          html = await prepareCloneForDocxExport(editable);
        } else {
          const clone = editable.cloneNode(true) as HTMLElement;
          convertInputsToStaticSpans(editable, clone);
          replaceCanvasesWithImages(editable, clone);
          stripEditorChromeFromClone(clone);
          html = clone.innerHTML;
        }

        const primarySec = updated.find((s) => s.id === secId) || updated[rootIdx];
        const secPages = pages.filter((p) => p.sectionId === secId);
        const isFirstPage =
          ((secPages[0]?.id === pageId) || pageIndex === 0) && Boolean(primarySec?.differentFirstPage);
        const isEvenPage = ((pageIndex + 1) % 2 === 0) && Boolean(primarySec?.differentOddEven);

        linkedIndices.forEach((idx) => {
          const targetSec = updated[idx];
          if (!targetSec) return;
          if (kind === "header") {
            if (isFirstPage) {
              targetSec.firstHeader = html;
              targetSec.firstHeaderHtml = html;
            } else if (isEvenPage) {
              targetSec.evenHeader = html;
              targetSec.evenHeaderHtml = html;
            } else {
              targetSec.header = html;
              targetSec.headerHtml = html;
            }
          } else {
            if (isFirstPage) {
              targetSec.firstFooter = html;
              targetSec.firstFooterHtml = html;
            } else if (isEvenPage) {
              targetSec.evenFooter = html;
              targetSec.evenFooterHtml = html;
            } else {
              targetSec.footer = html;
              targetSec.footerHtml = html;
            }
          }
        });
      })
    );
  }

  if (forDocx) {
    await Promise.all(
      updated.map(async (sec) => {
        if (sec.watermark?.image) {
          const baked = await bakeWatermarkImageForDocx(sec.watermark);
          if (baked) {
            sec.watermark = {
              ...sec.watermark,
              image: baked.dataUrl,
              opacity: 1,
              rotation: 0,
              scale: `${baked.width}x${baked.height}`,
            };
          }
        }
        for (const key of [
          "headerHtml",
          "footerHtml",
          "firstHeaderHtml",
          "firstFooterHtml",
          "evenHeaderHtml",
          "evenFooterHtml",
        ] as const) {
          const val = sec[key];
          if (val) {
            sec[key] = await resolveStoredHtmlFragmentImages(val);
          }
        }
      })
    );
  }

  return updated;
}

/**
 * Single source of truth that collects live workspace content across ALL pages,
 * cleans editor chrome, converts live figures/charts/SmartArt/shapes/icons/canvases/images when requested,
 * and returns a fresh DocumentModel snapshot ready for DOCX/HTML/PDF export.
 */
export async function collectLiveDocumentSnapshot(
  model: DocumentModel,
  options: SnapshotOptions = { forDocx: true }
): Promise<DocumentModel> {
  const updatedPageHtml: Record<string, string> = { ...(model.pageHtml || {}) };

  const pages: PageModel[] =
    model.pages && model.pages.length > 0
      ? model.pages
      : [{ id: "p1", sectionId: model.sections?.[0]?.id || "s1" }];

  const baseSections: SectionModel[] =
    model.sections && model.sections.length > 0 ? model.sections : [{ ...DEFAULT_SECTION }];

  const sections = await mergeLiveHeadersAndFooters(baseSections, pages, Boolean(options.forDocx));

  await Promise.all(
    pages.map(async (p) => {
      const liveEl = findLivePageContentElement(p.id);
      if (!liveEl) return;

      if (options.forDocx) {
        updatedPageHtml[p.id] = await prepareCloneForDocxExport(liveEl);
      } else {
        const clone = liveEl.cloneNode(true) as HTMLElement;
        convertInputsToStaticSpans(liveEl, clone);
        replaceCanvasesWithImages(liveEl, clone);
        stripEditorChromeFromClone(clone);
        updatedPageHtml[p.id] = clone.innerHTML;
      }
    })
  );

  return {
    ...model,
    pages,
    sections,
    pageHtml: updatedPageHtml,
  };
}

/** Determines whether a CSS background color string represents a dark surface. */
export function isDarkBackgroundCss(bg?: string): boolean {
  if (!bg) return false;
  const s = bg.trim().toLowerCase();
  if (!s || s === "transparent" || s === "rgba(0, 0, 0, 0)") return false;
  let r = 255;
  let g = 255;
  let b = 255;
  if (s.startsWith("#")) {
    const h = s.slice(1);
    const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
    if (full.length >= 6) {
      r = parseInt(full.slice(0, 2), 16) || 0;
      g = parseInt(full.slice(2, 4), 16) || 0;
      b = parseInt(full.slice(4, 6), 16) || 0;
    }
  } else {
    const m = s.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
    if (m) {
      r = parseInt(m[1], 10);
      g = parseInt(m[2], 10);
      b = parseInt(m[3], 10);
    }
  }
  return 0.299 * r + 0.587 * g + 0.114 * b < 140;
}

export interface ReadOnlyPagePreviewClone {
  element: HTMLElement;
  widthPx: number;
  heightPx: number;
  pageColor: string;
}

/**
 * Clones a live editor `<section data-page-id>` into an isolated, non-editable miniature
 * preview node with live canvases, SVGs, SmartArt/inputs, watermarks, headers/footers,
 * page borders, columns, margins, and typography intact—without duplicate IDs or editor chrome.
 */
export function createReadOnlyPagePreviewClone(liveSection: HTMLElement): ReadOnlyPagePreviewClone {
  const rect = liveSection.getBoundingClientRect();
  const zoomScale =
    liveSection.offsetWidth > 0 && rect.width > 0 ? rect.width / liveSection.offsetWidth : 1;
  const widthPx =
    Number.parseFloat(liveSection.style.width) ||
    liveSection.offsetWidth ||
    Math.round(rect.width / zoomScale) ||
    DEFAULT_PAPER_SIZE.width;
  const heightPx =
    Number.parseFloat(liveSection.style.height) ||
    liveSection.offsetHeight ||
    Math.round(rect.height / zoomScale) ||
    DEFAULT_PAPER_SIZE.height;
  const pageColor = liveSection.style.backgroundColor || "#ffffff";
  const pageId = liveSection.getAttribute("data-page-id") || "";

  const clone = liveSection.cloneNode(true) as HTMLElement;
  clone.removeAttribute("data-page-id");
  if (pageId) clone.setAttribute("data-thumb-page-id", pageId);
  clone.setAttribute("aria-hidden", "true");

  clone.style.width = `${widthPx}px`;
  clone.style.minWidth = `${widthPx}px`;
  clone.style.maxWidth = `${widthPx}px`;
  clone.style.height = `${heightPx}px`;
  clone.style.minHeight = `${heightPx}px`;
  clone.style.maxHeight = `${heightPx}px`;
  clone.style.transform = "none";
  clone.style.transformOrigin = "top left";
  clone.style.position = "relative";
  clone.style.margin = "0";
  clone.style.border = "none";
  clone.style.boxShadow = "none";
  clone.style.overflow = "hidden";
  clone.style.cursor = "default";
  clone.style.pointerEvents = "none";
  clone.style.userSelect = "none";
  clone.style.backgroundColor = pageColor;

  // Snapshot live canvas charts/drawings and SVG chart dimensions before chrome removal
  replaceCanvasesWithImages(liveSection, clone);

  const liveSvgs = Array.from(liveSection.querySelectorAll<SVGSVGElement>("svg"));
  const cloneSvgs = Array.from(clone.querySelectorAll<SVGSVGElement>("svg"));
  liveSvgs.forEach((liveSvg, idx) => {
    const dstSvg = cloneSvgs[idx];
    if (!dstSvg) return;
    if (liveSvg.closest('[data-editor-ui="true"], button, .resize-handle, .rotate-handle')) return;
    const svgRect = liveSvg.getBoundingClientRect();
    if (svgRect.width > 0 && svgRect.height > 0 && liveSvg.closest(".recharts-wrapper, .editor-chart-figure")) {
      const w = Math.max(1, Math.round(svgRect.width / zoomScale));
      const h = Math.max(1, Math.round(svgRect.height / zoomScale));
      dstSvg.setAttribute("width", String(w));
      dstSvg.setAttribute("height", String(h));
      dstSvg.style.width = `${w}px`;
      dstSvg.style.height = `${h}px`;
    }
  });

  // Replace live inputs/textareas (e.g. SmartArt labels, Chart titles) with static typography spans
  convertInputsToStaticSpans(liveSection, clone);

  // Remove editor-only page badges / placeholders / toolbars and strip contenteditable + mount classes
  clone.querySelectorAll(".print\\:hidden, .absolute.-left-12, [data-no-print]").forEach((el) => el.remove());
  stripEditorChromeFromClone(clone);

  // Swap figure wrapper classes too so MutationObserver hydrators never touch thumbnail DOM
  const figureWrappers: Array<[string, string]> = [
    ["editor-chart-figure", "thumb-chart-figure"],
    ["editor-picture-figure", "thumb-picture-figure"],
    ["editor-shape-figure", "thumb-shape-figure"],
    ["editor-icon-figure", "thumb-icon-figure"],
    ["editor-smartart-figure", "thumb-smartart-figure"],
  ];
  figureWrappers.forEach(([srcCls, dstCls]) => {
    clone.querySelectorAll(`.${srcCls}, [data-exported-${srcCls}="true"]`).forEach((el) => {
      el.classList.remove(srcCls);
      el.classList.add(dstCls);
    });
  });

  // Decouple body markers & strip non-SVG element IDs to prevent duplicate IDs or query collisions
  clone.querySelectorAll<HTMLElement>("[data-editor-page]").forEach((el) => {
    const pid = el.getAttribute("data-editor-page") || pageId;
    el.removeAttribute("data-editor-page");
    el.setAttribute("data-thumb-editor-page", pid);
    el.style.pointerEvents = "none";
    el.style.userSelect = "none";
  });
  clone.querySelectorAll<Element>("[data-page-id], [tabindex]").forEach((el) => {
    el.removeAttribute("data-page-id");
    el.removeAttribute("tabindex");
  });
  clone.querySelectorAll("[id], [data-bookmark], [data-bookmark-id]").forEach((el) => {
    if (typeof SVGElement === "undefined" || !(el instanceof SVGElement)) {
      el.removeAttribute("id");
    }
    el.removeAttribute("data-bookmark");
    el.removeAttribute("data-bookmark-id");
  });

  // Neutralize interactive header/footer editing guides
  clone.querySelectorAll<HTMLElement>("[data-hf-container]").forEach((el) => {
    el.classList.remove(
      "border-b", "border-t", "border-dashed", "border-sky-500", "border-sky-400",
      "border-brand", "border-muted", "dark:border-muted", "dark:border-primary",
      "bg-sky-50/20", "dark:bg-sky-950/20", "bg-primary/20", "dark:bg-navy-950/20",
      "ring-1", "ring-sky-300/30", "ring-navy-300/40",
      "shadow-xs", "cursor-pointer", "select-text", "select-none"
    );
    el.style.border = "none";
    el.style.backgroundColor = "transparent";
    el.style.boxShadow = "none";
    el.style.outline = "none";
  });

  // Adapt default text contrast to light vs dark Page Color
  const isDarkPaper = isDarkBackgroundCss(pageColor);
  clone.setAttribute("data-paper-theme", isDarkPaper ? "dark" : "light");
  clone.querySelectorAll<HTMLElement>("[data-thumb-editor-page]").forEach((el) => {
    el.classList.remove("dark:text-white");
    el.style.color = isDarkPaper ? "#ffffff" : "#000000";
  });

  return {
    element: clone,
    widthPx,
    heightPx,
    pageColor,
  };
}

/**
 * Extracts structured, sanitized lines from all live pages for text/email-PDF/HTML export.
 */
export function collectAllPagesStructuredText(model?: DocumentModel): {
  title: string;
  pages: Array<{ pageNumber: number; blocks: string[] }>;
} {
  const title = (model?.title || "Document").trim() || "Document";
  const pageIds =
    model?.pages && model.pages.length > 0
      ? model.pages.map((p) => p.id)
      : getLivePageSections().map((el, i) => el.getAttribute("data-page-id") || `p${i + 1}`);

  const seenIds = pageIds.length > 0 ? pageIds : ["p1"];
  const pages: Array<{ pageNumber: number; blocks: string[] }> = [];

  seenIds.forEach((pid, idx) => {
    const liveEl = findLivePageContentElement(pid);
    if (!liveEl) {
      const fallbackHtml = model?.pageHtml?.[pid];
      if (fallbackHtml && typeof DOMParser !== "undefined") {
        const doc = new DOMParser().parseFromString(`<div>${fallbackHtml}</div>`, "text/html");
        const text = (doc.body.textContent || "").trim();
        pages.push({
          pageNumber: idx + 1,
          blocks: text ? text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean) : [],
        });
      }
      return;
    }

    const clone = liveEl.cloneNode(true) as HTMLElement;
    convertInputsToStaticSpans(liveEl, clone);
    stripEditorChromeFromClone(clone);

    const blocks: string[] = [];
    const blockEls = clone.querySelectorAll("h1, h2, h3, h4, h5, h6, p, li, tr, blockquote, pre, figcaption");
    if (blockEls.length > 0) {
      blockEls.forEach((el) => {
        if (el.tagName.toLowerCase() === "tr") {
          const cells = Array.from(el.querySelectorAll("th, td"))
            .map((c) => (c.textContent || "").replace(/\s+/g, " ").trim())
            .filter(Boolean);
          if (cells.length > 0) blocks.push(cells.join(" | "));
          return;
        }
        if (el.tagName.toLowerCase() === "p" && el.closest("li, td, th")) return;
        const txt = (el.textContent || "").replace(/\s+/g, " ").trim();
        if (txt) blocks.push(txt);
      });
    } else {
      const raw = (clone.innerText || clone.textContent || "").trim();
      if (raw) {
        blocks.push(...raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
      }
    }

    pages.push({ pageNumber: idx + 1, blocks });
  });

  return { title, pages };
}
