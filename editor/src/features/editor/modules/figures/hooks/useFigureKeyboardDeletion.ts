/**
 * --------------------------------------------------------
 * Module: Figures
 * Feature: Centralized Keyboard Deletion & Selection Hook
 * Description:
 * Registers a single workspace-level selection and keyboard deletion handler
 * for all inserted figure categories (SmartArt, Icons, Pictures/Images,
 * Charts, Shapes, and generic Figures).
 * --------------------------------------------------------
 */

import { useEffect } from "react";
import {
  FIGURE_FOCUS_EVENT,
  FIGURE_SELECTOR,
  clearAllFigureSelections,
  deleteFigureElements,
  ensureFigureFocusable,
  findFigureElement,
  getFiguresInSelectionRange,
  getSelectedFigureElements,
  isFigureSelected,
  isImportedPdfImage,
  isInsideEditableDocumentPage,
  isInsideEditorUi,
  isSpecializedFigure,
  isTextEditingElement,
  rangeHasTextOutsideFigures,
  selectFigureElement,
} from "../utils/figureSelection";

interface UseFigureKeyboardDeletionOptions {
  enabled: boolean;
}

function isPointOverTextGlyph(clientX: number, clientY: number): boolean {
  try {
    const doc = document as Document & {
      caretRangeFromPoint?: (x: number, y: number) => Range | null;
      caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    };
    let node: Node | null = null;
    let offset = 0;
    if (doc.caretRangeFromPoint) {
      const r = doc.caretRangeFromPoint(clientX, clientY);
      if (r) {
        node = r.startContainer;
        offset = r.startOffset;
      }
    } else if (doc.caretPositionFromPoint) {
      const p = doc.caretPositionFromPoint(clientX, clientY);
      if (p) {
        node = p.offsetNode;
        offset = p.offset;
      }
    }
    if (!node || node.nodeType !== Node.TEXT_NODE) return false;
    const textNode = node as Text;
    if (!textNode.data.trim()) return false;
    const idx = Math.max(0, Math.min(offset, textNode.data.length - 1));
    const charRange = document.createRange();
    charRange.setStart(textNode, idx);
    charRange.setEnd(textNode, Math.min(textNode.data.length, idx + 1));
    const rect = charRange.getBoundingClientRect();
    return (
      rect.width > 0 &&
      clientX >= rect.left - 2 &&
      clientX <= rect.right + 2 &&
      clientY >= rect.top - 2 &&
      clientY <= rect.bottom + 2
    );
  } catch {
    return false;
  }
}

function findBehindFigureAtPoint(target: EventTarget | null, clientX: number, clientY: number): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const pageEl = target.closest('[data-editor-page][contenteditable="true"]');
  if (!pageEl) return null;
  const behindFigs = Array.from(
    pageEl.querySelectorAll<HTMLElement>('[data-wrap-mode="behind"], [data-chart-wrap="behind"]')
  );
  for (let i = behindFigs.length - 1; i >= 0; i--) {
    const fig = behindFigs[i];
    const rect = fig.getBoundingClientRect();
    if (clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom) {
      if (!isPointOverTextGlyph(clientX, clientY)) {
        return fig;
      }
    }
  }
  return null;
}

/**
 * Attaches centralized capture-phase pointer, focus, and keyboard listeners
 * for figure selection (mouse + keyboard) and Backspace/Delete deletion.
 */
