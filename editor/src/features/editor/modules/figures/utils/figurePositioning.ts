/**
 * --------------------------------------------------------
 * Module: Figures
 * Feature: Unified Page-Anchored Positioning & Boundary Clamping
 * Description:
 * Single source of truth for page-relative coordinate math, zoom scale
 * resolution, printable-area dimension/offset clamping, and block-level
 * DOM anchoring across Pictures, Charts, SmartArt, Icons, Shapes, and Figures.
 * --------------------------------------------------------
 */

import { FIGURE_SELECTOR } from "./figureSelection";

const EDITABLE_PAGE_SELECTOR =
  '[data-editor-page][contenteditable="true"], [contenteditable="true"][data-page-id]:not([data-hf-type])';

export interface PageContentMetrics {
  pageEl: HTMLElement;
  sectionEl: HTMLElement | null;
  pageWidth: number;
  pageHeight: number;
  padLeft: number;
  padRight: number;
  padTop: number;
  padBottom: number;
  contentWidth: number;
  contentHeight: number;
}

export interface DimensionLimits {
  minWidth: number;
  minHeight: number;
  maxWidth?: number;
  maxHeight?: number;
  preserveAspectRatio?: boolean;
  captionAllowance?: number;
}

export interface OffsetClampOptions {
  isAbsolute?: boolean;
  currentLeft?: number;
  currentTop?: number;
}

function clamp(val: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.max(min, Math.min(max, val));
}

/**
 * Dynamically calculates the zoom scale factor for an element's enclosing page.
 */
export function getWorkspaceScale(element: HTMLElement | null): number {
  if (!element) return 1;
  const pageSection = element.closest("section[data-page-id]") as HTMLElement | null;
  if (!pageSection) return 1;
  const rect = pageSection.getBoundingClientRect();
  const offsetWidth = pageSection.offsetWidth;
  if (offsetWidth > 0 && rect.width > 0) {
    return rect.width / offsetWidth;
  }
  return 1;
}

/**
 * Returns unscaled page dimensions and printable content bounds for the page
 * containing `element`. All coordinates are in local page CSS pixels (zoom-invariant).
 */
export function getPageContentMetrics(element: HTMLElement | null): PageContentMetrics | null {
  if (!element) return null;
  const pageEl = element.closest<HTMLElement>(EDITABLE_PAGE_SELECTOR);
  if (!pageEl) return null;

  const sectionEl = pageEl.closest<HTMLElement>("section[data-page-id]");
  const style = window.getComputedStyle(pageEl);

  const pageWidth =
    pageEl.clientWidth || parseFloat(style.width) || sectionEl?.clientWidth || 816;
  const minH = parseFloat(style.minHeight) || 0;
  const pageHeight = Math.max(pageEl.clientHeight, minH, 100);

  const padLeft = parseFloat(style.paddingLeft) || 0;
  const padRight = parseFloat(style.paddingRight) || 0;
  const padTop = parseFloat(style.paddingTop) || 0;
  const padBottom = parseFloat(style.paddingBottom) || 0;

  const contentWidth = Math.max(120, Math.floor(pageWidth - padLeft - padRight));
  const contentHeight = Math.max(120, Math.floor(pageHeight - padTop - padBottom));

  return {
    pageEl,
    sectionEl,
    pageWidth,
    pageHeight,
    padLeft,
    padRight,
    padTop,
    padBottom,
    contentWidth,
    contentHeight,
  };
}

/**
 * Clamps object width and height to fit strictly inside the page's printable area.
 */
export function clampFigureDimensions(
  figureEl: HTMLElement | null,
  width: number,
  height: number,
  limits: DimensionLimits
): { width: number; height: number } {
  const metrics = getPageContentMetrics(figureEl);
  const captionAllowance = limits.captionAllowance ?? 0;

  const maxAllowedW = Math.max(
    limits.minWidth,
    Math.min(limits.maxWidth ?? Infinity, metrics ? metrics.contentWidth : Infinity)
  );
  const maxAllowedH = Math.max(
    limits.minHeight,
    Math.min(
      limits.maxHeight ?? Infinity,
      metrics ? Math.max(limits.minHeight, metrics.contentHeight - captionAllowance) : Infinity
    )
  );

  let nextW = Math.round(clamp(width, limits.minWidth, maxAllowedW));
  let nextH = Math.round(clamp(height, limits.minHeight, maxAllowedH));

  if (limits.preserveAspectRatio && width > 0 && height > 0) {
    const ratio = height / width;
    if (nextW < width) {
      nextH = Math.round(clamp(nextW * ratio, limits.minHeight, maxAllowedH));
    }
    if (nextH < Math.round(nextW * ratio) && nextH === maxAllowedH) {
      nextW = Math.round(clamp(nextH / ratio, limits.minWidth, maxAllowedW));
    }
  }

  return { width: nextW, height: nextH };
}

/**
 * Computes the untranslated anchor coordinates of `figureEl` relative to `pageEl`.
 */
function getAnchorOffsetInPage(
  figureEl: HTMLElement,
  pageEl: HTMLElement,
  currentLeft: number,
  currentTop: number
): { left: number; top: number } {
  let left = 0;
  let top = 0;
  let curr: HTMLElement | null = figureEl;

  while (curr && curr !== pageEl) {
    left += curr.offsetLeft;
    top += curr.offsetTop;
    const parent = curr.offsetParent as HTMLElement | null;
    if (!parent || !pageEl.contains(parent)) {
      break;
    }
    curr = parent;
  }

  return {
    left: left - currentLeft,
    top: top - currentTop,
  };
}

