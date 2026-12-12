/**
 * Centralized Microsoft Word-style Keyboard Shortcuts Hook
 *
 * Single source of truth for editor keyboard interactions across Windows/Linux (Ctrl)
 * and macOS (Cmd). Initialized once at EditorLayout root so shortcuts never
 * duplicate across multi-page Workspace instances.
 */

import { useEffect, useRef } from "react";
import { useEditor } from "@/features/editor/hooks/useEditor";
import { useDocumentModel } from "@/features/editor/store/documentModel";
import { useHeaderFooter } from "@/features/editor/modules/document/context/HeaderFooterContext";
import { printService } from "@/features/editor/services/printService";
import { FONT_SIZES } from "@/features/editor/components/ribbon/constant";
import {
  FIGURE_SELECTOR,
  clearAllFigureSelections,
  deleteFigureElements,
  getFiguresInSelectionRange,
  getSelectedFigureElements,
  isTextEditingElement,
  rangeHasTextOutsideFigures,
  selectFigureElement,
} from "@/features/editor/modules/figures/utils/figureSelection";
import {
  FIGURE_REPOSITIONED_EVENT,
  FIGURE_RESIZED_EVENT,
  clampFigureDimensions,
  clampFigureOffset,
  triggerWorkspaceReflow,
} from "@/features/editor/modules/figures/utils/figurePositioning";
import {
  applyImageWrapStylesToElement,
  isAbsoluteLayerWrapMode,
  normalizeImageWrapMode,
  type ImageWrapAlignment,
} from "@/features/editor/modules/figures/utils/imageWrap";

const EDITABLE_PAGE_QUERY =
  '[data-editor-page][contenteditable="true"], [contenteditable="true"][data-page-id]:not([data-hf-type])';

const NUMERIC_FONT_SIZES = FONT_SIZES.map((s) => Number(s.label)).filter((n) => Number.isFinite(n));
const FIGURE_NUDGE_STEP_PX = 8;
const FIGURE_RESIZE_STEP_PX = 8;

interface CopiedFigurePayload {
  html: string;
  configAttr: string | null;
  type: "picture" | "shape" | "icon" | "chart" | "smartart" | "generic";
}

function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  return (
    /mac|iphone|ipad|ipod/i.test(navigator.platform || "") ||
    /mac|iphone|ipad|ipod/i.test(nav.userAgentData?.platform || "")
  );
}

function hasPrimaryModifier(e: KeyboardEvent): boolean {
  return isMacPlatform() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
}

function isNativeInputElement(el: EventTarget | Node | null): boolean {
  if (!(el instanceof Element)) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

function isModalDialogOpen(): boolean {
  return Boolean(document.querySelector('[role="dialog"], [aria-modal="true"]'));
}

function isOpenDropdownMenu(): boolean {
  return Boolean(
    document.querySelector(
      '[role="listbox"], [role="menu"], [data-slot="select-content"], [data-slot="dropdown-menu-content"], [data-slot="popover-content"][data-state="open"]'
    )
  );
}

function getWritingPageElements(): HTMLElement[] {
  return Array.from(new Set(Array.from(document.querySelectorAll<HTMLElement>(EDITABLE_PAGE_QUERY)))).filter(
    (el) => !el.hasAttribute("data-hf-type") && !el.closest("[data-hf-container]")
  );
}

function getCaretContainerElement(): HTMLElement | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const node = sel.anchorNode;
  if (!node) return null;
  return node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement;
}

function isInsideEditorCanvas(target: EventTarget | null, activeEl: Element | null): boolean {
  const targetEl = target instanceof Element ? target : null;
  return Boolean(
    targetEl?.closest("[data-editor-page]") ||
      targetEl?.closest("[data-hf-container]") ||
      targetEl?.closest(FIGURE_SELECTOR) ||
      activeEl?.closest("[data-editor-page]") ||
      activeEl?.closest("[data-hf-container]") ||
      activeEl?.closest(FIGURE_SELECTOR)
  );
}

function isOutsideEditorWorkspace(target: EventTarget | null, activeEl: Element | null): boolean {
  const root = document.querySelector("[data-editor-layout='true']");
  if (!root) return false;
  const targetEl = target instanceof Node ? target : null;
  if (targetEl && targetEl !== document && targetEl !== document.body && targetEl !== document.documentElement) {
    return !root.contains(targetEl);
  }
  if (activeEl && activeEl !== document.body && activeEl !== document.documentElement) {
    return !root.contains(activeEl);
  }
  return false;
}

function getFirstTextPosition(root: HTMLElement): { node: Node; offset: number } {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const parentEl = node.parentElement;
    if (parentEl?.closest("[data-heading-number], [contenteditable='false']")) continue;
    return { node, offset: 0 };
  }
  let target: Node = root.firstChild || root;
  while (target.firstChild && (target as HTMLElement).getAttribute?.("contenteditable") !== "false") {
    target = target.firstChild;
  }
  return { node: target, offset: 0 };
}

function getLastTextPosition(root: HTMLElement): { node: Node; offset: number } {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let lastText: Text | null = null;
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const parentEl = node.parentElement;
    if (parentEl?.closest("[data-heading-number], [contenteditable='false']")) continue;
    lastText = node as Text;
  }
  if (lastText) {
    return { node: lastText, offset: lastText.data.length };
  }
  let target: Node = root.lastChild || root;
  while (target.lastChild && (target as HTMLElement).getAttribute?.("contenteditable") !== "false") {
    target = target.lastChild;
  }
  const offset = target.nodeType === Node.TEXT_NODE ? (target.textContent?.length || 0) : target.childNodes.length;
  return { node: target, offset };
}

