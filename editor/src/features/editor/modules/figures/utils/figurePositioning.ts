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

import { FIGURE_SELECTOR, selectFigureElement } from "./figureSelection";
import {
  DEFAULT_IMAGE_WRAP_MODE,
  applyImageWrapStylesToElement,
  isAbsoluteLayerWrapMode,
  isSideFloatWrapMode,
  normalizeImageWrapMode,
  type ImageWrapAlignment,
  type ImageWrapMode,
} from "./imageWrap";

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
  allowCrossPageY?: boolean;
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
  const scale = getWorkspaceScale(figureEl) || 1;

  const getDocTopMinOffset = (samePageMinY: number): number => {
    const firstPageEl = document.querySelector<HTMLElement>(EDITABLE_PAGE_SELECTOR);
    if (!firstPageEl || firstPageEl === metrics.pageEl) return samePageMinY;
    const firstMetrics = getPageContentMetrics(firstPageEl);
    if (!firstMetrics) return samePageMinY;
    const curRect = metrics.pageEl.getBoundingClientRect();
    const firstRect = firstPageEl.getBoundingClientRect();
    const firstPrintableTop = firstRect.top + firstMetrics.padTop * scale;
    const curPrintableTop = curRect.top + metrics.padTop * scale;
    const travelUp = Math.max(0, (curPrintableTop - firstPrintableTop) / scale);
    return samePageMinY - travelUp;
  };

  if (options?.isAbsolute) {
    const minX = metrics.padLeft;
    const maxX = Math.max(minX, metrics.pageWidth - metrics.padRight - elWidth);
    const minY = options.allowCrossPageY ? getDocTopMinOffset(metrics.padTop) : metrics.padTop;
    const maxY = Math.max(minY, metrics.pageHeight - metrics.padBottom - totalHeight);

    return {
      x: Math.round(clamp(x, minX, maxX)),
      y: options.allowCrossPageY ? Math.round(Math.max(minY, y)) : Math.round(clamp(y, minY, maxY)),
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

  const samePageMinY = metrics.padTop - anchor.top;
  const minY = options?.allowCrossPageY ? getDocTopMinOffset(samePageMinY) : samePageMinY;
  const maxY = Math.max(minY, metrics.pageHeight - metrics.padBottom - totalHeight - anchor.top);

  return {
    x: Math.round(clamp(x, minX, maxX)),
    y: options?.allowCrossPageY ? Math.round(Math.max(minY, y)) : Math.round(clamp(y, minY, maxY)),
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

    const isPictureFigure =
      fig.classList.contains("editor-picture-figure") ||
      fig.hasAttribute("data-picture-figure") ||
      (!fig.classList.contains("editor-chart-figure") &&
        !fig.classList.contains("editor-smartart-figure") &&
        !fig.classList.contains("editor-icon-figure") &&
        !fig.classList.contains("editor-shape-figure") &&
        Boolean(fig.querySelector("img")));
    const wrapAttr = fig.getAttribute("data-wrap-mode") || fig.getAttribute("data-chart-wrap") || "";
    const wrapMode = wrapAttr ? normalizeImageWrapMode(wrapAttr) : null;
    // Inline figures stay inside their paragraph block; side-floats/topBottom/layered
    // figures unwrap to block level so surrounding paragraphs wrap and clear cleanly.
    const keepInsideBlock =
      (isPictureFigure &&
        (!wrapMode ||
          (wrapMode !== "topBottom" &&
            !isSideFloatWrapMode(wrapMode) &&
            !isAbsoluteLayerWrapMode(wrapMode)))) ||
      (!isPictureFigure && wrapMode === "inline");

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
export function triggerWorkspaceReflow(targetEl?: HTMLElement | null): void {
  const pageEl = targetEl?.matches?.('[data-editor-page][contenteditable="true"], [contenteditable="true"][data-page-id]:not([data-hf-type])')
    ? targetEl
    : targetEl?.closest<HTMLElement>('[data-editor-page][contenteditable="true"], [contenteditable="true"][data-page-id]:not([data-hf-type])');
  if (pageEl && pageEl.isConnected) {
    unwrapNestedFiguresInPage(pageEl);
  }
  const pageId = pageEl?.getAttribute("data-page-id") || targetEl?.getAttribute("data-page-id") || undefined;
  window.dispatchEvent(new CustomEvent("editor:reflow", { detail: { pageId } }));
}

export const FIGURE_MOVE_PAGE_EVENT = "editor:move-figure-to-page";
export const FIGURE_REPOSITIONED_EVENT = "editor:figure-repositioned";
export const FIGURE_RESIZED_EVENT = "editor:figure-resized";

export type CrossPageDragTarget =
  | {
      kind: "same";
      sectionEl: HTMLElement;
      pageEl: HTMLElement;
      pageId: string;
    }
  | {
      kind: "existing";
      sectionEl: HTMLElement;
      pageEl: HTMLElement;
      pageId: string;
      pageNumber: number;
      dropScreenRect: DOMRect;
    }
  | {
      kind: "new-page";
      lastSectionEl: HTMLElement;
      lastPageEl: HTMLElement;
      lastPageId: string;
      pageNumber: number;
      dropScreenRect: DOMRect;
    };

export interface CrossPageFigureMoveRequest {
  figureEl: HTMLElement;
  sourcePageEl: HTMLElement;
  target: Exclude<CrossPageDragTarget, { kind: "same" }>;
  width: number;
  height: number;
  wrapMode?: ImageWrapMode;
  alignment?: ImageWrapAlignment;
  usesTransform?: boolean;
}

interface PageBoundsInfo {
  index: number;
  sectionEl: HTMLElement;
  pageEl: HTMLElement;
  pageId: string;
  secRect: DOMRect;
  printableTop: number;
  printableBottom: number;
  metrics: PageContentMetrics;
}

function getAllEditablePageBounds(): PageBoundsInfo[] {
  const sections = Array.from(document.querySelectorAll<HTMLElement>("section[data-page-id]"));
  const result: PageBoundsInfo[] = [];

  sections.forEach((sectionEl) => {
    const pageEl = sectionEl.querySelector<HTMLElement>(EDITABLE_PAGE_SELECTOR);
    const pageId = sectionEl.getAttribute("data-page-id");
    if (!pageEl || !pageId) return;
    const metrics = getPageContentMetrics(pageEl);
    if (!metrics) return;
    const secRect = sectionEl.getBoundingClientRect();
    const scale = getWorkspaceScale(pageEl) || 1;
    const printableTop = secRect.top + metrics.padTop * scale;
    const printableBottom = secRect.bottom - metrics.padBottom * scale;
    result.push({
      index: result.length,
      sectionEl,
      pageEl,
      pageId,
      secRect,
      printableTop,
      printableBottom,
      metrics,
    });
  });

  return result;
}

/**
 * Resolves whether a dragged figure stays on its current page, targets another
 * existing page (above or below), or crossed beyond the last page's bottom
 * boundary (requiring a new page to be created).
 */
export function resolveCrossPageDragTarget(
  figureEl: HTMLElement,
  pointerClientY: number
): CrossPageDragTarget | null {
  const pageBounds = getAllEditablePageBounds();
  if (pageBounds.length === 0) return null;

  const sourceSection = figureEl.closest<HTMLElement>("section[data-page-id]");
  const sourceInfo = pageBounds.find((b) => b.sectionEl === sourceSection) || pageBounds[0];
  const figRect = figureEl.getBoundingClientRect();
  const scale = getWorkspaceScale(figureEl) || 1;
  const figCenterY = figRect.top + figRect.height / 2;
  const last = pageBounds[pageBounds.length - 1];

  const boundaryThreshold = 14 * scale;

  // 1. Crossed beyond the bottom boundary of the last page -> create a new page
  if (
    figRect.bottom > last.printableBottom + boundaryThreshold ||
    (pointerClientY > last.printableBottom + boundaryThreshold &&
      figRect.bottom > last.printableBottom)
  ) {
    return {
      kind: "new-page",
      lastSectionEl: last.sectionEl,
      lastPageEl: last.pageEl,
      lastPageId: last.pageId,
      pageNumber: pageBounds.length + 1,
      dropScreenRect: figRect,
    };
  }

  // 2. Check if pointer or dragged figure center explicitly landed inside another page
  const directTarget = pageBounds.find(
    (b) =>
      b.index !== sourceInfo.index &&
      ((figCenterY >= b.secRect.top && figCenterY <= b.secRect.bottom) ||
        (pointerClientY >= b.secRect.top && pointerClientY <= b.secRect.bottom))
  );
  if (directTarget) {
    return {
      kind: "existing",
      sectionEl: directTarget.sectionEl,
      pageEl: directTarget.pageEl,
      pageId: directTarget.pageId,
      pageNumber: directTarget.index + 1,
      dropScreenRect: figRect,
    };
  }

  // 3. Crossed below source page bottom boundary (into gap or next page)
  if (
    sourceInfo.index < pageBounds.length - 1 &&
    (figRect.bottom > sourceInfo.printableBottom + boundaryThreshold ||
      pointerClientY > sourceInfo.printableBottom + boundaryThreshold)
  ) {
    const next = pageBounds[sourceInfo.index + 1];
    return {
      kind: "existing",
      sectionEl: next.sectionEl,
      pageEl: next.pageEl,
      pageId: next.pageId,
      pageNumber: next.index + 1,
      dropScreenRect: figRect,
    };
  }

  // 4. Crossed above source page top boundary (into gap or previous page)
  if (
    sourceInfo.index > 0 &&
    (figRect.top < sourceInfo.printableTop - boundaryThreshold ||
      pointerClientY < sourceInfo.printableTop - boundaryThreshold)
  ) {
    const prev = pageBounds[sourceInfo.index - 1];
    return {
      kind: "existing",
      sectionEl: prev.sectionEl,
      pageEl: prev.pageEl,
      pageId: prev.pageId,
      pageNumber: prev.index + 1,
      dropScreenRect: figRect,
    };
  }

  return {
    kind: "same",
    sectionEl: sourceInfo.sectionEl,
    pageEl: sourceInfo.pageEl,
    pageId: sourceInfo.pageId,
  };
}

const PREVIEW_ID = "editor-cross-page-drop-preview";

export function clearCrossPageDropPreview(): void {
  document.getElementById(PREVIEW_ID)?.remove();
}

export function updateCrossPageDropPreview(
  target: CrossPageDragTarget | null,
  figureEl: HTMLElement
): void {
  if (!target || target.kind === "same") {
    clearCrossPageDropPreview();
    return;
  }

  let preview = document.getElementById(PREVIEW_ID);
  if (!preview) {
    preview = document.createElement("div");
    preview.id = PREVIEW_ID;
    preview.setAttribute("data-editor-ui", "true");
    preview.style.position = "absolute";
    preview.style.pointerEvents = "none";
    preview.style.zIndex = "45";
    preview.style.border = "2px dashed #2563eb";
    preview.style.backgroundColor = "rgba(37, 99, 235, 0.08)";
    preview.style.borderRadius = "6px";
    preview.style.boxSizing = "border-box";
    preview.style.transition = "all 80ms ease-out";

    const badge = document.createElement("span");
    badge.style.position = "absolute";
    badge.style.top = "-22px";
    badge.style.left = "0";
    badge.style.padding = "2px 8px";
    badge.style.borderRadius = "4px";
    badge.style.backgroundColor = "#2563eb";
    badge.style.color = "#ffffff";
    badge.style.fontSize = "11px";
    badge.style.fontWeight = "600";
    badge.style.whiteSpace = "nowrap";
    badge.style.boxShadow = "0 2px 6px rgba(0,0,0,0.18)";
    preview.appendChild(badge);
  }

  const badge = preview.firstElementChild as HTMLElement | null;

  if (target.kind === "new-page") {
    const metrics = getPageContentMetrics(target.lastPageEl);
    const hostSection = target.lastSectionEl;
    if (preview.parentElement !== hostSection) {
      hostSection.appendChild(preview);
    }
    const padLeft = metrics?.padLeft ?? 96;
    const contentWidth = metrics?.contentWidth ?? 624;
    const secH = hostSection.offsetHeight || metrics?.pageHeight || 1056;
    preview.style.left = `${padLeft}px`;
    preview.style.top = `${secH + 8}px`;
    preview.style.width = `${contentWidth}px`;
    preview.style.height = "44px";
    if (badge) {
      badge.style.top = "10px";
      badge.style.left = "50%";
      badge.style.transform = "translateX(-50%)";
      badge.textContent = `+ Drop here to create Page ${target.pageNumber}`;
    }
    return;
  }

  const metrics = getPageContentMetrics(target.pageEl);
  if (!metrics) {
    clearCrossPageDropPreview();
    return;
  }

  const hostSection = target.sectionEl;
  if (preview.parentElement !== hostSection) {
    hostSection.appendChild(preview);
  }

  const scale = getWorkspaceScale(target.pageEl) || 1;
  const secRect = hostSection.getBoundingClientRect();
  const figW = Math.min(metrics.contentWidth, Math.max(40, figureEl.offsetWidth || target.dropScreenRect.width / scale));
  const figH = Math.min(metrics.contentHeight, Math.max(40, figureEl.offsetHeight || target.dropScreenRect.height / scale));

  const rawLeft = (target.dropScreenRect.left - secRect.left) / scale;
  const rawTop = (target.dropScreenRect.top - secRect.top) / scale;
  const clampedLeft = clamp(rawLeft, metrics.padLeft, Math.max(metrics.padLeft, metrics.pageWidth - metrics.padRight - figW));
  const clampedTop = clamp(rawTop, metrics.padTop, Math.max(metrics.padTop, metrics.pageHeight - metrics.padBottom - figH));

  preview.style.left = `${Math.round(clampedLeft)}px`;
  preview.style.top = `${Math.round(clampedTop)}px`;
  preview.style.width = `${Math.round(figW)}px`;
  preview.style.height = `${Math.round(figH)}px`;
  if (badge) {
    badge.style.top = "-22px";
    badge.style.left = "0";
    badge.style.transform = "none";
    badge.textContent = `Move to Page ${target.pageNumber}`;
  }
}

function getWorkspaceScrollContainer(fromEl?: HTMLElement | null): HTMLElement | null {
  const anchor =
    fromEl ||
    document.querySelector<HTMLElement>("section[data-page-id]") ||
    document.querySelector<HTMLElement>(EDITABLE_PAGE_SELECTOR);
  let curr: HTMLElement | null = anchor?.parentElement ?? null;
  while (curr) {
    const style = window.getComputedStyle(curr);
    if (
      (style.overflowY === "auto" || style.overflowY === "scroll") &&
      curr.scrollHeight > curr.clientHeight
    ) {
      return curr;
    }
    curr = curr.parentElement;
  }
  return anchor?.closest<HTMLElement>("main") ?? null;
}

export function getWorkspaceScrollTop(fromEl?: HTMLElement | null): number {
  const scrollRoot = getWorkspaceScrollContainer(fromEl);
  return scrollRoot ? scrollRoot.scrollTop : window.scrollY || 0;
}

export function autoScrollWorkspaceDuringDrag(clientY: number, fromEl?: HTMLElement | null): void {
  const scrollRoot = getWorkspaceScrollContainer(fromEl);
  if (!scrollRoot) return;
  const rect = scrollRoot.getBoundingClientRect();
  const edgeZone = 60;
  const step = 28;
  if (clientY > rect.bottom - edgeZone) {
    scrollRoot.scrollTop += step;
  } else if (clientY < rect.top + edgeZone) {
    scrollRoot.scrollTop -= step;
  }
}

export function beginCrossPageFigureDrag(figureEl: HTMLElement): string {
  figureEl.setAttribute("data-dragging-figure", "true");
  const sec = figureEl.closest<HTMLElement>("section[data-page-id]");
  const prevZ = sec?.style.zIndex || "";
  if (sec) {
    sec.style.zIndex = "40";
  }
  return prevZ;
}

export function endCrossPageFigureDrag(figureEl: HTMLElement, prevSectionZIndex: string): void {
  figureEl.removeAttribute("data-dragging-figure");
  const sec = figureEl.closest<HTMLElement>("section[data-page-id]");
  if (sec) {
    sec.style.zIndex = prevSectionZIndex;
  }
  clearCrossPageDropPreview();
}

export function requestMoveFigureToPage(detail: CrossPageFigureMoveRequest): void {
  window.dispatchEvent(new CustomEvent<CrossPageFigureMoveRequest>(FIGURE_MOVE_PAGE_EVENT, { detail }));
}

function findNearestBlockInPage(
  pageEl: HTMLElement,
  targetViewportY: number,
  excludeEl?: HTMLElement | null
): { block: HTMLElement; insertBefore: boolean } | null {
  const blocks = Array.from(pageEl.children).filter(
    (el): el is HTMLElement =>
      el instanceof HTMLElement &&
      el !== excludeEl &&
      !el.hasAttribute("data-editor-ui") &&
      !el.hasAttribute("data-dragging-figure") &&
      !el.classList.contains("page-break")
  );
  if (blocks.length === 0) return null;

  let best: HTMLElement = blocks[0];
  let bestDist = Infinity;
  let insertBefore = false;

  for (const block of blocks) {
    const r = block.getBoundingClientRect();
    const mid = r.top + r.height / 2;
    const dist = Math.abs(targetViewportY - mid);
    if (dist < bestDist) {
      bestDist = dist;
      best = block;
      insertBefore = targetViewportY < mid;
    }
  }

  return { block: best, insertBefore };
}

/**
 * Re-anchors a flow/floated figure in DOM order at the nearest block on the same page
 * for a given viewport Y so surrounding text reflows cleanly without overlap.
 */
export function reanchorFlowFigureAtClientY(
  figureEl: HTMLElement,
  pageEl: HTMLElement,
  targetViewportY: number
): boolean {
  const nearest = findNearestBlockInPage(pageEl, targetViewportY, figureEl);
  if (!nearest) return false;

  const refNode = nearest.insertBefore ? nearest.block : nearest.block.nextSibling;
  if (refNode === figureEl || figureEl.nextSibling === refNode) {
    return false;
  }

  const oldParent = figureEl.parentElement;
  pageEl.insertBefore(figureEl, refNode);
  if (oldParent && oldParent !== pageEl) {
    cleanupSourcePageAfterFigureRemoval(pageEl, oldParent);
  }
  return true;
}

function cleanupSourcePageAfterFigureRemoval(
  sourcePageEl: HTMLElement,
  oldParent: HTMLElement | null
): void {
  if (
    oldParent &&
    oldParent !== sourcePageEl &&
    oldParent.parentElement === sourcePageEl &&
    /^(P|DIV)$/i.test(oldParent.tagName)
  ) {
    const hasText = (oldParent.textContent || "").replace(/[\u200B\u00A0\s]/g, "").length > 0;
    const hasMedia = Boolean(
      oldParent.querySelector("img, figure, table, video, iframe, svg")
    );
    if (!hasText && !hasMedia) {
      oldParent.remove();
    }
  }

  if (
    sourcePageEl.children.length === 0 &&
    (sourcePageEl.textContent || "").trim() === ""
  ) {
    sourcePageEl.innerHTML = "<p><br></p>";
  }
}

function updateFigureDOMConfigAttr(
  figureEl: HTMLElement,
  attrName: string,
  updates: Record<string, unknown>
): void {
  try {
    const raw = figureEl.getAttribute(attrName);
    const current = raw ? JSON.parse(decodeURIComponent(raw)) : {};
    const next = { ...current, ...updates };
    figureEl.setAttribute(attrName, encodeURIComponent(JSON.stringify(next)));
  } catch {
    // ignore
  }
}

/**
 * Moves a live `<figure>` DOM node cleanly from `sourcePageEl` into `targetPageEl`,
 * calculates accurate coordinates in `targetPageEl`'s coordinate space while preserving
 * all size, rotation, wrapping, and selection attributes, and synchronizes both pages.
 */
export function placeFigureInTargetPage(params: {
  figureEl: HTMLElement;
  sourcePageEl: HTMLElement;
  targetPageEl: HTMLElement;
  dropScreenRect: DOMRect;
  isNewPage?: boolean;
  width: number;
  height: number;
  wrapMode?: ImageWrapMode;
  alignment?: ImageWrapAlignment;
  usesTransform?: boolean;
}): { x: number; y: number; alignment?: ImageWrapAlignment } {
  const {
    figureEl,
    sourcePageEl,
    targetPageEl,
    dropScreenRect,
    isNewPage,
    width,
    height,
    usesTransform,
  } = params;

  const targetMetrics = getPageContentMetrics(targetPageEl);
  const scale = getWorkspaceScale(targetPageEl) || 1;
  const targetPageRect = targetPageEl.getBoundingClientRect();

  const rawVisualLeft = Math.round((dropScreenRect.left - targetPageRect.left) / scale);
  const rawVisualTop = isNewPage
    ? (targetMetrics?.padTop ?? 96)
    : Math.round((dropScreenRect.top - targetPageRect.top) / scale);

  const isPicture =
    figureEl.classList.contains("editor-picture-figure") ||
    figureEl.hasAttribute("data-picture-figure");
  const isIcon = figureEl.classList.contains("editor-icon-figure");
  const isShape = figureEl.classList.contains("editor-shape-figure");
  const isSmartArt = figureEl.classList.contains("editor-smartart-figure");
  const isChart = figureEl.classList.contains("editor-chart-figure");

  const effectiveWrap: ImageWrapMode = normalizeImageWrapMode(
    params.wrapMode || figureEl.getAttribute("data-wrap-mode") || figureEl.getAttribute("data-chart-wrap"),
    DEFAULT_IMAGE_WRAP_MODE
  );

  let nextAlignment: ImageWrapAlignment | undefined = params.alignment;
  if (isSideFloatWrapMode(effectiveWrap)) {
    const figCenterX =
      rawVisualLeft + (figureEl.offsetWidth || width) / 2;
    const pageMid = (targetMetrics?.pageWidth ?? 816) / 2;
    nextAlignment = figCenterX > pageMid ? "right" : "left";
  }

  const oldParent = figureEl.parentElement;
  const dropCenterY = dropScreenRect.top + dropScreenRect.height / 2;

  // Check if targetPageEl only has a single blank placeholder paragraph
  const targetChildren = Array.from(targetPageEl.children).filter(
    (c): c is HTMLElement => c instanceof HTMLElement
  );
  const singleBlankPara =
    targetChildren.length === 1 &&
    targetChildren[0].tagName === "P" &&
    (targetChildren[0].textContent || "").trim() === "" &&
    !targetChildren[0].querySelector("img, figure, table, video, iframe")
      ? targetChildren[0]
      : null;

  const usesWrapAttrs = isPicture || isIcon || isShape || isSmartArt || figureEl.hasAttribute("data-wrap-mode");
  const isAbsoluteFig = isAbsoluteLayerWrapMode(effectiveWrap);

  if (isPicture && !isAbsoluteFig && effectiveWrap !== "topBottom" && !isSideFloatWrapMode(effectiveWrap)) {
    // Inline picture belongs inside a paragraph block for inline text flow
    if (singleBlankPara) {
      singleBlankPara.innerHTML = "";
      singleBlankPara.appendChild(figureEl);
    } else {
      const nearest = findNearestBlockInPage(targetPageEl, dropCenterY, figureEl);
      if (nearest && /^(P|H[1-6]|BLOCKQUOTE|LI|DIV)$/i.test(nearest.block.tagName)) {
        if (nearest.insertBefore) {
          nearest.block.insertBefore(figureEl, nearest.block.firstChild);
        } else {
          nearest.block.appendChild(figureEl);
        }
      } else {
        const p = document.createElement("p");
        p.appendChild(figureEl);
        if (nearest) {
          targetPageEl.insertBefore(p, nearest.insertBefore ? nearest.block : nearest.block.nextSibling);
        } else {
          targetPageEl.appendChild(p);
        }
      }
    }
  } else {
    // Block-level, side-float, or absolute figure (topBottom / square / tight / behind / inFront)
    if (isAbsoluteFig) {
      targetPageEl.appendChild(figureEl);
    } else if (singleBlankPara) {
      targetPageEl.insertBefore(figureEl, singleBlankPara);
      if (!isIcon && !isShape) {
        singleBlankPara.remove();
      }
    } else {
      const nearest = findNearestBlockInPage(targetPageEl, dropCenterY, figureEl);
      if (nearest) {
        targetPageEl.insertBefore(
          figureEl,
          nearest.insertBefore ? nearest.block : nearest.block.nextSibling
        );
      } else {
        targetPageEl.appendChild(figureEl);
      }
    }
  }

  cleanupSourcePageAfterFigureRemoval(sourcePageEl, oldParent);

  // Compute clamped coordinates relative to the new anchor on targetPageEl
  let nextX: number;
  let nextY: number;

  if (isAbsoluteFig) {
    const clamped = clampFigureOffset(figureEl, rawVisualLeft, rawVisualTop, width, height, {
      isAbsolute: true,
    });
    nextX = clamped.x;
    nextY = clamped.y;
  } else if (usesWrapAttrs && !usesTransform) {
    nextX = 0;
    nextY = 0;
  } else if (usesTransform) {
    figureEl.style.transform = "translate(0px, 0px)";
    const anchor = getAnchorOffsetInPage(figureEl, targetPageEl, 0, 0);
    const clamped = clampFigureOffset(
      figureEl,
      rawVisualLeft - anchor.left,
      rawVisualTop - anchor.top,
      width,
      height
    );
    nextX = clamped.x;
    nextY = clamped.y;
    figureEl.style.transform = `translate(${nextX}px, ${nextY}px)`;
  } else {
    figureEl.style.left = "0px";
    figureEl.style.top = "0px";
    figureEl.style.transform = "none";
    const anchor = getAnchorOffsetInPage(figureEl, targetPageEl, 0, 0);
    const clamped = clampFigureOffset(
      figureEl,
      rawVisualLeft - anchor.left,
      rawVisualTop - anchor.top,
      width,
      height,
      {
        isAbsolute: false,
        currentLeft: 0,
        currentTop: 0,
      }
    );
    nextX = clamped.x;
    nextY = clamped.y;
  }

  // Persist visual styles & DOM config attributes on the moved figure
  if (isPicture) {
    applyImageWrapStylesToElement(figureEl, {
      wrapMode: effectiveWrap,
      alignment: nextAlignment || "left",
      width,
      x: nextX,
      y: nextY,
    });
    updateFigureDOMConfigAttr(figureEl, "data-picture-config", {
      x: nextX,
      y: nextY,
      ...(nextAlignment ? { alignment: nextAlignment } : {}),
      selected: true,
    });
  } else if (isIcon) {
    applyImageWrapStylesToElement(figureEl, {
      wrapMode: effectiveWrap,
      alignment: nextAlignment || "left",
      width,
      x: nextX,
      y: nextY,
    });
    updateFigureDOMConfigAttr(figureEl, "data-icon-config", {
      x: nextX,
      y: nextY,
      wrapMode: effectiveWrap,
      ...(nextAlignment ? { alignment: nextAlignment } : {}),
    });
  } else if (isShape) {
    applyImageWrapStylesToElement(figureEl, {
      wrapMode: effectiveWrap,
      alignment: nextAlignment || "left",
      width,
      x: nextX,
      y: nextY,
    });
    updateFigureDOMConfigAttr(figureEl, "data-shape-config", {
      x: nextX,
      y: nextY,
      wrapMode: effectiveWrap,
      ...(nextAlignment ? { alignment: nextAlignment } : {}),
      selected: true,
    });
  } else if (isSmartArt) {
    applyImageWrapStylesToElement(figureEl, {
      wrapMode: effectiveWrap,
      alignment: nextAlignment || "center",
      width,
      x: nextX,
      y: nextY,
    });
    updateFigureDOMConfigAttr(figureEl, "data-smartart-config", {
      wrapMode: effectiveWrap,
      ...(nextAlignment ? { alignment: nextAlignment } : {}),
      position: { x: nextX, y: nextY },
    });
  } else if (isChart) {
    figureEl.style.left = `${nextX}px`;
    figureEl.style.top = `${nextY}px`;
    figureEl.style.transform = "none";
    updateFigureDOMConfigAttr(figureEl, "data-chart-config", {
      wrapMode: effectiveWrap,
      ...(nextAlignment ? { alignment: nextAlignment } : {}),
      position: { x: nextX, y: nextY },
    });
  }

  // Sync both source and target pages with DocumentModel
  sourcePageEl.dispatchEvent(new Event("input", { bubbles: true }));
  targetPageEl.dispatchEvent(new Event("input", { bubbles: true }));

  selectFigureElement(figureEl, { additive: false, focus: true });
  window.dispatchEvent(
    new CustomEvent(FIGURE_REPOSITIONED_EVENT, {
      detail: { figureEl, x: nextX, y: nextY, alignment: nextAlignment },
    })
  );

  return { x: nextX, y: nextY, alignment: nextAlignment };
}