/**
 * Clamps `(x, y)` positioning offsets so the figure (and its caption) never
 * escapes the enclosing white document page's printable bounds.
 */
export function clampFigureOffset(
  figureEl: HTMLElement | null,
  x: number,
  y: number,
  width: number,
  height: number,
  options?: OffsetClampOptions
): { x: number; y: number } {
  const metrics = getPageContentMetrics(figureEl);
  if (!metrics || !figureEl) {
    return { x: Math.round(x), y: Math.round(y) };
  }

  const elWidth = Math.min(metrics.contentWidth, Math.max(width, figureEl.offsetWidth || width));
  const totalHeight = Math.max(height, figureEl.offsetHeight || height);

  if (options?.isAbsolute) {
    const minX = metrics.padLeft;
    const maxX = Math.max(minX, metrics.pageWidth - metrics.padRight - elWidth);
    const minY = metrics.padTop;
    const maxY = Math.max(minY, metrics.pageHeight - metrics.padBottom - totalHeight);

    return {
      x: Math.round(clamp(x, minX, maxX)),
      y: Math.round(clamp(y, minY, maxY)),
    };
  }

  const anchor = getAnchorOffsetInPage(
    figureEl,
    metrics.pageEl,
    options?.currentLeft ?? 0,
    options?.currentTop ?? 0
  );

  const minX = metrics.padLeft - anchor.left;
  const maxX = Math.max(minX, metrics.pageWidth - metrics.padRight - elWidth - anchor.left);

  const minY = metrics.padTop - anchor.top;
  const maxY = Math.max(minY, metrics.pageHeight - metrics.padBottom - totalHeight - anchor.top);

  return {
    x: Math.round(clamp(x, minX, maxX)),
    y: Math.round(clamp(y, minY, maxY)),
  };
}

/**
 * Ensures any inserted `<figure class="editor-figure">` inside `pageEl` is a
 * direct block child of `pageEl` (outside `<p>`, `<span>`, formatting tags)
 * unless intentionally placed inside a table cell (`td`/`th`).
 */
export function unwrapNestedFiguresInPage(pageEl: HTMLElement): HTMLElement[] {
  const unwrapped: HTMLElement[] = [];
  const figures = Array.from(pageEl.querySelectorAll<HTMLElement>(FIGURE_SELECTOR));

  figures.forEach((fig) => {
    // Keep figures inside table cells scoped to their cell
    if (fig.closest("td, th")) {
      unwrapped.push(fig);
      return;
    }

    // Inline and text-wrapped image figures belong inside their enclosing paragraph
    // so users can place the cursor and type on the same line before/after/beside them.
    const isImageFigure =
      fig.classList.contains("editor-picture-figure") ||
      fig.hasAttribute("data-picture-figure") ||
      (!fig.classList.contains("editor-chart-figure") &&
        !fig.classList.contains("editor-smartart-figure") &&
        !fig.classList.contains("editor-icon-figure") &&
        !fig.classList.contains("editor-shape-figure") &&
        Boolean(fig.querySelector("img")));
    const wrapMode = fig.getAttribute("data-wrap-mode") || fig.getAttribute("data-chart-wrap") || "";
    const keepInsideBlock =
      isImageFigure && wrapMode !== "topBottom";

    let parent = fig.parentElement;
    while (parent && parent !== pageEl) {
      if (parent.closest(FIGURE_SELECTOR)) break;
      if (
        keepInsideBlock &&
        /^(P|H[1-6]|BLOCKQUOTE|LI|DIV)$/i.test(parent.tagName) &&
        !parent.hasAttribute("data-editor-page")
      ) {
        break;
      }

      const grandParent = parent.parentElement;
      if (!grandParent) break;

      // Split parent inline/paragraph wrapper around the figure so surrounding text stays intact
      const beforeNodes: Node[] = [];
      const afterNodes: Node[] = [];
      let seenFig = false;

      Array.from(parent.childNodes).forEach((child) => {
        if (child === fig) {
          seenFig = true;
        } else if (!seenFig) {
          beforeNodes.push(child);
        } else {
          afterNodes.push(child);
        }
      });

      const hasMeaningfulContent = (nodes: Node[]) =>
        nodes.some((n) => {
          if (n.nodeType === Node.TEXT_NODE) {
            return (n.textContent || "").replace(/[\u200B\u00A0\s]/g, "").length > 0;
          }
          if (n instanceof Element) {
            if (n.tagName === "BR") return false;
            return true;
          }
          return false;
        });

      if (hasMeaningfulContent(beforeNodes)) {
        const beforeClone = parent.cloneNode(false) as HTMLElement;
        beforeNodes.forEach((n) => beforeClone.appendChild(n));
        grandParent.insertBefore(beforeClone, parent);
      }

      grandParent.insertBefore(fig, parent);

      if (hasMeaningfulContent(afterNodes)) {
        const afterClone = parent.cloneNode(false) as HTMLElement;
        afterNodes.forEach((n) => afterClone.appendChild(n));
        grandParent.insertBefore(afterClone, parent);
      }

      parent.remove();
      parent = fig.parentElement;
    }

    unwrapped.push(fig);
  });

  return unwrapped;
}

/**
 * Triggers a workspace pagination reflow check so newly hydrated or resized
 * objects that overflow a page cleanly paginate onto the next page.
 */
export function triggerWorkspaceReflow(pageEl?: HTMLElement | null): void {
  const pageId = pageEl?.getAttribute("data-page-id") || undefined;
  window.dispatchEvent(new CustomEvent("editor:reflow", { detail: { pageId } }));
}
