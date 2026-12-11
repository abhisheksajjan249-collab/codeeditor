/**
 * --------------------------------------------------------
 * Module: Figures
 * Feature: Unified Figure Selection & Deletion Utilities
 * Description:
 * Shared selection, range inspection, and DOM/state deletion helpers
 * across all figure categories: SmartArt, Icons, Pictures/Images,
 * Charts, Shapes, and generic Figures.
 * --------------------------------------------------------
 */

export const FIGURE_SELECTOR =
  '.editor-figure, figure[data-picture-figure="true"], figure[data-icon-figure="true"], figure[data-shape-figure="true"], figure[data-chart-figure="true"], figure[data-smartart-figure="true"]';

export const FIGURE_SELECTION_EVENT = "pf-figure-selection-change";
export const FIGURE_DELETE_EVENT = "pf-figure-elements-deleted";
export const FIGURE_FOCUS_EVENT = "pf-figure-focused";

const SPECIALIZED_FIGURE_CLASSES = [
  "editor-picture-figure",
  "editor-icon-figure",
  "editor-shape-figure",
  "editor-chart-figure",
  "editor-smartart-figure",
] as const;

const EDITABLE_PAGE_SELECTOR =
  '[data-editor-page][contenteditable="true"], [contenteditable="true"][data-page-id]:not([data-hf-type])';

function toElement(node: EventTarget | Node | null): Element | null {
  if (!node) return null;
  if (node instanceof Element) return node;
  if (node instanceof Node) return node.parentElement;
  return null;
}

export function isImportedPdfImage(el: Element): boolean {
  return (
    el.matches('img[data-imported-pdf-page="true"]') ||
    Boolean(el.querySelector('img[data-imported-pdf-page="true"]'))
  );
}

export function isInsideEditableDocumentPage(el: Element): boolean {
  if (el.closest("[data-hf-container]") || el.closest("[data-hf-type]")) {
    return false;
  }
  return Boolean(el.closest(EDITABLE_PAGE_SELECTOR));
}

export function isSpecializedFigure(figureEl: HTMLElement): boolean {
  return SPECIALIZED_FIGURE_CLASSES.some((cls) => figureEl.classList.contains(cls));
}

/**
 * Resolves a DOM node or event target to its enclosing document figure element.
 */
export function findFigureElement(target: EventTarget | Node | null): HTMLElement | null {
  const el = toElement(target);
  if (!el) return null;
  const fig = el.closest(FIGURE_SELECTOR) as HTMLElement | null;
  if (!fig) return null;
  if (!isInsideEditableDocumentPage(fig) || isImportedPdfImage(fig)) {
    return null;
  }
  return fig;
}

/**
 * Returns all top-level deletable figure elements inside editable document pages.
 */
export function getAllDocumentFigures(): HTMLElement[] {
  const pages = Array.from(document.querySelectorAll<HTMLElement>(EDITABLE_PAGE_SELECTOR)).filter(
    (page) => !page.hasAttribute("data-hf-type") && !page.closest("[data-hf-container]")
  );

  const figures: HTMLElement[] = [];
  const seen = new Set<HTMLElement>();

  pages.forEach((page) => {
    page.querySelectorAll<HTMLElement>(FIGURE_SELECTOR).forEach((fig) => {
      if (seen.has(fig)) return;
      if (isImportedPdfImage(fig)) return;
      // Skip nested figure inside another figure (keep outermost owner)
      const parentFig = fig.parentElement?.closest(FIGURE_SELECTOR);
      if (parentFig && page.contains(parentFig)) return;
      seen.add(fig);
      figures.push(fig);
    });
  });

  return figures;
}

export function getFigureElementId(figureEl: HTMLElement): string | null {
  return (
    figureEl.getAttribute("data-chart-id") ||
    figureEl.getAttribute("data-smartart-id") ||
    figureEl.getAttribute("data-picture-id") ||
    figureEl.getAttribute("data-icon-id") ||
    figureEl.getAttribute("data-shape-id") ||
    figureEl.getAttribute("id") ||
    null
  );
}

