import React, { useState, useEffect, useRef } from "react";
import { Trash2, Type, WrapText } from "lucide-react";
import ShapeIcon from "./ShapeIcon";
import type { CanvasShape } from "../types/shape";
import {
  FIGURE_REPOSITIONED_EVENT,
  FIGURE_RESIZED_EVENT,
  autoScrollWorkspaceDuringDrag,
  beginCrossPageFigureDrag,
  clampFigureDimensions,
  clampFigureOffset,
  endCrossPageFigureDrag,
  getPageContentMetrics,
  getWorkspaceScale,
  getWorkspaceScrollTop,
  reanchorFlowFigureAtClientY,
  requestMoveFigureToPage,
  resolveCrossPageDragTarget,
  triggerWorkspaceReflow,
  updateCrossPageDropPreview,
} from "@/features/editor/modules/figures/utils/figurePositioning";
import {
  FIGURE_SELECTION_EVENT,
  deleteFigureElements,
  ensureFigureFocusable,
  isFigureSelected,
  selectFigureElement,
} from "@/features/editor/modules/figures/utils/figureSelection";
import {
  IMAGE_WRAP_MODE_LABELS,
  applyImageWrapStylesToElement,
  getElementPageRelativeCoords,
  isAbsoluteLayerWrapMode,
  isSideFloatWrapMode,
  normalizeImageWrapMode,
  type ImageWrapAlignment,
  type ImageWrapMode,
} from "@/features/editor/modules/figures/utils/imageWrap";
import { ImageWrapPopover } from "@/features/editor/modules/figures/components/ImageWrapPopover";

interface DocumentShapeRendererProps {
  config: CanvasShape;
  figureEl: HTMLElement;
  onDelete?: () => void;
}

type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

