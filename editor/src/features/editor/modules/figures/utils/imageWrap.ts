/**
 * --------------------------------------------------------
 * Module: Figures
 * Feature: Shared Microsoft Word Image Text Wrapping Utilities
 * Description:
 * Single source of truth for the 7 Microsoft Word text-wrapping modes
 * across uploaded images, Pictures folder images, and Figures folder images.
 * --------------------------------------------------------
 */

export type ImageWrapMode =
  | "inline"
  | "square"
  | "tight"
  | "through"
  | "topBottom"
  | "behind"
  | "inFront";

export type ImageWrapAlignment = "left" | "center" | "right";

export interface ImageWrapOption {
  mode: ImageWrapMode;
  label: string;
  shortLabel: string;
  description: string;
}

export const DEFAULT_IMAGE_WRAP_MODE: ImageWrapMode = "inline";

export const IMAGE_WRAP_OPTIONS: ImageWrapOption[] = [
  {
    mode: "inline",
    label: "In Line with Text",
    shortLabel: "In Line",
    description: "Treats the image like a text character inside the line",
  },
  {
    mode: "square",
    label: "Square",
    shortLabel: "Square",
    description: "Text wraps around the rectangular boundary of the image",
  },
  {
    mode: "tight",
    label: "Tight",
    shortLabel: "Tight",
    description: "Text wraps closely around the contours of the image",
  },
  {
    mode: "through",
    label: "Through",
    shortLabel: "Through",
    description: "Text flows right up to and around open image contours",
  },
  {
    mode: "topBottom",
    label: "Top and Bottom",
    shortLabel: "Top & Bottom",
    description: "Text appears above and below the image, never beside it",
  },
  {
    mode: "behind",
    label: "Behind Text",
    shortLabel: "Behind Text",
    description: "Places the image behind editable document text",
  },
  {
    mode: "inFront",
    label: "In Front of Text",
    shortLabel: "In Front",
    description: "Floats the image freely in front of document text",
  },
];

export const IMAGE_WRAP_MODE_LABELS: Record<ImageWrapMode, string> = {
  inline: "In Line with Text",
  square: "Square",
  tight: "Tight",
  through: "Through",
  topBottom: "Top and Bottom",
  behind: "Behind Text",
  inFront: "In Front of Text",
};

const VALID_WRAP_MODES = new Set<ImageWrapMode>([
  "inline",
  "square",
  "tight",
  "through",
  "topBottom",
  "behind",
  "inFront",
]);

export function normalizeImageWrapMode(
  raw?: string | null,
  fallback: ImageWrapMode = DEFAULT_IMAGE_WRAP_MODE
): ImageWrapMode {
  if (raw && VALID_WRAP_MODES.has(raw as ImageWrapMode)) {
    return raw as ImageWrapMode;
  }
  const lower = (raw || "").trim().toLowerCase();
  if (lower === "wrap") return "square";
  if (lower === "in line with text" || lower === "in-line") return "inline";
  if (lower === "top and bottom" || lower === "topandbottom") return "topBottom";
  if (lower === "behind text" || lower === "behindtext") return "behind";
  if (lower === "in front of text" || lower === "infrontoftext") return "inFront";
  return fallback;
}

export function isSideFloatWrapMode(mode: ImageWrapMode): boolean {
  return mode === "square" || mode === "tight" || mode === "through";
}

export function isAbsoluteLayerWrapMode(mode: ImageWrapMode): boolean {
  return mode === "behind" || mode === "inFront";
}

export function isInlineFlowWrapMode(mode: ImageWrapMode): boolean {
  return mode === "inline";
}

export interface ComputedImageWrapStyles {
  display: string;
  float: string;
  clear: string;
  verticalAlign: string;
  position: string;
  left: string;
  top: string;
  transform: string;
  margin: string;
  zIndex: string;
  shapeOutside: string;
  shapeMargin: string;
}