export function isFigureSelected(figureEl: HTMLElement | null): boolean {
  if (!figureEl) return false;
  return (
    figureEl.getAttribute("data-figure-selected") === "true" ||
    figureEl.getAttribute("data-picture-selected") === "true" ||
    figureEl.getAttribute("data-shape-selected") === "true"
  );
}

export function setFigureSelectedAttribute(figureEl: HTMLElement, selected: boolean): void {
  const value = selected ? "true" : "false";
  figureEl.setAttribute("data-figure-selected", value);

  if (
    figureEl.hasAttribute("data-picture-figure") ||
    figureEl.classList.contains("editor-picture-figure") ||
    figureEl.hasAttribute("data-picture-selected")
  ) {
    figureEl.setAttribute("data-picture-selected", value);
  }

  if (
    figureEl.hasAttribute("data-shape-figure") ||
    figureEl.classList.contains("editor-shape-figure") ||
    figureEl.hasAttribute("data-shape-selected")
  ) {
    figureEl.setAttribute("data-shape-selected", value);
  }
}

export function ensureFigureFocusable(figureEl: HTMLElement): void {
  if (!figureEl.hasAttribute("tabindex")) {
    figureEl.setAttribute("tabindex", "0");
  }
  if (!figureEl.style.outline) {
    figureEl.style.outline = "none";
  }
}

export function emitFigureSelectionChange(): void {
  window.dispatchEvent(new CustomEvent(FIGURE_SELECTION_EVENT));
}

/**
 * Selects a figure element (or toggles it when `additive` is true) and synchronizes
 * DOM selection attributes across all document figures.
 */
export function selectFigureElement(
  figureEl: HTMLElement,
  options?: { additive?: boolean; focus?: boolean }
): boolean {
  if (!figureEl.isConnected || isImportedPdfImage(figureEl)) {
    return false;
  }

  const additive = options?.additive ?? false;
  const shouldFocus = options?.focus ?? true;

  ensureFigureFocusable(figureEl);

  if (!additive) {
    const allFigures = getAllDocumentFigures();
    allFigures.forEach((fig) => {
      setFigureSelectedAttribute(fig, fig === figureEl);
    });
    if (!allFigures.includes(figureEl)) {
      setFigureSelectedAttribute(figureEl, true);
    }
  } else {
    const nextState = !isFigureSelected(figureEl);
    setFigureSelectedAttribute(figureEl, nextState);
  }

  const nowSelected = isFigureSelected(figureEl);

  if (shouldFocus && nowSelected) {
    const activeEl = document.activeElement;
    const isEditingInnerText =
      activeEl instanceof Element &&
      figureEl.contains(activeEl) &&
      isTextEditingElement(activeEl);

    if (!isEditingInnerText) {
      try {
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0) {
          sel.removeAllRanges();
        }
      } catch {
        // ignore
      }
      try {
        figureEl.focus({ preventScroll: true });
      } catch {
        // ignore
      }
    }
  }

  emitFigureSelectionChange();
  return nowSelected;
}

/**
 * Clears selection state from all document figure elements.
 */
export function clearAllFigureSelections(options?: { emit?: boolean }): void {
  const all = new Set<HTMLElement>(getAllDocumentFigures());
  document
    .querySelectorAll<HTMLElement>(
      '[data-figure-selected="true"], [data-picture-selected="true"], [data-shape-selected="true"]'
    )
    .forEach((el) => all.add(el));

  let changed = false;
  all.forEach((fig) => {
    if (isFigureSelected(fig)) {
      changed = true;
    }
    setFigureSelectedAttribute(fig, false);
  });

  if (options?.emit !== false && changed) {
    emitFigureSelectionChange();
  }
}