export default function DocumentShapeRenderer({
  config,
  figureEl,
  onDelete,
}: DocumentShapeRendererProps) {
  const [x, setX] = useState<number>(config.x || 0);
  const [y, setY] = useState<number>(config.y || 0);
  const [width, setWidth] = useState<number>(config.width || 140);
  const [height, setHeight] = useState<number>(config.height || 100);
  const [fillColor, setFillColor] = useState<string>(config.fillColor || "transparent");
  const [strokeColor, setStrokeColor] = useState<string>(config.strokeColor || "#000000");
  const [strokeWidth, setStrokeWidth] = useState<number>(config.strokeWidth || 1.5);
  const [rotate, setRotate] = useState<number>(config.rotate || 0);
  const [text, setText] = useState<string>(config.text || "");
  const [fontSize, setFontSize] = useState<number | undefined>(config.fontSize);
  const [wrapMode, setWrapMode] = useState<ImageWrapMode>(() =>
    normalizeImageWrapMode(
      config.wrapMode || figureEl.getAttribute("data-wrap-mode"),
      "square"
    )
  );
  const [alignment, setAlignment] = useState<ImageWrapAlignment>(
    () =>
      (config.alignment ||
        (figureEl.getAttribute("data-wrap-align") as ImageWrapAlignment) ||
        "left") as ImageWrapAlignment
  );
  const [isWrapMenuOpen, setIsWrapMenuOpen] = useState<boolean>(false);
  const [isEditingText, setIsEditingText] = useState(false);
  const [contextMenuPos, setContextMenuPos] = useState<{ x: number; y: number } | null>(null);
  const textInputRef = useRef<HTMLInputElement>(null);
  const wrapBtnRef = useRef<HTMLButtonElement>(null);
  const initialSelected =
    config.selected !== undefined
      ? config.selected
      : figureEl.getAttribute("data-shape-selected") !== "false";

  const [isSelected, setIsSelectedState] = useState<boolean>(initialSelected);

  const containerRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef({
    x: config.x || 0,
    y: config.y || 0,
    width: config.width || 140,
    height: config.height || 100,
    wrapMode: normalizeImageWrapMode(
      config.wrapMode || figureEl.getAttribute("data-wrap-mode"),
      "square"
    ),
    alignment: (config.alignment ||
      (figureEl.getAttribute("data-wrap-align") as ImageWrapAlignment) ||
      "left") as ImageWrapAlignment,
  });

  stateRef.current.wrapMode = wrapMode;
  stateRef.current.alignment = alignment;

  // Sync state if config prop updates
  useEffect(() => {
    if (config.width) {
      setWidth(config.width);
      stateRef.current.width = config.width;
    }
    if (config.height) {
      setHeight(config.height);
      stateRef.current.height = config.height;
    }
    if (config.x !== undefined) {
      setX(config.x);
      stateRef.current.x = config.x;
    }
    if (config.y !== undefined) {
      setY(config.y);
      stateRef.current.y = config.y;
    }
    if (config.fillColor !== undefined) setFillColor(config.fillColor);
    if (config.strokeColor !== undefined) setStrokeColor(config.strokeColor);
    if (config.strokeWidth !== undefined) setStrokeWidth(config.strokeWidth);
    if (config.rotate !== undefined) setRotate(config.rotate);
    if (config.text !== undefined) setText(config.text);
    if (config.fontSize !== undefined) setFontSize(config.fontSize);
    if (config.wrapMode) {
      const normalized = normalizeImageWrapMode(config.wrapMode, "square");
      setWrapMode(normalized);
      stateRef.current.wrapMode = normalized;
    }
    if (config.alignment) {
      setAlignment(config.alignment);
      stateRef.current.alignment = config.alignment;
    }
  }, [
    config.width,
    config.height,
    config.x,
    config.y,
    config.fillColor,
    config.strokeColor,
    config.strokeWidth,
    config.rotate,
    config.text,
    config.fontSize,
    config.wrapMode,
    config.alignment,
  ]);

  useEffect(() => {
    if (!isSelected) {
      setIsWrapMenuOpen(false);
    }
  }, [isSelected]);

  // Restore saved translate/zIndex on figure container after reload
  useEffect(() => {
    const px = config.x || 0;
    const py = config.y || 0;
    if ((px !== 0 || py !== 0) && figureEl.style.position !== "absolute") {
      figureEl.style.transform = `translate(${px}px, ${py}px)`;
    }
    if (config.zIndex !== undefined) {
      figureEl.style.zIndex = String(config.zIndex);
      figureEl.setAttribute("data-z-index", String(config.zIndex));
    }
  }, [figureEl, config.x, config.y, config.zIndex]);

  // On mount, if initialSelected is true, select via unified selection manager;
  // subscribe to unified selection events so single & multi-select stay synchronized.
  useEffect(() => {
    ensureFigureFocusable(figureEl);
    if (initialSelected) {
      selectFigureElement(figureEl, { additive: false, focus: false });
    }

    const syncSelection = () => {
      const selected = isFigureSelected(figureEl);
      setIsSelectedState(selected);
      updateDOMConfig({ selected });
    };

    window.addEventListener(FIGURE_SELECTION_EVENT, syncSelection);
    return () => {
      window.removeEventListener(FIGURE_SELECTION_EVENT, syncSelection);
    };
  }, [figureEl]);

  const handleDelete = (e?: React.MouseEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    setContextMenuPos(null);

    if (onDelete) {
      onDelete();
    } else {
      deleteFigureElements([figureEl]);
    }
  };

  const handleTextChange = (val: string) => {
    setText(val);
    updateDOMConfig({ text: val });
    notifyDocumentChange();
  };

  // Right-click context menu listener on figure element
  useEffect(() => {
    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (!isFigureSelected(figureEl)) {
        selectFigureElement(figureEl, { additive: false, focus: true });
      }
      setContextMenuPos({ x: e.clientX, y: e.clientY });
    };

    figureEl.addEventListener("contextmenu", handleContextMenu);
    return () => {
      figureEl.removeEventListener("contextmenu", handleContextMenu);
    };
  }, [figureEl]);

  // Close context menu on outside click or escape
  useEffect(() => {
    if (!contextMenuPos) return;

    const handlePointerDown = () => {
      setContextMenuPos(null);
    };

    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setContextMenuPos(null);
      }
    };

    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleEsc);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleEsc);
    };
  }, [contextMenuPos]);

  useEffect(() => {
    if (isEditingText && textInputRef.current) {
      textInputRef.current.focus();
      textInputRef.current.select();
    }
  }, [isEditingText]);

  // Apply a font size chosen from the ribbon while this shape is selected.
  useEffect(() => {
    const handleFontSize = (ev: Event) => {
      const detail = (ev as CustomEvent<{ figureEl?: HTMLElement; fontSize?: number }>).detail;
      if (!detail || detail.figureEl !== figureEl || typeof detail.fontSize !== "number") return;
      setFontSize(detail.fontSize);
      updateDOMConfig({ fontSize: detail.fontSize });
      notifyDocumentChange();
    };
    window.addEventListener("pf-shape-fontsize-change", handleFontSize);
    return () => window.removeEventListener("pf-shape-fontsize-change", handleFontSize);
  }, [figureEl]);

  const clampAndSyncToPage = () => {
    if (figureEl.hasAttribute("data-dragging-figure")) return;
    const cur = stateRef.current;
    const isAbs = isAbsoluteLayerWrapMode(cur.wrapMode);
    const clampedDims = clampFigureDimensions(figureEl, cur.width, cur.height, {
      minWidth: 20,
      minHeight: 20,
      preserveAspectRatio: true,
    });
    const clampedPos = isAbs
      ? clampFigureOffset(
          figureEl,
          cur.x,
          cur.y,
          clampedDims.width,
          clampedDims.height,
          { isAbsolute: true }
        )
      : { x: 0, y: 0 };

    if (
      clampedDims.width !== cur.width ||
      clampedDims.height !== cur.height ||
      clampedPos.x !== cur.x ||
      clampedPos.y !== cur.y
    ) {
      stateRef.current.width = clampedDims.width;
      stateRef.current.height = clampedDims.height;
      stateRef.current.x = clampedPos.x;
      stateRef.current.y = clampedPos.y;
      setWidth(clampedDims.width);
      setHeight(clampedDims.height);
      setX(clampedPos.x);
      setY(clampedPos.y);
      updateDOMConfig({
        width: clampedDims.width,
        height: clampedDims.height,
        x: clampedPos.x,
        y: clampedPos.y,
      });
    }
  };

  // Synchronize figure element styles (wrap mode, alignment, position, dimensions)
  useEffect(() => {
    applyImageWrapStylesToElement(figureEl, {
      wrapMode,
      alignment,
      width,
      x,
      y,
    });
    figureEl.style.transform = "none";

    const mountEl = figureEl.querySelector(".editor-shape-mount") as HTMLElement | null;
    if (mountEl) {
      mountEl.style.width = "100%";
      mountEl.style.height = `${height}px`;
      mountEl.style.minHeight = `${height}px`;
    }
  }, [width, height, x, y, wrapMode, alignment, figureEl]);

  // Clamp shape bounds on initial mount, reflow, and cross-page reposition sync
  useEffect(() => {
    clampAndSyncToPage();
    const handleReflow = () => clampAndSyncToPage();
    const handleRepositioned = (ev: Event) => {
      const detail = (ev as CustomEvent<{
        figureEl?: HTMLElement;
        x?: number;
        y?: number;
        wrapMode?: ImageWrapMode;
        alignment?: ImageWrapAlignment;
      }>).detail;
      if (!detail || detail.figureEl !== figureEl) return;
      if (typeof detail.x === "number") {
        stateRef.current.x = detail.x;
        setX(detail.x);
      }
      if (typeof detail.y === "number") {
        stateRef.current.y = detail.y;
        setY(detail.y);
      }
      if (detail.wrapMode) {
        stateRef.current.wrapMode = detail.wrapMode;
        setWrapMode(detail.wrapMode);
      }
      if (detail.alignment) {
        stateRef.current.alignment = detail.alignment;
        setAlignment(detail.alignment);
      }
    };
    const handleResized = (ev: Event) => {
      const detail = (ev as CustomEvent<{
        figureEl?: HTMLElement;
        width?: number;
        height?: number;
      }>).detail;
      if (!detail || detail.figureEl !== figureEl) return;
      if (typeof detail.width === "number") {
        stateRef.current.width = detail.width;
        setWidth(detail.width);
      }
      if (typeof detail.height === "number") {
        stateRef.current.height = detail.height;
        setHeight(detail.height);
      }
    };
    window.addEventListener("editor:reflow", handleReflow);
    window.addEventListener(FIGURE_REPOSITIONED_EVENT, handleRepositioned);
    window.addEventListener(FIGURE_RESIZED_EVENT, handleResized);
    return () => {
      window.removeEventListener("editor:reflow", handleReflow);
      window.removeEventListener(FIGURE_REPOSITIONED_EVENT, handleRepositioned);
      window.removeEventListener(FIGURE_RESIZED_EVENT, handleResized);
    };
  }, [figureEl]);

  // Pointer listener on figure element to select shape when clicked
  useEffect(() => {
    const handleFigurePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.closest("figcaption") ||
          target.closest("button") ||
          target.closest("input") ||
          target.closest("textarea"))
      ) {
        return;
      }
      e.preventDefault();
      selectFigureElement(figureEl, {
        additive: e.shiftKey || e.ctrlKey || e.metaKey,
        focus: true,
      });
    };

    figureEl.addEventListener("pointerdown", handleFigurePointerDown);
    return () => {
      figureEl.removeEventListener("pointerdown", handleFigurePointerDown);
    };
  }, [figureEl]);

  const updateDOMConfig = (updates: Partial<CanvasShape>) => {
    try {
      const raw = figureEl.getAttribute("data-shape-config");
      const current = raw ? JSON.parse(decodeURIComponent(raw)) : {};
      const updated = { ...current, ...updates };
      figureEl.setAttribute("data-shape-config", encodeURIComponent(JSON.stringify(updated)));
    } catch {
      // ignore
    }
  };

  const notifyDocumentChange = () => {
    const pageContainer = figureEl.closest('[contenteditable="true"]');
    if (pageContainer) {
      pageContainer.dispatchEvent(new Event("input", { bubbles: true }));
    }
  };

  const handleWrapModeChange = (nextWrap: ImageWrapMode) => {
    const wasAbs = isAbsoluteLayerWrapMode(wrapMode);
    const willBeAbs = isAbsoluteLayerWrapMode(nextWrap);
    let nextX = x;
    let nextY = y;

    if (!wasAbs && willBeAbs) {
      const coords = getElementPageRelativeCoords(figureEl);
      const clamped = clampFigureOffset(figureEl, coords.x, coords.y, width, height, {
        isAbsolute: true,
      });
      nextX = clamped.x;
      nextY = clamped.y;
    } else if (wasAbs && !willBeAbs) {
      nextX = 0;
      nextY = 0;
    } else if (nextWrap !== wrapMode) {
      nextX = 0;
      nextY = 0;
    }

    const nextAlign: ImageWrapAlignment =
      nextWrap === "topBottom"
        ? alignment
        : alignment === "center"
          ? "left"
          : alignment;

    setWrapMode(nextWrap);
    setAlignment(nextAlign);
    setX(nextX);
    setY(nextY);
    stateRef.current.wrapMode = nextWrap;
    stateRef.current.alignment = nextAlign;
    stateRef.current.x = nextX;
    stateRef.current.y = nextY;

    applyImageWrapStylesToElement(figureEl, {
      wrapMode: nextWrap,
      alignment: nextAlign,
      width,
      x: nextX,
      y: nextY,
    });
    updateDOMConfig({
      wrapMode: nextWrap,
      alignment: nextAlign,
      x: nextX,
      y: nextY,
    });
    setIsWrapMenuOpen(false);
    notifyDocumentChange();
    triggerWorkspaceReflow(figureEl);
  };

  const handleAlignmentChange = (nextAlign: ImageWrapAlignment) => {
    setAlignment(nextAlign);
    setX(0);
    stateRef.current.alignment = nextAlign;
    stateRef.current.x = 0;
    applyImageWrapStylesToElement(figureEl, {
      wrapMode,
      alignment: nextAlign,
      width,
      x: 0,
      y,
    });
    updateDOMConfig({
      alignment: nextAlign,
      x: 0,
    });
    notifyDocumentChange();
    triggerWorkspaceReflow(figureEl);
  };

  // Pointer drag & move handler on shape body
  const handleDragPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;

    const target = e.target as HTMLElement | null;
    if (!target) return;

    // Ignore drag start on interactive controls, handles, buttons, inputs
    if (
      target.closest("button") ||
      target.closest("input") ||
      target.closest("textarea") ||
      target.closest(".resize-handle") ||
      target.closest(".rotate-handle") ||
      target.closest('[data-editor-ui="true"]')
    ) {
      return;
    }

    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    e.preventDefault();
    e.stopPropagation();
    const stillSelected = selectFigureElement(figureEl, {
      additive,
      focus: true,
    });
    if (additive && !stillSelected) {
      return;
    }

    const startX = e.clientX;
    const startY = e.clientY;
    const startScrollTop = getWorkspaceScrollTop(figureEl);
    const initialX = stateRef.current.x;
    const initialY = stateRef.current.y;
    const scale = getWorkspaceScale(figureEl);

    let isDraggingStarted = false;
    let prevSectionZIndex = "";
    let curX = initialX;
    let curY = initialY;

    const targetEl = e.currentTarget;
    const pointerId = e.pointerId;

    try {
      targetEl.setPointerCapture(pointerId);
    } catch {
      // ignore
    }

    const onPointerMove = (moveEv: PointerEvent) => {
      moveEv.preventDefault();

      const deltaScreenX = moveEv.clientX - startX;
      const rawDeltaY = moveEv.clientY - startY;

      if (!isDraggingStarted && Math.hypot(deltaScreenX, rawDeltaY) > 2) {
        isDraggingStarted = true;
        prevSectionZIndex = beginCrossPageFigureDrag(figureEl);
        document.body.style.cursor = "move";
        document.body.style.userSelect = "none";
      }

      if (!isDraggingStarted) return;

      autoScrollWorkspaceDuringDrag(moveEv.clientY, figureEl);

      const deltaScreenY = rawDeltaY + (getWorkspaceScrollTop(figureEl) - startScrollTop);
      const deltaX = Math.round(deltaScreenX / scale);
      const deltaY = Math.round(deltaScreenY / scale);
      const isAbs = isAbsoluteLayerWrapMode(stateRef.current.wrapMode);

      const clampedPos = clampFigureOffset(
        figureEl,
        initialX + deltaX,
        initialY + deltaY,
        stateRef.current.width,
        stateRef.current.height,
        {
          allowCrossPageY: true,
          isAbsolute: isAbs,
          currentLeft: isAbs ? 0 : parseFloat(figureEl.style.left) || 0,
          currentTop: isAbs ? 0 : parseFloat(figureEl.style.top) || 0,
        }
      );

      curX = clampedPos.x;
      curY = clampedPos.y;
      stateRef.current.x = clampedPos.x;
      stateRef.current.y = clampedPos.y;
      setX(clampedPos.x);
      setY(clampedPos.y);

      figureEl.style.left = `${clampedPos.x}px`;
      figureEl.style.top = `${clampedPos.y}px`;
      figureEl.style.transform = "none";
      updateDOMConfig({ x: clampedPos.x, y: clampedPos.y });

      const dragTarget = resolveCrossPageDragTarget(figureEl, moveEv.clientY);
      updateCrossPageDropPreview(dragTarget, figureEl);
    };

    const onPointerUp = (upEv: PointerEvent) => {
      upEv.preventDefault();
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);

      try {
        if (targetEl && targetEl.hasPointerCapture(pointerId)) {
          targetEl.releasePointerCapture(pointerId);
        }
      } catch {
        // ignore
      }

      document.body.style.cursor = "";
      document.body.style.userSelect = "";

      if (isDraggingStarted) {
        const dragTarget = resolveCrossPageDragTarget(figureEl, upEv.clientY);
        endCrossPageFigureDrag(figureEl, prevSectionZIndex);
        const sourcePageEl = figureEl.closest<HTMLElement>(
          '[data-editor-page][contenteditable="true"], [contenteditable="true"][data-page-id]:not([data-hf-type])'
        );

        if (dragTarget && dragTarget.kind !== "same" && sourcePageEl) {
          requestMoveFigureToPage({
            figureEl,
            sourcePageEl,
            target: dragTarget,
            width: stateRef.current.width,
            height: stateRef.current.height,
            wrapMode: stateRef.current.wrapMode,
            alignment: stateRef.current.alignment,
          });
          return;
        }

        const isAbs = isAbsoluteLayerWrapMode(stateRef.current.wrapMode);
        if (isAbs) {
          const samePagePos = clampFigureOffset(
            figureEl,
            curX,
            curY,
            stateRef.current.width,
            stateRef.current.height,
            { isAbsolute: true }
          );
          stateRef.current.x = samePagePos.x;
          stateRef.current.y = samePagePos.y;
          setX(samePagePos.x);
          setY(samePagePos.y);
          figureEl.style.left = `${samePagePos.x}px`;
          figureEl.style.top = `${samePagePos.y}px`;
          updateDOMConfig({ x: samePagePos.x, y: samePagePos.y });
        } else {
          // Re-anchor in DOM order & align side float cleanly so surrounding text wraps instead of overlapping
          const figCenterX = figureEl.getBoundingClientRect().left + figureEl.getBoundingClientRect().width / 2;
          let targetAlign = stateRef.current.alignment;
          if (isSideFloatWrapMode(stateRef.current.wrapMode)) {
            const metrics = getPageContentMetrics(figureEl);
            if (metrics) {
              const pageRect = metrics.pageEl.getBoundingClientRect();
              const pageMid = pageRect.left + pageRect.width / 2;
              targetAlign = figCenterX > pageMid ? "right" : "left";
            }
          }
          if (sourcePageEl) {
            reanchorFlowFigureAtClientY(figureEl, sourcePageEl, upEv.clientY);
          }
          stateRef.current.x = 0;
          stateRef.current.y = 0;
          stateRef.current.alignment = targetAlign;
          setX(0);
          setY(0);
          setAlignment(targetAlign);
          applyImageWrapStylesToElement(figureEl, {
            wrapMode: stateRef.current.wrapMode,
            alignment: targetAlign,
            width: stateRef.current.width,
            x: 0,
            y: 0,
          });
          updateDOMConfig({ x: 0, y: 0, alignment: targetAlign });
        }
        notifyDocumentChange();
        triggerWorkspaceReflow(figureEl);
      } else {
        endCrossPageFigureDrag(figureEl, prevSectionZIndex);
      }
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
  };

  // 8 Interactive resize handles with anchor stability
  const handleResizePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    handle: ResizeHandle
  ) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isFigureSelected(figureEl)) {
      selectFigureElement(figureEl, { additive: false, focus: true });
    }

    const startX = e.clientX;
    const startY = e.clientY;
    const startW = stateRef.current.width;
    const startH = stateRef.current.height;
    const startXPos = stateRef.current.x;
    const startYPos = stateRef.current.y;
    const scale = getWorkspaceScale(figureEl);

    const minW = 20;
    const minH = 20;

    const targetEl = e.currentTarget;
    const pointerId = e.pointerId;

    try {
      targetEl.setPointerCapture(pointerId);
    } catch {
      // ignore
    }

    document.body.style.userSelect = "none";

    let curW = startW;
    let curH = startH;
    let curX = startXPos;
    let curY = startYPos;

    const onPointerMove = (moveEv: PointerEvent) => {
      moveEv.preventDefault();
      const deltaX = Math.round((moveEv.clientX - startX) / scale);
      const deltaY = Math.round((moveEv.clientY - startY) / scale);

      let newW = startW;
      let newH = startH;
      let newX = startXPos;
      let newY = startYPos;

      if (handle.includes("e")) {
        newW = Math.max(minW, startW + deltaX);
      } else if (handle.includes("w")) {
        newW = Math.max(minW, startW - deltaX);
        newX = startXPos + (startW - newW);
      }

      if (handle.includes("s")) {
        newH = Math.max(minH, startH + deltaY);
      } else if (handle.includes("n")) {
        newH = Math.max(minH, startH - deltaY);
        newY = startYPos + (startH - newH);
      }

      const clampedDims = clampFigureDimensions(figureEl, newW, newH, {
        minWidth: minW,
        minHeight: minH,
      });

      if (handle.includes("w")) {
        newX = startXPos + (startW - clampedDims.width);
      }
      if (handle.includes("n")) {
        newY = startYPos + (startH - clampedDims.height);
      }

      const isAbs = isAbsoluteLayerWrapMode(stateRef.current.wrapMode);
      const clampedPos = isAbs
        ? clampFigureOffset(
            figureEl,
            newX,
            newY,
            clampedDims.width,
            clampedDims.height,
            { isAbsolute: true }
          )
        : { x: 0, y: 0 };

      curW = clampedDims.width;
      curH = clampedDims.height;
      curX = clampedPos.x;
      curY = clampedPos.y;

      stateRef.current.width = curW;
      stateRef.current.height = curH;
      stateRef.current.x = curX;
      stateRef.current.y = curY;

      setWidth(curW);
      setHeight(curH);
      setX(curX);
      setY(curY);

      if (containerRef.current) {
        containerRef.current.style.width = `${curW}px`;
        containerRef.current.style.height = `${curH}px`;
      }
      figureEl.style.width = `${curW}px`;
      figureEl.style.height = "auto";
      figureEl.style.left = `${curX}px`;
      figureEl.style.top = `${curY}px`;
      figureEl.style.transform = "none";
      const mountEl = figureEl.querySelector(".editor-shape-mount") as HTMLElement | null;
      if (mountEl) {
        mountEl.style.height = `${curH}px`;
        mountEl.style.minHeight = `${curH}px`;
      }
      updateDOMConfig({ width: curW, height: curH, x: curX, y: curY });
    };

    const onPointerUp = (upEv: PointerEvent) => {
      upEv.preventDefault();
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);

      try {
        if (targetEl && targetEl.hasPointerCapture(pointerId)) {
          targetEl.releasePointerCapture(pointerId);
        }
      } catch {
        // ignore
      }

      document.body.style.userSelect = "";

      setWidth(curW);
      setHeight(curH);
      setX(curX);
      setY(curY);

      updateDOMConfig({ width: curW, height: curH, x: curX, y: curY });
      notifyDocumentChange();
      triggerWorkspaceReflow(figureEl);
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
  };

  return (
    <div
      ref={containerRef}
      onPointerDown={handleDragPointerDown}
      className="relative inline-flex flex-col items-center justify-center cursor-grab active:cursor-grabbing select-none group"
      style={{
        width: `${width}px`,
        height: `${height}px`,
        opacity: config.opacity ?? 1,
        filter:
          typeof config.shadow === "string"
            ? config.shadow
            : config.shadow
              ? "drop-shadow(0 4px 8px rgba(0,0,0,0.22))"
              : undefined,
        transform:
          [
            rotate ? `rotate(${rotate}deg)` : "",
            config.flipH ? "scaleX(-1)" : "",
            config.flipV ? "scaleY(-1)" : "",
          ]
            .filter(Boolean)
            .join(" ") || undefined,
      }}
    >
      {/* EXACTLY ONE SELECTION CONTAINER OVERLAY WHEN SELECTED */}
      {isSelected && (
        <div
          data-editor-ui="true"
          className="absolute inset-0 border border-dashed border-primary/90 pointer-events-none rounded-xs z-20"
        />
      )}

      {/* SHAPE ICON SVG */}
      <div className="w-full h-full flex items-center justify-center relative overflow-hidden pointer-events-none">
        <ShapeIcon
          type={config.type}
          className="w-full h-full"
          fill={fillColor}
          stroke={strokeColor || "#000000"}
          strokeWidth={strokeWidth || 1.5}
          hidePlaceholder={!!text || isEditingText}
        />

        {/* Optional Text inside shape (editable on demand or read-only) */}
        {isEditingText ? (
          <input
            ref={textInputRef}
            type="text"
            value={text}
            onChange={(e) => handleTextChange(e.target.value)}
            onBlur={() => setIsEditingText(false)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === "Escape") {
                setIsEditingText(false);
                try {
                  figureEl.focus({ preventScroll: true });
                } catch {
                  // ignore
                }
              }
              e.stopPropagation();
            }}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            style={fontSize ? { fontSize: `${fontSize}pt`, lineHeight: 1.2 } : undefined}
            className={`absolute inset-x-2 top-1/2 -translate-y-1/2 text-center ${fontSize ? "" : "text-xs"} font-semibold bg-card/90 dark:bg-[#1f2d3d] text-foreground dark:text-white rounded px-1 py-0.5 border border-primary shadow-xs z-30 outline-hidden pointer-events-auto`}
          />
        ) : text ? (
          <span
            style={fontSize ? { fontSize: `${fontSize}pt` } : undefined}
            className={`absolute inset-0 flex items-center justify-center text-center leading-tight break-words whitespace-normal ${fontSize ? "" : "text-xs"} font-semibold text-foreground dark:text-white pointer-events-none px-2 py-1 select-none`}
          >
            {text}
          </span>
        ) : null}
      </div>

      {/* EXACTLY 8 INTERACTIVE RESIZE HANDLES WHEN SELECTED */}
      {isSelected && (
        <>
          {/* 1. Top-Left */}
          <div
            data-editor-ui="true"
            onPointerDown={(e) => handleResizePointerDown(e, "nw")}
            className="resize-handle absolute top-0 left-0 -translate-x-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full bg-card border-2 border-primary shadow-md cursor-nwse-resize z-50 hover:scale-125 transition-transform"
            title="Resize shape (Top-Left)"
          />
          {/* 2. Top-Center */}
          <div
            data-editor-ui="true"
            onPointerDown={(e) => handleResizePointerDown(e, "n")}
            className="resize-handle absolute top-0 left-1/2 -translate-x-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full bg-card border-2 border-primary shadow-md cursor-ns-resize z-50 hover:scale-125 transition-transform"
            title="Resize shape height (Top-Center)"
          />
          {/* 3. Top-Right */}
          <div
            data-editor-ui="true"
            onPointerDown={(e) => handleResizePointerDown(e, "ne")}
            className="resize-handle absolute top-0 right-0 translate-x-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full bg-card border-2 border-primary shadow-md cursor-nesw-resize z-50 hover:scale-125 transition-transform"
            title="Resize shape (Top-Right)"
          />
          {/* 4. Middle-Right */}
          <div
            data-editor-ui="true"
            onPointerDown={(e) => handleResizePointerDown(e, "e")}
            className="resize-handle absolute top-1/2 right-0 translate-x-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full bg-card border-2 border-primary shadow-md cursor-ew-resize z-50 hover:scale-125 transition-transform"
            title="Resize shape width (Middle-Right)"
          />
          {/* 5. Bottom-Right */}
          <div
            data-editor-ui="true"
            onPointerDown={(e) => handleResizePointerDown(e, "se")}
            className="resize-handle absolute bottom-0 right-0 translate-x-1/2 translate-y-1/2 w-3.5 h-3.5 rounded-full bg-card border-2 border-primary shadow-md cursor-nwse-resize z-50 hover:scale-125 transition-transform"
            title="Resize shape (Bottom-Right)"
          />
          {/* 6. Bottom-Center */}
          <div
            data-editor-ui="true"
            onPointerDown={(e) => handleResizePointerDown(e, "s")}
            className="resize-handle absolute bottom-0 left-1/2 -translate-x-1/2 translate-y-1/2 w-3.5 h-3.5 rounded-full bg-card border-2 border-primary shadow-md cursor-ns-resize z-50 hover:scale-125 transition-transform"
            title="Resize shape height (Bottom-Center)"
          />
          {/* 7. Bottom-Left */}
          <div
            data-editor-ui="true"
            onPointerDown={(e) => handleResizePointerDown(e, "sw")}
            className="resize-handle absolute bottom-0 left-0 -translate-x-1/2 translate-y-1/2 w-3.5 h-3.5 rounded-full bg-card border-2 border-primary shadow-md cursor-nesw-resize z-50 hover:scale-125 transition-transform"
            title="Resize shape (Bottom-Left)"
          />
          {/* 8. Middle-Left */}
          <div
            data-editor-ui="true"
            onPointerDown={(e) => handleResizePointerDown(e, "w")}
            className="resize-handle absolute top-1/2 left-0 -translate-x-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full bg-card border-2 border-primary shadow-md cursor-ew-resize z-50 hover:scale-125 transition-transform"
            title="Resize shape width (Middle-Left)"
          />
        </>
      )}

      {/* Floating Toolbar Controls when selected */}
      {isSelected && (
        <div
          data-editor-ui="true"
          className="absolute -top-14 left-1/2 -translate-x-1/2 flex items-center gap-1.5 bg-foreground/95 text-primary-foreground p-1.5 rounded-xl shadow-xl text-11px backdrop-blur-xs z-50 whitespace-nowrap"
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {/* Edit Button */}
          <button
            type="button"
            title="Edit Text"
            onClick={(e) => {
              e.stopPropagation();
              setIsEditingText(true);
            }}
            onPointerDown={(e) => e.stopPropagation()}
            className="flex items-center gap-1 px-2 py-0.5 rounded hover:bg-secondary-foreground text-secondary hover:text-primary-foreground transition-colors cursor-pointer"
          >
            <Type className="w-3.5 h-3.5" />
            <span>Edit</span>
          </button>

          <div className="w-px h-3.5 bg-secondary-foreground mx-0.5" />

          {/* Wrap Text & Alignment Popover */}
          <div className="relative flex items-center">
            <button
              ref={wrapBtnRef}
              type="button"
              title="Wrap Text & Position"
              onClick={(e) => {
                e.stopPropagation();
                setIsWrapMenuOpen((prev) => !prev);
              }}
              onPointerDown={(e) => e.stopPropagation()}
              className={`flex items-center gap-1 px-2 py-0.5 rounded transition-colors cursor-pointer ${
                isWrapMenuOpen
                  ? "bg-primary text-primary-foreground"
                  : "hover:bg-secondary-foreground text-secondary hover:text-primary-foreground"
              }`}
            >
              <WrapText className="w-3.5 h-3.5" />
              <span>{IMAGE_WRAP_MODE_LABELS[wrapMode]}</span>
            </button>

            <ImageWrapPopover
              isOpen={isWrapMenuOpen}
              wrapMode={wrapMode}
              alignment={alignment}
              anchorRef={wrapBtnRef}
              onSelectWrap={handleWrapModeChange}
              onSelectAlignment={handleAlignmentChange}
              onClose={() => setIsWrapMenuOpen(false)}
            />
          </div>

          <div className="w-px h-3.5 bg-secondary-foreground mx-0.5" />

          {/* Delete Button */}
          <button
            type="button"
            title="Delete Shape"
            onClick={handleDelete}
            onPointerDown={(e) => e.stopPropagation()}
            className="flex items-center gap-1 px-2 py-0.5 rounded text-destructive hover:bg-destructive/20 hover:text-destructive/30 transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Delete</span>
          </button>
        </div>
      )}

      {/* Context Menu on Right Click */}
      {contextMenuPos && (
        <div
          data-editor-ui="true"
          className="fixed z-[99999] w-40 rounded-lg border border-secondary bg-card/98 backdrop-blur-md p-1 shadow-xl text-xs text-foreground animate-in fade-in zoom-in-95 duration-100 select-none dark:bg-[#111D29] dark:border-muted dark:text-muted-foreground"
          style={{
            top: Math.max(8, Math.min(contextMenuPos.y, window.innerHeight - 90)),
            left: Math.max(8, Math.min(contextMenuPos.x, window.innerWidth - 170)),
          }}
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setContextMenuPos(null);
              setIsEditingText(true);
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-muted dark:hover:bg-muted text-secondary-foreground dark:text-muted-foreground font-medium transition-colors cursor-pointer"
          >
            <Type className="w-3.5 h-3.5" />
            <span>Edit</span>
          </button>
          <div className="my-1 h-px bg-muted dark:bg-muted" />
          <button
            type="button"
            onClick={handleDelete}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-destructive/10 text-destructive dark:hover:bg-destructive/50 font-medium transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5 text-destructive" />
            <span>Delete</span>
          </button>
        </div>
      )}
    </div>
  );
}


