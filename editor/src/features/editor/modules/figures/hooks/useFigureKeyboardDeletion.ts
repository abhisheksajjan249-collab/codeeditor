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
  ensureFigureFocusable,
  findFigureElement,
  isFigureSelected,
  isImportedPdfImage,
  isInsideEditableDocumentPage,
  isInsideEditorUi,
  isSpecializedFigure,
  isTextEditingElement,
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

    window.addEventListener("pointerdown", handlePointerDownCapture, true);
    document.addEventListener("focusin", handleFocusIn);

    return () => {
      window.removeEventListener("pointerdown", handlePointerDownCapture, true);
      document.removeEventListener("focusin", handleFocusIn);
    };
  }, [enabled]);
}