function placeCaretAtPageBoundary(
  pageEl: HTMLElement,
  at: "start" | "end",
  setActivePage: (id: string) => void
): void {
  const pageId = pageEl.getAttribute("data-page-id");
  if (pageId) {
    setActivePage(pageId);
  }

  try {
    pageEl.focus({ preventScroll: true });
  } catch {
    // ignore
  }

  const pos = at === "start" ? getFirstTextPosition(pageEl) : getLastTextPosition(pageEl);
  const sel = window.getSelection();
  if (sel) {
    try {
      const range = document.createRange();
      range.setStart(pos.node, pos.offset);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
    } catch {
      // ignore
    }
  }

  const section = pageEl.closest("section[data-page-id]") || pageEl;
  section.scrollIntoView({ behavior: "smooth", block: at === "start" ? "start" : "end" });
}

function extendSelectionToDocumentBoundary(
  targetPageEl: HTMLElement,
  boundary: "start" | "end",
  setActivePage: (id: string) => void
): void {
  const sel = window.getSelection();
  if (!sel) return;

  let anchorNode: Node | null = sel.anchorNode;
  let anchorOffset = sel.anchorOffset;

  if (!anchorNode) {
    const fallback = getFirstTextPosition(targetPageEl);
    anchorNode = fallback.node;
    anchorOffset = fallback.offset;
  }

  const pos = boundary === "start" ? getFirstTextPosition(targetPageEl) : getLastTextPosition(targetPageEl);

  try {
    sel.setBaseAndExtent(anchorNode, anchorOffset, pos.node, pos.offset);
  } catch {
    try {
      const range = document.createRange();
      if (boundary === "start") {
        range.setStart(pos.node, pos.offset);
        range.setEnd(anchorNode, anchorOffset);
      } else {
        range.setStart(anchorNode, anchorOffset);
        range.setEnd(pos.node, pos.offset);
      }
      sel.removeAllRanges();
      sel.addRange(range);
    } catch {
      // ignore
    }
  }

  const pageId = targetPageEl.getAttribute("data-page-id");
  if (pageId) {
    setActivePage(pageId);
  }

  const section = targetPageEl.closest("section[data-page-id]") || targetPageEl;
  section.scrollIntoView({ behavior: "smooth", block: boundary === "start" ? "start" : "end" });
}

function getSelectionFontSizePt(fallbackPt = 11): number {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return fallbackPt;

  const node: Node | null = sel.anchorNode;
  if (!node) return fallbackPt;
  let el: HTMLElement | null =
    node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as HTMLElement);

  while (el && el.nodeType === Node.ELEMENT_NODE) {
    if (el.style?.fontSize) {
      const parsed = parseFloat(el.style.fontSize);
      if (Number.isFinite(parsed) && parsed > 0) {
        if (el.style.fontSize.toLowerCase().includes("px")) {
          return Math.round((parsed * 72) / 96);
        }
        return Math.round(parsed);
      }
    }
    if (el.hasAttribute("data-editor-page")) break;
    el = el.parentElement;
  }

  const anchorEl =
    sel.anchorNode?.nodeType === Node.TEXT_NODE
      ? sel.anchorNode.parentElement
      : (sel.anchorNode as HTMLElement | null);
  if (anchorEl) {
    const px = parseFloat(window.getComputedStyle(anchorEl).fontSize);
    if (Number.isFinite(px) && px > 0) {
      return Math.round((px * 72) / 96);
    }
  }
  return fallbackPt;
}

function getSteppedFontSize(currentPt: number, direction: "up" | "down"): number {
  if (direction === "up") {
    const next = NUMERIC_FONT_SIZES.find((size) => size > currentPt);
    return next ?? NUMERIC_FONT_SIZES[NUMERIC_FONT_SIZES.length - 1] ?? 72;
  }
  for (let i = NUMERIC_FONT_SIZES.length - 1; i >= 0; i--) {
    if (NUMERIC_FONT_SIZES[i] < currentPt) {
      return NUMERIC_FONT_SIZES[i];
    }
  }
  return NUMERIC_FONT_SIZES[0] ?? 8;
}