export function useFigureKeyboardDeletion({ enabled }: UseFigureKeyboardDeletionOptions): void {
  useEffect(() => {
    if (!enabled) return;

    const handlePointerDownCapture = (e: PointerEvent) => {
      if (isInsideEditorUi(e.target)) {
        return;
      }

      const directFig = findFigureElement(e.target);
      const behindFig = !directFig ? findBehindFigureAtPoint(e.target, e.clientX, e.clientY) : null;
      const figEl = directFig || behindFig;
      if (!figEl) {
        clearAllFigureSelections();
        return;
      }

      ensureFigureFocusable(figEl);

      // Specialized modules (Picture, Icon, Shape, Chart, SmartArt) manage their
      // own pointer selection + context sync; handle generic .editor-figure and
      // occluded "Behind Text" hit-tests here.
      if (behindFig || !isSpecializedFigure(figEl)) {
        if (isTextEditingElement(e.target) || (e.target instanceof Element && e.target.closest("button"))) {
          if (!behindFig) {
            selectFigureElement(figEl, { additive: false, focus: false });
            return;
          }
        }
        e.preventDefault();
        selectFigureElement(figEl, {
          additive: e.shiftKey || e.ctrlKey || e.metaKey,
          focus: true,
        });
      }
    };

    const handleFocusIn = (e: FocusEvent) => {
      const target = e.target;
      if (!(target instanceof HTMLElement)) return;
      if (
        target.matches(FIGURE_SELECTOR) &&
        isInsideEditableDocumentPage(target) &&
        !isImportedPdfImage(target)
      ) {
        if (!isFigureSelected(target)) {
          selectFigureElement(target, { additive: false, focus: false });
        }
        window.dispatchEvent(
          new CustomEvent(FIGURE_FOCUS_EVENT, {
            detail: { figureEl: target },
          })
        );
      }
    };

    const handleKeyDownCapture = (e: KeyboardEvent) => {
      const activeEl = document.activeElement;

      // Escape clears figure selection when no dialog/text editor is active
      if (e.key === "Escape") {
        if (document.querySelector('[role="dialog"], [aria-modal="true"]')) {
          return;
        }
        if (isTextEditingElement(e.target) || isTextEditingElement(activeEl)) {
          return;
        }
        const selected = getSelectedFigureElements();
        if (selected.length > 0) {
          const parentPage = selected[0].closest<HTMLElement>('[data-editor-page][contenteditable="true"]');
          clearAllFigureSelections();
          if (parentPage && activeEl instanceof Element && activeEl.closest(FIGURE_SELECTOR)) {
            try {
              parentPage.focus({ preventScroll: true });
            } catch {
              // ignore
            }
          }
        }
        return;
      }

      // Clear post-insert figure selection if user starts typing or moves caret in text
      if (
        activeEl instanceof HTMLElement &&
        activeEl.matches('[data-editor-page][contenteditable="true"]') &&
        !isTextEditingElement(e.target)
      ) {
        const isTyping = !e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1;
        const isCaretMove =
          !e.shiftKey &&
          (e.key === "ArrowLeft" ||
            e.key === "ArrowRight" ||
            e.key === "ArrowUp" ||
            e.key === "ArrowDown" ||
            e.key === "Enter");
        if ((isTyping || isCaretMove) && getSelectedFigureElements().length > 0) {
          clearAllFigureSelections();
        }
      }

      // Only handle plain Backspace or Delete keys
      if (e.key !== "Backspace" && e.key !== "Delete") {
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) {
        return;
      }
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) {
        return;
      }
      if (isTextEditingElement(e.target) || isTextEditingElement(activeEl)) {
        return;
      }

      const explicitlySelected = getSelectedFigureElements();
      let rangeSelected: HTMLElement[] = [];

      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
        const range = sel.getRangeAt(0);
        const figuresInRange = getFiguresInSelectionRange(range);
        if (figuresInRange.length > 0 && !rangeHasTextOutsideFigures(range)) {
          rangeSelected = figuresInRange;
        }
      }

      const toDelete = Array.from(new Set([...explicitlySelected, ...rangeSelected]));
      if (toDelete.length === 0) {
        // No figure object is selected -> preserve normal text-editing behavior
        return;
      }

      e.preventDefault();
      e.stopPropagation();

      deleteFigureElements(toDelete, {
        direction: e.key === "Backspace" ? "backward" : "forward",
      });
    };

    window.addEventListener("pointerdown", handlePointerDownCapture, true);
    document.addEventListener("focusin", handleFocusIn);
    window.addEventListener("keydown", handleKeyDownCapture, true);

    return () => {
      window.removeEventListener("pointerdown", handlePointerDownCapture, true);
      document.removeEventListener("focusin", handleFocusIn);
      window.removeEventListener("keydown", handleKeyDownCapture, true);
    };
  }, [enabled]);
}