export function getSelectedFigureElements(): HTMLElement[] {
  return getAllDocumentFigures().filter((fig) => isFigureSelected(fig));
}

/**
 * Returns true when the target/active element is a text-editing surface
 * (form inputs, dialogs, headers/footers, SmartArt/Chart text editors, or figure captions)
 * where Backspace/Delete must edit text rather than delete a figure object.
 */
export function isTextEditingElement(target: EventTarget | Node | null): boolean {
  const el = toElement(target);
  if (!el) return false;

  if (el.closest("input, textarea, select")) return true;
  if (el.closest('[role="dialog"], [aria-modal="true"]')) return true;
  if (el.closest("[data-hf-container], [data-hf-type]")) return true;
  if (
    el.closest(
      '[data-smartart-text-editor], [data-smartart-text-pane], .chart-spreadsheet-editor, figcaption'
    )
  ) {
    return true;
  }

  if (el instanceof HTMLElement && el.isContentEditable) {
    // Contenteditable inside a figure (e.g. figcaption, shape text) is text editing,
    // whereas the outer figure container itself may inherit contentEditable from its page.
    const closestFigure = el.closest(FIGURE_SELECTOR);
    if (closestFigure && el !== closestFigure) return true;
    // Contenteditable outside document pages (e.g. another editor widget)
    if (!el.closest(EDITABLE_PAGE_SELECTOR)) return true;
  }

  return false;
}

/**
 * Returns true if the pointer target belongs to editor chrome (ribbon, toolbars, menus, modals)
 * that should NOT clear an active figure selection when clicked.
 */
export function isInsideEditorUi(target: EventTarget | Node | null): boolean {
  const el = toElement(target);
  if (!el) return false;

  return Boolean(
    el.closest(
      '[data-editor-ui], [data-ribbon], [role="toolbar"], [role="dialog"], [aria-modal="true"], [role="menu"], [role="listbox"], [data-slot="dropdown-menu-content"], [data-slot="popover-content"], .ribbon-toolbar, header, nav'
    )
  );
}

/**
 * Returns all figures strictly overlapped by a non-collapsed DOM Range.
 */
export function getFiguresInSelectionRange(range: Range): HTMLElement[] {
  if (range.collapsed) return [];

  const commonEl = toElement(range.commonAncestorContainer);
  if (commonEl && isTextEditingElement(commonEl)) {
    return [];
  }

  return getAllDocumentFigures().filter((fig) => {
    try {
      const figRange = document.createRange();
      figRange.selectNode(fig);
      const endsAfterFigStart =
        range.compareBoundaryPoints(Range.START_TO_END, figRange) > 0;
      const startsBeforeFigEnd =
        range.compareBoundaryPoints(Range.END_TO_START, figRange) < 0;
      if (!endsAfterFigStart || !startsBeforeFigEnd) return false;

      // Ensure selection isn't solely inside an editable caption/input of the figure
      if (fig.contains(range.commonAncestorContainer) && range.commonAncestorContainer !== fig) {
        const ancEl = toElement(range.commonAncestorContainer);
        if (ancEl && isTextEditingElement(ancEl)) return false;
      }
      return true;
    } catch {
      return false;
    }
  });
}

/**
 * Returns true if a non-collapsed Range includes non-whitespace text or table cells outside figures.
 */