function parseFigureConfig(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    try {
      return JSON.parse(decodeURIComponent(raw)) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
}

function serializeFigureConfig(cfg: Record<string, unknown>): string {
  return encodeURIComponent(JSON.stringify(cfg));
}

function nudgeSelectedFigures(figures: HTMLElement[], dx: number, dy: number): boolean {
  let updated = false;
  const affectedPages = new Set<HTMLElement>();

  figures.forEach((figEl) => {
    const pageEl = figEl.closest<HTMLElement>(EDITABLE_PAGE_QUERY);

    if (figEl.hasAttribute("data-picture-config") || figEl.classList.contains("editor-picture-figure")) {
      const cfg = parseFigureConfig(figEl.getAttribute("data-picture-config"));
      const width = Number(cfg.width) || figEl.offsetWidth || 240;
      const height = Number(cfg.height) || figEl.offsetHeight || 160;
      const curX = Number.isFinite(Number(cfg.x)) ? Number(cfg.x) : 0;
      const curY = Number.isFinite(Number(cfg.y)) ? Number(cfg.y) : 0;
      const wrapMode = normalizeImageWrapMode(
        (cfg.wrapMode as string | undefined) || figEl.getAttribute("data-wrap-mode")
      );
      const alignment = ((cfg.alignment as string | undefined) ||
        figEl.getAttribute("data-wrap-align") ||
        "left") as ImageWrapAlignment;
      const isAbs = isAbsoluteLayerWrapMode(wrapMode);

      const clamped = clampFigureOffset(figEl, curX + dx, curY + dy, width, height, {
        isAbsolute: isAbs,
        currentLeft: isAbs ? 0 : parseFloat(figEl.style.left) || 0,
        currentTop: isAbs ? 0 : parseFloat(figEl.style.top) || 0,
      });

      const nextCfg = { ...cfg, x: clamped.x, y: clamped.y };
      figEl.setAttribute("data-picture-config", serializeFigureConfig(nextCfg));
      applyImageWrapStylesToElement(figEl, {
        wrapMode,
        alignment,
        width,
        x: clamped.x,
        y: clamped.y,
      });

      window.dispatchEvent(
        new CustomEvent(FIGURE_REPOSITIONED_EVENT, {
          detail: { figureEl: figEl, x: clamped.x, y: clamped.y },
        })
      );
      updated = true;
    } else if (
      figEl.hasAttribute("data-shape-config") ||
      figEl.classList.contains("editor-shape-figure") ||
      figEl.hasAttribute("data-icon-config") ||
      figEl.classList.contains("editor-icon-figure")
    ) {
      const isShape = figEl.hasAttribute("data-shape-config") || figEl.classList.contains("editor-shape-figure");
      const attrName = isShape ? "data-shape-config" : "data-icon-config";
      const cfg = parseFigureConfig(figEl.getAttribute(attrName));
      const width = Number(cfg.width) || figEl.offsetWidth || (isShape ? 140 : 64);
      const height = Number(cfg.height) || figEl.offsetHeight || (isShape ? 100 : 64);
      const curX = Number.isFinite(Number(cfg.x)) ? Number(cfg.x) : 0;
      const curY = Number.isFinite(Number(cfg.y)) ? Number(cfg.y) : 0;
      const wrapMode = normalizeImageWrapMode(
        (cfg.wrapMode as string | undefined) || figEl.getAttribute("data-wrap-mode"),
        isShape ? "square" : "inline"
      );
      const alignment = ((cfg.alignment as string | undefined) ||
        figEl.getAttribute("data-wrap-align") ||
        "left") as ImageWrapAlignment;
      const isAbs = isAbsoluteLayerWrapMode(wrapMode);

      const clamped = clampFigureOffset(figEl, curX + dx, curY + dy, width, height, {
        isAbsolute: isAbs,
        currentLeft: isAbs ? 0 : parseFloat(figEl.style.left) || 0,
        currentTop: isAbs ? 0 : parseFloat(figEl.style.top) || 0,
      });

      const nextCfg = { ...cfg, x: clamped.x, y: clamped.y };
      figEl.setAttribute(attrName, serializeFigureConfig(nextCfg));
      applyImageWrapStylesToElement(figEl, {
        wrapMode,
        alignment,
        width,
        x: clamped.x,
        y: clamped.y,
      });

      window.dispatchEvent(
        new CustomEvent(FIGURE_REPOSITIONED_EVENT, {
          detail: { figureEl: figEl, x: clamped.x, y: clamped.y },
        })
      );
      updated = true;
    }

    if (pageEl) {
      affectedPages.add(pageEl);
    }
  });

  if (updated) {
    affectedPages.forEach((pageEl) => {
      triggerWorkspaceReflow(pageEl);
      pageEl.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  return updated;
}

function resizeSelectedFigures(figures: HTMLElement[], dw: number, dh: number): boolean {
  let updated = false;
  const affectedPages = new Set<HTMLElement>();

  figures.forEach((figEl) => {
    const pageEl = figEl.closest<HTMLElement>(EDITABLE_PAGE_QUERY);

    if (figEl.hasAttribute("data-picture-config") || figEl.classList.contains("editor-picture-figure")) {
      const cfg = parseFigureConfig(figEl.getAttribute("data-picture-config"));
      const curW = Number(cfg.width) || figEl.offsetWidth || 240;
      const curH = Number(cfg.height) || figEl.offsetHeight || 160;

      const clamped = clampFigureDimensions(figEl, curW + dw, curH + dh, {
        minWidth: 32,
        minHeight: 32,
        maxWidth: 1000,
        maxHeight: 800,
        preserveAspectRatio: false,
      });

      const nextCfg = { ...cfg, width: clamped.width, height: clamped.height };
      figEl.setAttribute("data-picture-config", serializeFigureConfig(nextCfg));
      figEl.style.width = `${clamped.width}px`;
      const mountEl = figEl.querySelector<HTMLElement>(".editor-picture-mount");
      if (mountEl) {
        mountEl.style.height = `${clamped.height}px`;
        mountEl.style.minHeight = `${clamped.height}px`;
      }

      window.dispatchEvent(
        new CustomEvent(FIGURE_RESIZED_EVENT, {
          detail: { figureEl: figEl, width: clamped.width, height: clamped.height },
        })
      );
      updated = true;
    } else if (
      figEl.hasAttribute("data-shape-config") ||
      figEl.classList.contains("editor-shape-figure") ||
      figEl.hasAttribute("data-icon-config") ||
      figEl.classList.contains("editor-icon-figure")
    ) {
      const isShape = figEl.hasAttribute("data-shape-config") || figEl.classList.contains("editor-shape-figure");
      const attrName = isShape ? "data-shape-config" : "data-icon-config";
      const mountClass = isShape ? ".editor-shape-mount" : ".editor-icon-mount";
      const cfg = parseFigureConfig(figEl.getAttribute(attrName));
      const curW = Number(cfg.width) || figEl.offsetWidth || 140;
      const curH = Number(cfg.height) || figEl.offsetHeight || 100;

      const clamped = clampFigureDimensions(figEl, curW + dw, curH + dh, {
        minWidth: 32,
        minHeight: 32,
        preserveAspectRatio: false,
      });

      const nextCfg = { ...cfg, width: clamped.width, height: clamped.height };
      figEl.setAttribute(attrName, serializeFigureConfig(nextCfg));
      figEl.style.width = `${clamped.width}px`;
      const mountEl = figEl.querySelector<HTMLElement>(mountClass);
      if (mountEl) {
        mountEl.style.height = `${clamped.height}px`;
        if (isShape) mountEl.style.minHeight = `${clamped.height}px`;
      }

      window.dispatchEvent(
        new CustomEvent(FIGURE_RESIZED_EVENT, {
          detail: { figureEl: figEl, width: clamped.width, height: clamped.height },
        })
      );
      updated = true;
    }

    if (pageEl) {
      affectedPages.add(pageEl);
    }
  });

  if (updated) {
    affectedPages.forEach((pageEl) => {
      triggerWorkspaceReflow(pageEl);
      pageEl.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  return updated;
}

function serializeFiguresForClipboard(figures: HTMLElement[]): CopiedFigurePayload[] {
  return figures.map((fig) => {
    const clone = fig.cloneNode(true) as HTMLElement;
    clone.removeAttribute("data-figure-selected");
    clone.removeAttribute("data-picture-selected");
    clone.removeAttribute("data-shape-selected");

    if (clone.hasAttribute("data-picture-config") || clone.classList.contains("editor-picture-figure")) {
      const mount = clone.querySelector(".editor-picture-mount");
      if (mount) mount.innerHTML = "";
      return { html: clone.outerHTML, configAttr: "data-picture-config", type: "picture" };
    }
    if (clone.hasAttribute("data-shape-config") || clone.classList.contains("editor-shape-figure")) {
      const mount = clone.querySelector(".editor-shape-mount");
      if (mount) mount.innerHTML = "";
      return { html: clone.outerHTML, configAttr: "data-shape-config", type: "shape" };
    }
    if (clone.hasAttribute("data-icon-config") || clone.classList.contains("editor-icon-figure")) {
      const mount = clone.querySelector(".editor-icon-mount");
      if (mount) mount.innerHTML = "";
      return { html: clone.outerHTML, configAttr: "data-icon-config", type: "icon" };
    }
    if (clone.classList.contains("editor-chart-figure")) {
      const mount = clone.querySelector(".editor-chart-mount");
      if (mount) mount.innerHTML = "";
      return { html: clone.outerHTML, configAttr: "data-chart-config", type: "chart" };
    }
    if (clone.classList.contains("editor-smartart-figure")) {
      const mount = clone.querySelector(".editor-smartart-mount");
      if (mount) mount.innerHTML = "";
      return { html: clone.outerHTML, configAttr: "data-smartart-config", type: "smartart" };
    }

    return { html: clone.outerHTML, configAttr: null, type: "generic" };
  });
}

function instantiatePastedFigure(item: CopiedFigurePayload): HTMLElement | null {
  const wrapper = document.createElement("div");
  wrapper.innerHTML = item.html.trim();
  const el = wrapper.firstElementChild as HTMLElement | null;
  if (!el) return null;

  const newId = `figure-${item.type}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  el.id = newId;

  if (item.type === "picture") {
    el.setAttribute("data-picture-id", newId);
    const mount = el.querySelector<HTMLElement>(".editor-picture-mount");
    if (mount) mount.setAttribute("data-picture-mount-id", newId);
  } else if (item.type === "shape") {
    el.setAttribute("data-shape-id", newId);
    const mount = el.querySelector<HTMLElement>(".editor-shape-mount");
    if (mount) mount.setAttribute("data-shape-mount-id", newId);
  } else if (item.type === "icon") {
    el.setAttribute("data-icon-id", newId);
    const mount = el.querySelector<HTMLElement>(".editor-icon-mount");
    if (mount) mount.setAttribute("data-icon-mount-id", newId);
  }

  if (item.configAttr && el.hasAttribute(item.configAttr)) {
    try {
      const cfg = parseFigureConfig(el.getAttribute(item.configAttr));
      cfg.id = newId;
      cfg.selected = true;
      if (typeof cfg.x === "number") cfg.x = cfg.x + 16;
      if (typeof cfg.y === "number") cfg.y = cfg.y + 16;
      el.setAttribute(item.configAttr, serializeFigureConfig(cfg));

      if (item.type === "picture") {
        applyImageWrapStylesToElement(el, {
          wrapMode: normalizeImageWrapMode(cfg.wrapMode as string | undefined),
          alignment: ((cfg.alignment as string | undefined) || "left") as ImageWrapAlignment,
          width: Number(cfg.width) || 240,
          x: Number(cfg.x) || 0,
          y: Number(cfg.y) || 0,
        });
      } else if (item.type === "shape" || item.type === "icon") {
        el.style.transform = `translate(${Number(cfg.x) || 0}px, ${Number(cfg.y) || 0}px)`;
      }
    } catch {
      // ignore invalid JSON
    }
  }

  return el;
}

export function useKeyboardShortcuts(): void {
  const {
    isEditable,
    viewMode,
    setActivePanel,
    setLeftPanelOpen,
    applyFormatCommand,
    applyFontSize,
    applyBulletStyle,
    undo,
    redo,
    handleMultiPageShortcut,
  } = useEditor();

  const {
    model,
    activePage,
    setActivePage,
    save,
  } = useDocumentModel();

  const { isHeaderFooterActive, exitHeaderFooterMode } = useHeaderFooter();

  const copiedFiguresRef = useRef<CopiedFigurePayload[]>([]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.key === "Process") {
        return;
      }

      const target = e.target as HTMLElement | null;
      const activeEl = document.activeElement as HTMLElement | null;
      const modalOpen = isModalDialogOpen();

      // 1. Respect open dialogs/modals: leave dialog inputs and controls untouched
      if (modalOpen) {
        return;
      }

      // 2. Escape: exit Header/Footer mode or clear selected figures
      if (e.key === "Escape") {
        if (isOpenDropdownMenu()) {
          return;
        }
        if (isHeaderFooterActive) {
          e.preventDefault();
          e.stopPropagation();
          exitHeaderFooterMode();
          return;
        }
        const selectedFigures = getSelectedFigureElements();
        if (selectedFigures.length > 0 && !isTextEditingElement(target) && !isTextEditingElement(activeEl)) {
          e.preventDefault();
          e.stopPropagation();
          const parentPage = selectedFigures[0].closest<HTMLElement>(EDITABLE_PAGE_QUERY);
          clearAllFigureSelections();
          if (parentPage && activeEl?.closest(FIGURE_SELECTOR)) {
            try {
              parentPage.focus({ preventScroll: true });
            } catch {
              // ignore
            }
          }
          return;
        }
        return;
      }

      // 3. Respect native form fields (<input>, <textarea>, <select>) and open menus/popovers
      if (
        isNativeInputElement(target) ||
        isNativeInputElement(activeEl) ||
        isOpenDropdownMenu()
      ) {
        return;
      }

      // 4. Ignore keyboard events whose focus belongs completely outside the editor workspace
      if (isOutsideEditorWorkspace(target, activeEl)) {
        return;
      }

      const primaryMod = hasPrimaryModifier(e);
      const keyLower = e.key.toLowerCase();
      const canMutate = isEditable && viewMode !== "read";

      // Explicitly disable Ctrl+= / Ctrl+Shift+= (and Cmd+= / Cmd+Shift+=) shortcuts
      if (primaryMod && !e.altKey && (e.key === "=" || e.key === "+" || e.code === "Equal")) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      // ------------------------------------------------------------------
      // 5. Document-Level Operations (Save, Save As, Find, Replace, Print)
      // ------------------------------------------------------------------
      if (primaryMod && !e.altKey) {
        // Print: Ctrl/Cmd + P (allowed even in Read mode / Protected View)
        if (!e.shiftKey && (keyLower === "p" || e.code === "KeyP")) {
          e.preventDefault();
          e.stopPropagation();
          printService.printDocument();
          return;
        }

        // Find: Ctrl/Cmd + F (allowed even in Read mode / Protected View)
        if (!e.shiftKey && (keyLower === "f" || e.code === "KeyF")) {
          e.preventDefault();
          e.stopPropagation();
          const win = window as Window & { __pfPendingFindReplaceTab?: "find" | "replace" | null };
          win.__pfPendingFindReplaceTab = "find";
          setLeftPanelOpen(true);
          setActivePanel("document");
          window.dispatchEvent(new CustomEvent("editor:open-find-replace", { detail: { tab: "find" } }));
          return;
        }

        // Replace: Ctrl/Cmd + H
        if (!e.shiftKey && (keyLower === "h" || e.code === "KeyH")) {
          e.preventDefault();
          e.stopPropagation();
          const win = window as Window & { __pfPendingFindReplaceTab?: "find" | "replace" | null };
          win.__pfPendingFindReplaceTab = "replace";
          setLeftPanelOpen(true);
          setActivePanel("document");
          window.dispatchEvent(new CustomEvent("editor:open-find-replace", { detail: { tab: "replace" } }));
          return;
        }

        // Save As: Ctrl/Cmd + Shift + S
        if (e.shiftKey && (keyLower === "s" || e.code === "KeyS")) {
          e.preventDefault();
          e.stopPropagation();
          window.dispatchEvent(new CustomEvent("editor:open-save-as"));
          return;
        }

        // Save: Ctrl/Cmd + S
        if (!e.shiftKey && (keyLower === "s" || e.code === "KeyS")) {
          e.preventDefault();
          e.stopPropagation();
          save();
          window.dispatchEvent(new CustomEvent("editor:saved"));
          return;
        }

        // Undo: Ctrl/Cmd + Z (without Shift)
        if (!e.shiftKey && (keyLower === "z" || e.code === "KeyZ")) {
          e.preventDefault();
          e.stopPropagation();
          if (canMutate) undo();
          return;
        }

        // Redo: Ctrl/Cmd + Y or Ctrl/Cmd + Shift + Z
        if (
          (!e.shiftKey && (keyLower === "y" || e.code === "KeyY")) ||
          (e.shiftKey && (keyLower === "z" || e.code === "KeyZ"))
        ) {
          e.preventDefault();
          e.stopPropagation();
          if (canMutate) redo();
          return;
        }
      }

      // ------------------------------------------------------------------
      // 6. Selected Figure / Image / Shape Context (when not editing inner text)
      // ------------------------------------------------------------------
      const innerFigureTextEditing = isTextEditingElement(target) || isTextEditingElement(activeEl);
      const explicitlySelectedFigures = !innerFigureTextEditing ? getSelectedFigureElements() : [];
      const activeElOnPageOnly = Boolean(
        activeEl &&
          activeEl.matches('[data-editor-page][contenteditable="true"]') &&
          !activeEl.closest(FIGURE_SELECTOR)
      );
      const activeElInsideFigure = Boolean(activeEl && activeEl.closest(FIGURE_SELECTOR));

      if (explicitlySelectedFigures.length > 0 && !innerFigureTextEditing) {
        // Copy selected figure(s): Ctrl/Cmd + C
        if (primaryMod && !e.shiftKey && !e.altKey && (keyLower === "c" || e.code === "KeyC")) {
          e.preventDefault();
          e.stopPropagation();
          copiedFiguresRef.current = serializeFiguresForClipboard(explicitlySelectedFigures);
          if (navigator.clipboard?.writeText) {
            navigator.clipboard.writeText("").catch(() => {});
          }
          return;
        }

        // Cut selected figure(s): Ctrl/Cmd + X
        if (primaryMod && !e.shiftKey && !e.altKey && (keyLower === "x" || e.code === "KeyX")) {
          if (!canMutate) return;
          e.preventDefault();
          e.stopPropagation();
          copiedFiguresRef.current = serializeFiguresForClipboard(explicitlySelectedFigures);
          deleteFigureElements(explicitlySelectedFigures, { direction: "backward" });
          return;
        }

        // Delete / Backspace selected figure(s)
        if (
          !e.ctrlKey &&
          !e.metaKey &&
          !e.altKey &&
          (e.key === "Backspace" || e.key === "Delete")
        ) {
          if (!canMutate) return;
          e.preventDefault();
          e.stopPropagation();
          deleteFigureElements(explicitlySelectedFigures, {
            direction: e.key === "Backspace" ? "backward" : "forward",
          });
          return;
        }

        // Resize / Move selected figure(s) when figure is focused (not passive post-insert page focus)
        const isArrowKey =
          e.key === "ArrowLeft" ||
          e.key === "ArrowRight" ||
          e.key === "ArrowUp" ||
          e.key === "ArrowDown";

        if (isArrowKey && !primaryMod && !e.altKey && (activeElInsideFigure || !activeElOnPageOnly)) {
          if (!canMutate) return;
          e.preventDefault();
          e.stopPropagation();

          if (e.shiftKey) {
            const dw =
              e.key === "ArrowRight"
                ? FIGURE_RESIZE_STEP_PX
                : e.key === "ArrowLeft"
                  ? -FIGURE_RESIZE_STEP_PX
                  : 0;
            const dh =
              e.key === "ArrowDown"
                ? FIGURE_RESIZE_STEP_PX
                : e.key === "ArrowUp"
                  ? -FIGURE_RESIZE_STEP_PX
                  : 0;
            resizeSelectedFigures(explicitlySelectedFigures, dw, dh);
          } else {
            const dx =
              e.key === "ArrowRight"
                ? FIGURE_NUDGE_STEP_PX
                : e.key === "ArrowLeft"
                  ? -FIGURE_NUDGE_STEP_PX
                  : 0;
            const dy =
              e.key === "ArrowDown"
                ? FIGURE_NUDGE_STEP_PX
                : e.key === "ArrowUp"
                  ? -FIGURE_NUDGE_STEP_PX
                  : 0;
            nudgeSelectedFigures(explicitlySelectedFigures, dx, dy);
          }
          return;
        }

        // Clear passive post-insert selection when user types text or moves caret in text
        if (activeElOnPageOnly) {
          const isTyping = !e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1;
          const isCaretMove =
            !e.shiftKey &&
            (isArrowKey || e.key === "Enter" || e.key === "Home" || e.key === "End");
          if (isTyping || isCaretMove) {
            clearAllFigureSelections();
          }
        }
      }

      // Range-selected figure deletion (text selection spanning only figure(s))
      if (
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        (e.key === "Backspace" || e.key === "Delete") &&
        !innerFigureTextEditing
      ) {
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
          const range = sel.getRangeAt(0);
          const figsInRange = getFiguresInSelectionRange(range);
          if (figsInRange.length > 0 && !rangeHasTextOutsideFigures(range)) {
            if (!canMutate) return;
            e.preventDefault();
            e.stopPropagation();
            deleteFigureElements(figsInRange, {
              direction: e.key === "Backspace" ? "backward" : "forward",
            });
            return;
          }
        }
      }

      // Paste copied figure(s) when figure clipboard has items and a figure is focused (or no text clipboard)
      if (
        primaryMod &&
        !e.shiftKey &&
        !e.altKey &&
        (keyLower === "v" || e.code === "KeyV") &&
        copiedFiguresRef.current.length > 0 &&
        (activeElInsideFigure || explicitlySelectedFigures.length > 0)
      ) {
        if (!canMutate) return;
        e.preventDefault();
        e.stopPropagation();

        const pages = getWritingPageElements();
        const targetPageEl =
          explicitlySelectedFigures[0]?.closest<HTMLElement>(EDITABLE_PAGE_QUERY) ||
          (activePage
            ? pages.find((p) => p.getAttribute("data-page-id") === activePage)
            : null) ||
          pages[0] ||
          null;

        if (targetPageEl) {
          const pastedNodes: HTMLElement[] = [];
          copiedFiguresRef.current.forEach((item) => {
            const node = instantiatePastedFigure(item);
            if (node) {
              targetPageEl.appendChild(node);
              pastedNodes.push(node);
            }
          });
          if (pastedNodes.length > 0) {
            targetPageEl.dispatchEvent(new Event("input", { bubbles: true }));
            triggerWorkspaceReflow(targetPageEl);
            requestAnimationFrame(() => {
              const last = pastedNodes[pastedNodes.length - 1];
              selectFigureElement(last, { additive: false, focus: true });
            });
          }
        }
        return;
      }

      // Clear copied figure payload if user performs a normal text Copy/Cut so later Ctrl+V pastes text
      if (
        primaryMod &&
        !e.shiftKey &&
        !e.altKey &&
        (keyLower === "c" || keyLower === "x" || e.code === "KeyC" || e.code === "KeyX") &&
        explicitlySelectedFigures.length === 0
      ) {
        copiedFiguresRef.current = [];
      }

      // ------------------------------------------------------------------
      // 7. Delegate Multi-Page Select All / Multi-Page Replace/Cut/Delete
      // ------------------------------------------------------------------
      // Guard against wrong-OS modifier firing Ctrl+A on Mac or Cmd+A on Windows
      const isAnyModA = (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (keyLower === "a" || e.code === "KeyA");
      if (!isAnyModA || primaryMod) {
        if (handleMultiPageShortcut(e)) {
          return;
        }
      }

      // ------------------------------------------------------------------
      // 8. Text Formatting Shortcuts (Work inside canvas OR when ribbon retains saved selection)
      // ------------------------------------------------------------------
      if (primaryMod && !e.altKey) {
        const insideCanvas = isInsideEditorCanvas(target, activeEl);
        const insideHeaderFooter = Boolean(
          target?.closest("[data-hf-container]") || activeEl?.closest("[data-hf-container]")
        );

        // Formatting shortcuts must never hijack native browser controls outside editor canvas
        // unless focus/selection belongs to the document editor
        const editorHasFocusOrSavedSelection =
          insideCanvas || insideHeaderFooter || Boolean(document.querySelector(EDITABLE_PAGE_QUERY));

        if (!editorHasFocusOrSavedSelection) {
          return;
        }

        // Ctrl/Cmd + B -> Bold
        if (!e.shiftKey && (keyLower === "b" || e.code === "KeyB")) {
          e.preventDefault();
          e.stopPropagation();
          if (canMutate) applyFormatCommand("bold");
          return;
        }

        // Ctrl/Cmd + I -> Italic
        if (!e.shiftKey && (keyLower === "i" || e.code === "KeyI")) {
          e.preventDefault();
          e.stopPropagation();
          if (canMutate) applyFormatCommand("italic");
          return;
        }

        // Ctrl/Cmd + U -> Underline
        if (!e.shiftKey && (keyLower === "u" || e.code === "KeyU")) {
          e.preventDefault();
          e.stopPropagation();
          if (canMutate) applyFormatCommand("underline");
          return;
        }

        // Ctrl/Cmd + Shift + X -> Strikethrough
        if (e.shiftKey && (keyLower === "x" || e.code === "KeyX")) {
          e.preventDefault();
          e.stopPropagation();
          if (canMutate) applyFormatCommand("strikeThrough");
          return;
        }

        // Ctrl/Cmd + L -> Align Left
        if (!e.shiftKey && (keyLower === "l" || e.code === "KeyL")) {
          e.preventDefault();
          e.stopPropagation();
          if (canMutate) applyFormatCommand("justifyLeft");
          return;
        }

        // Ctrl/Cmd + E -> Center (preserve !e.shiftKey so Ctrl+Shift+E still toggles Track Changes)
        if (!e.shiftKey && (keyLower === "e" || e.code === "KeyE")) {
          e.preventDefault();
          e.stopPropagation();
          if (canMutate) applyFormatCommand("justifyCenter");
          return;
        }

        // Ctrl/Cmd + R -> Align Right (also prevent browser refresh)
        if (!e.shiftKey && (keyLower === "r" || e.code === "KeyR")) {
          e.preventDefault();
          e.stopPropagation();
          if (canMutate) applyFormatCommand("justifyRight");
          return;
        }

        // Ctrl/Cmd + J -> Justify
        if (!e.shiftKey && (keyLower === "j" || e.code === "KeyJ")) {
          e.preventDefault();
          e.stopPropagation();
          if (canMutate) applyFormatCommand("justifyFull");
          return;
        }

        // Ctrl/Cmd + Shift + L -> Toggle Bullet List
        if (e.shiftKey && (keyLower === "l" || e.code === "KeyL")) {
          e.preventDefault();
          e.stopPropagation();
          if (!canMutate) return;
          const anchorEl = getCaretContainerElement();
          const nestedUl = anchorEl?.closest("ul") || anchorEl?.querySelector("ul") || null;
          const inUnorderedList =
            Boolean(nestedUl) ||
            (typeof document.queryCommandState === "function" &&
              document.queryCommandState("insertUnorderedList"));
          if (inUnorderedList && nestedUl) {
            const firstLi = nestedUl.querySelector("li") || nestedUl;
            const sel = window.getSelection();
            if (sel) {
              try {
                const r = document.createRange();
                r.selectNodeContents(firstLi);
                r.collapse(false);
                sel.removeAllRanges();
                sel.addRange(r);
              } catch {
                // ignore
              }
            }
          }
          applyBulletStyle(inUnorderedList ? "none" : "disc", inUnorderedList ? "none" : "disc");
          return;
        }

        // Ctrl/Cmd + Shift + > -> Increase Font Size
        if (e.shiftKey && (e.key === ">" || e.code === "Period")) {
          e.preventDefault();
          e.stopPropagation();
          if (!canMutate) return;
          const nextSize = getSteppedFontSize(getSelectionFontSizePt(11), "up");
          applyFontSize(nextSize);
          return;
        }

        // Ctrl/Cmd + Shift + < -> Decrease Font Size
        if (e.shiftKey && (e.key === "<" || e.code === "Comma")) {
          e.preventDefault();
          e.stopPropagation();
          if (!canMutate) return;
          const prevSize = getSteppedFontSize(getSelectionFontSizePt(11), "down");
          applyFontSize(prevSize);
          return;
        }
      }

      // ------------------------------------------------------------------
      // 9. Document Canvas Navigation, Selection & Paragraph/List Tab
      //    (Only runs when focus/selection is inside an editable document page)
      // ------------------------------------------------------------------
      if (!isInsideEditorCanvas(target, activeEl)) {
        return;
      }

      // Leave Header/Footer isolated navigation & native keys intact
      const inHeaderFooter = Boolean(
        target?.closest("[data-hf-container]") || activeEl?.closest("[data-hf-container]")
      );
      if (inHeaderFooter) {
        return;
      }

      const pages = getWritingPageElements();
      if (pages.length === 0) {
        return;
      }

      const activePageEl =
        target?.closest<HTMLElement>(EDITABLE_PAGE_QUERY) ||
        activeEl?.closest<HTMLElement>(EDITABLE_PAGE_QUERY) ||
        pages.find((p) => p.getAttribute("data-page-id") === activePage) ||
        pages[0];

      const currentIdx = Math.max(0, pages.indexOf(activePageEl));

      // Ctrl/Cmd + Home -> Move to start of document (or extend selection with Shift)
      if (primaryMod && !e.altKey && (e.key === "Home" || e.code === "Home")) {
        e.preventDefault();
        e.stopPropagation();
        if (e.shiftKey) {
          extendSelectionToDocumentBoundary(pages[0], "start", setActivePage);
        } else {
          placeCaretAtPageBoundary(pages[0], "start", setActivePage);
        }
        return;
      }

      // Ctrl/Cmd + End -> Move to end of document (or extend selection with Shift)
      if (primaryMod && !e.altKey && (e.key === "End" || e.code === "End")) {
        e.preventDefault();
        e.stopPropagation();
        const lastPage = pages[pages.length - 1];
        if (e.shiftKey) {
          extendSelectionToDocumentBoundary(lastPage, "end", setActivePage);
        } else {
          placeCaretAtPageBoundary(lastPage, "end", setActivePage);
        }
        return;
      }

      // PageUp -> Navigate to previous page (or start of first page)
      if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key === "PageUp") {
        e.preventDefault();
        e.stopPropagation();
        const prevPage = currentIdx > 0 ? pages[currentIdx - 1] : pages[0];
        placeCaretAtPageBoundary(prevPage, "start", setActivePage);
        return;
      }

      // PageDown -> Navigate to next page (or end of last page)
      if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key === "PageDown") {
        e.preventDefault();
        e.stopPropagation();
        const nextPage = currentIdx < pages.length - 1 ? pages[currentIdx + 1] : pages[pages.length - 1];
        placeCaretAtPageBoundary(nextPage, currentIdx < pages.length - 1 ? "start" : "end", setActivePage);
        return;
      }

      // Tab / Shift+Tab outside table cells -> Indent/outdent lists or paragraphs
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key === "Tab") {
        const caretEl = getCaretContainerElement();
        if (caretEl?.closest("td, th")) {
          // Table cell navigation is handled by Workspace.tsx
          return;
        }
        if (!canMutate) {
          e.preventDefault();
          return;  
        }

        e.preventDefault();
        e.stopPropagation();

        if (caretEl?.closest("li")) {
          applyFormatCommand(e.shiftKey ? "outdent" : "indent");
          return;
        }

        if (e.shiftKey) {
          applyFormatCommand("outdent");
        } else {
          const inserted = document.execCommand("insertText", false, "\u00a0\u00a0\u00a0\u00a0");
          if (!inserted) {
            applyFormatCommand("indent");
          }
        }
        return;
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [
    isEditable,
    viewMode,
    activePage,
    model.pages.length,
    isHeaderFooterActive,
    exitHeaderFooterMode,
    setActivePanel,
    setLeftPanelOpen,
    setActivePage,
    save,
    applyFormatCommand,
    applyFontSize,
    applyBulletStyle,
    undo,
    redo,
    handleMultiPageShortcut,
  ]);
}