export function getImageWrapStyleProperties(options: {
  wrapMode?: ImageWrapMode;
  alignment?: ImageWrapAlignment;
  x?: number;
  y?: number;
}): ComputedImageWrapStyles {
  const wrapMode = normalizeImageWrapMode(options.wrapMode);
  const alignment = options.alignment || "left";
  const x = Number.isFinite(options.x) ? Math.round(options.x!) : 0;
  const y = Number.isFinite(options.y) ? Math.round(options.y!) : 0;

  if (wrapMode === "inline") {
    return {
      display: "inline-block",
      float: "none",
      clear: "none",
      verticalAlign: "bottom",
      position: "relative",
      left: x ? `${x}px` : "0px",
      top: y ? `${y}px` : "0px",
      transform: "none",
      margin: "2px 6px",
      zIndex: "5",
      shapeOutside: "none",
      shapeMargin: "0px",
    };
  }

  if (wrapMode === "square") {
    const side = alignment === "right" ? "right" : "left";
    return {
      display: "block",
      float: side,
      clear: "none",
      verticalAlign: "top",
      position: "relative",
      left: x ? `${x}px` : "0px",
      top: y ? `${y}px` : "0px",
      transform: "none",
      margin: side === "right" ? "4px 0 8px 14px" : "4px 14px 8px 0",
      zIndex: "10",
      shapeOutside: "none",
      shapeMargin: "0px",
    };
  }

  if (wrapMode === "tight") {
    const side = alignment === "right" ? "right" : "left";
    return {
      display: "block",
      float: side,
      clear: "none",
      verticalAlign: "top",
      position: "relative",
      left: x ? `${x}px` : "0px",
      top: y ? `${y}px` : "0px",
      transform: "none",
      margin: side === "right" ? "2px 0 6px 10px" : "2px 10px 6px 0",
      zIndex: "10",
      shapeOutside: "inset(0 round 12px)",
      shapeMargin: "6px",
    };
  }

  if (wrapMode === "through") {
    const side = alignment === "right" ? "right" : "left";
    const polygon =
      side === "right"
        ? "polygon(6% 0, 100% 0, 100% 100%, 6% 100%, 0 50%)"
        : "polygon(0 0, 94% 0, 100% 50%, 94% 100%, 0 100%)";
    return {
      display: "block",
      float: side,
      clear: "none",
      verticalAlign: "top",
      position: "relative",
      left: x ? `${x}px` : "0px",
      top: y ? `${y}px` : "0px",
      transform: "none",
      margin: side === "right" ? "2px 0 4px 8px" : "2px 8px 4px 0",
      zIndex: "10",
      shapeOutside: polygon,
      shapeMargin: "3px",
    };
  }

  if (wrapMode === "topBottom") {
    const margin =
      alignment === "left"
        ? "12px auto 12px 0"
        : alignment === "right"
          ? "12px 0 12px auto"
          : "12px auto";
    return {
      display: "block",
      float: "none",
      clear: "both",
      verticalAlign: "top",
      position: "relative",
      left: x ? `${x}px` : "0px",
      top: y ? `${y}px` : "0px",
      transform: "none",
      margin,
      zIndex: "10",
      shapeOutside: "none",
      shapeMargin: "0px",
    };
  }

  if (wrapMode === "behind") {
    return {
      display: "block",
      float: "none",
      clear: "none",
      verticalAlign: "top",
      position: "absolute",
      left: `${x}px`,
      top: `${y}px`,
      transform: "none",
      margin: "0",
      zIndex: "-1",
      shapeOutside: "none",
      shapeMargin: "0px",
    };
  }

  // inFront
  return {
    display: "block",
    float: "none",
    clear: "none",
    verticalAlign: "top",
    position: "absolute",
    left: `${x}px`,
    top: `${y}px`,
    transform: "none",
    margin: "0",
    zIndex: "25",
    shapeOutside: "none",
    shapeMargin: "0px",
  };
}

export function buildImageWrapStyleString(options: {
  wrapMode?: ImageWrapMode;
  alignment?: ImageWrapAlignment;
  width: number;
  x?: number;
  y?: number;
}): string {
  const s = getImageWrapStyleProperties(options);
  const parts = [
    `width: ${options.width}px`,
    "max-width: 100%",
    "height: auto",
    "box-sizing: border-box",
    `display: ${s.display}`,
    `float: ${s.float}`,
    `clear: ${s.clear}`,
    `vertical-align: ${s.verticalAlign}`,
    `position: ${s.position}`,
    `left: ${s.left}`,
    `top: ${s.top}`,
    `transform: ${s.transform}`,
    `margin: ${s.margin}`,
    `z-index: ${s.zIndex}`,
    "user-select: none",
  ];
  if (s.shapeOutside !== "none") {
    parts.push(`shape-outside: ${s.shapeOutside}`, `shape-margin: ${s.shapeMargin}`);
  }
  return parts.join("; ") + ";";
}

export function applyImageWrapStylesToElement(
  figureEl: HTMLElement,
  options: {
    wrapMode?: ImageWrapMode;
    alignment?: ImageWrapAlignment;
    width: number;
    x?: number;
    y?: number;
  }
): void {
  const wrapMode = normalizeImageWrapMode(options.wrapMode);
  const s = getImageWrapStyleProperties({ ...options, wrapMode });

  figureEl.setAttribute("data-wrap-mode", wrapMode);
  if (options.alignment) {
    figureEl.setAttribute("data-wrap-align", options.alignment);
  }

  figureEl.style.width = `${options.width}px`;
  figureEl.style.maxWidth = "100%";
  figureEl.style.height = "auto";
  figureEl.style.boxSizing = "border-box";
  figureEl.style.display = s.display;
  figureEl.style.float = s.float;
  figureEl.style.clear = s.clear;
  figureEl.style.verticalAlign = s.verticalAlign;
  figureEl.style.position = s.position;
  figureEl.style.left = s.left;
  figureEl.style.top = s.top;
  figureEl.style.transform = s.transform;
  figureEl.style.margin = s.margin;
  figureEl.style.zIndex = s.zIndex;
  figureEl.style.userSelect = "none";

  if (s.shapeOutside !== "none") {
    figureEl.style.setProperty("shape-outside", s.shapeOutside);
    figureEl.style.setProperty("shape-margin", s.shapeMargin);
  } else {
    figureEl.style.removeProperty("shape-outside");
    figureEl.style.removeProperty("shape-margin");
  }
}

/**
 * Computes current page-relative (x, y) coordinates of an element inside its editable page.
 * Used when promoting a flow image into an absolute layer mode (`behind` / `inFront`)
 * so it stays visually anchored at its current spot on the page.
 */
export function getElementPageRelativeCoords(figureEl: HTMLElement): { x: number; y: number } {
  const pageEl = figureEl.closest<HTMLElement>(
    '[data-editor-page][contenteditable="true"], [contenteditable="true"][data-page-id]:not([data-hf-type])'
  );
  if (!pageEl) return { x: 0, y: 0 };

  const pageRect = pageEl.getBoundingClientRect();
  const figRect = figureEl.getBoundingClientRect();
  const sectionEl = pageEl.closest<HTMLElement>("section[data-page-id]");
  const scale =
    sectionEl && sectionEl.offsetWidth > 0
      ? sectionEl.getBoundingClientRect().width / sectionEl.offsetWidth
      : 1;

  return {
    x: Math.round((figRect.left - pageRect.left) / (scale || 1)),
    y: Math.round((figRect.top - pageRect.top) / (scale || 1)),
  };
}