export function rangeHasTextOutsideFigures(range: Range): boolean {
  if (range.collapsed) return false;

  const root = range.commonAncestorContainer;
  const rootEl = toElement(root);
  if (!rootEl) return false;

  // Check if any non-figure table cells overlap the range
  if (rootEl.closest("td, th")) return true;

  const walkerRoot = root.nodeType === Node.TEXT_NODE ? rootEl : root;
  const walker = document.createTreeWalker(walkerRoot, NodeFilter.SHOW_TEXT);
  let node: Node | null;

  while ((node = walker.nextNode())) {
    const textNode = node as Text;
    const parentEl = textNode.parentElement;
    if (!parentEl) continue;
    if (parentEl.closest(FIGURE_SELECTOR)) continue;

    let intersects: boolean;
    try {
      intersects = range.intersectsNode(textNode);
    } catch {
      intersects = false;
    }
    if (!intersects) continue;

    let slice = textNode.data;
    if (textNode === range.startContainer && textNode === range.endContainer) {
      slice = textNode.data.slice(range.startOffset, range.endOffset);
    } else if (textNode === range.startContainer) {
      slice = textNode.data.slice(range.startOffset);
    } else if (textNode === range.endContainer) {
      slice = textNode.data.slice(0, range.endOffset);
    }

    if (slice.replace(/[\u200B\u200C\uFEFF\u00AD\u00A0\s]/g, "").length > 0) {
      return true;
    }
  }

  return false;
}

function findSurvivingSibling(
  startEl: HTMLElement,
  direction: "prev" | "next",
  toDeleteSet: Set<HTMLElement>
): HTMLElement | null {
  let curr: Element | null =
    direction === "prev" ? startEl.previousElementSibling : startEl.nextElementSibling;
  while (curr) {
    if (curr instanceof HTMLElement && !toDeleteSet.has(curr)) {
      return curr;
    }
    curr = direction === "prev" ? curr.previousElementSibling : curr.nextElementSibling;
  }
  return null;
}

function placeCaretInElement(
  pageEl: HTMLElement,
  targetEl: HTMLElement,
  at: "start" | "end"
): void {
  try {
    pageEl.focus({ preventScroll: true });
  } catch {
    // ignore
  }

  try {
    const sel = window.getSelection();
    if (!sel) return;
    const range = document.createRange();

    if (
      targetEl !== pageEl &&
      (targetEl.matches(FIGURE_SELECTOR) || targetEl.getAttribute("contenteditable") === "false")
    ) {
      if (at === "start") {
        range.setStartBefore(targetEl);
      } else {
        range.setStartAfter(targetEl);
      }
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
      return;
    }

    if (at === "start") {
      let node: Node = targetEl.firstChild || targetEl;
      while (node.firstChild && node.nodeType !== Node.TEXT_NODE) {
        node = node.firstChild;
      }
      if (node.nodeType === Node.TEXT_NODE) {
        range.setStart(node, 0);
        range.collapse(true);
      } else {
        range.selectNodeContents(targetEl);
        range.collapse(true);
      }
    } else {
      let node: Node = targetEl.lastChild || targetEl;
      while (node.lastChild && node.nodeType !== Node.TEXT_NODE) {
        node = node.lastChild;
      }
      if (node.nodeType === Node.TEXT_NODE) {
        range.setStart(node, node.textContent?.length ?? 0);
        range.collapse(true);
      } else {
        range.selectNodeContents(targetEl);
        range.collapse(false);
      }
    }

    sel.removeAllRanges();
    sel.addRange(range);
  } catch {
    // ignore
  }
}

/**
 * Removes the specified figure elements from the editor DOM, clears stale selections,
 * restores a safe caret position, and dispatches `input` on affected pages so document
 * state and undo/redo history stay synchronized.
 */
export function deleteFigureElements(
  figureEls: HTMLElement[],
  options?: {
    direction?: "backward" | "forward";
    onAfterDelete?: (deletedIds: string[]) => void;
  }
): boolean {
  const uniqueTargets = Array.from(new Set(figureEls)).filter(
    (el) => el.isConnected && !isImportedPdfImage(el)
  );
  if (uniqueTargets.length === 0) return false;

  const deleteSet = new Set<HTMLElement>(uniqueTargets);
  const direction = options?.direction ?? "backward";

  const anchorFig =
    direction === "backward" ? uniqueTargets[0] : uniqueTargets[uniqueTargets.length - 1];
  const anchorPage = anchorFig.closest<HTMLElement>(EDITABLE_PAGE_SELECTOR);
  const anchorParent = anchorFig.parentElement;
  const prevNode = anchorFig.previousSibling;
  const nextNode = anchorFig.nextSibling;
  const prevSibling = findSurvivingSibling(anchorFig, "prev", deleteSet);
  const nextSibling = findSurvivingSibling(anchorFig, "next", deleteSet);

  const affectedPages = new Set<HTMLElement>();
  const deletedIds: string[] = [];

  uniqueTargets.forEach((figEl) => {
    const id = getFigureElementId(figEl);
    if (id) deletedIds.push(id);

    const pageEl = figEl.closest<HTMLElement>(EDITABLE_PAGE_SELECTOR);
    if (pageEl) {
      affectedPages.add(pageEl);
    }

    const parent = figEl.parentElement;
    figEl.remove();

    if (parent && pageEl && parent !== pageEl && parent.tagName === "P" && parent.childNodes.length === 0) {
      if (pageEl.children.length > 1) {
        parent.remove();
      } else {
        parent.innerHTML = "<br>";
      }
    }
  });

  // Clear selection flags across all remaining figures without emitting prematurely
  clearAllFigureSelections({ emit: false });

  // Ensure affected pages remain valid editable containers
  affectedPages.forEach((pageEl) => {
    if (pageEl.children.length === 0 && !(pageEl.textContent || "").trim()) {
      pageEl.innerHTML = "<p><br></p>";
    }
  });

  // Place caret cleanly at the deletion site in the primary affected page
  if (anchorPage && anchorPage.isConnected) {
    if (
      anchorParent &&
      anchorParent !== anchorPage &&
      anchorParent.isConnected &&
      ((prevNode && prevNode.isConnected && !(prevNode instanceof HTMLElement && deleteSet.has(prevNode))) ||
        (nextNode && nextNode.isConnected && !(nextNode instanceof HTMLElement && deleteSet.has(nextNode))))
    ) {
      try {
        anchorPage.focus({ preventScroll: true });
        const sel = window.getSelection();
        if (sel) {
          const r = document.createRange();
          if (direction === "backward" && prevNode && prevNode.isConnected && anchorParent.contains(prevNode)) {
            if (prevNode.nodeType === Node.TEXT_NODE) {
              r.setStart(prevNode, (prevNode as Text).data.length);
            } else {
              r.setStartAfter(prevNode);
            }
          } else if (nextNode && nextNode.isConnected && anchorParent.contains(nextNode)) {
            if (nextNode.nodeType === Node.TEXT_NODE) {
              r.setStart(nextNode, 0);
            } else {
              r.setStartBefore(nextNode);
            }
          } else {
            r.selectNodeContents(anchorParent);
            r.collapse(false);
          }
          r.collapse(true);
          sel.removeAllRanges();
          sel.addRange(r);
        }
      } catch {
        // fallback below
      }
    } else if (direction === "backward" && prevSibling && prevSibling.isConnected) {
      placeCaretInElement(anchorPage, prevSibling, "end");
    } else if (nextSibling && nextSibling.isConnected) {
      placeCaretInElement(anchorPage, nextSibling, "start");
    } else if (prevSibling && prevSibling.isConnected) {
      placeCaretInElement(anchorPage, prevSibling, "end");
    } else {
      const fallback = (anchorPage.firstElementChild as HTMLElement | null) || anchorPage;
      placeCaretInElement(anchorPage, fallback, "start");
    }
  }

  // Notify affected pages so documentModel and undo history update immediately
  affectedPages.forEach((pageEl) => {
    pageEl.dispatchEvent(new Event("input", { bubbles: true }));
  });

  options?.onAfterDelete?.(deletedIds);

  window.dispatchEvent(
    new CustomEvent(FIGURE_DELETE_EVENT, {
      detail: { deletedIds },
    })
  );
  emitFigureSelectionChange();

  return true;
}
