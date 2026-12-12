import React, { useState, useEffect, useRef } from "react";
import { Trash2, RotateCw, Plus, Minus, WrapText } from "lucide-react";
import type { CanvasPicture, ResizeHandle } from "../types";
import {
  MIN_PICTURE_WIDTH,
  MIN_PICTURE_HEIGHT,
  MAX_PICTURE_WIDTH,
  MAX_PICTURE_HEIGHT,
  DEFAULT_PICTURE_WIDTH,
  DEFAULT_PICTURE_HEIGHT,
} from "../constants";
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
  DEFAULT_IMAGE_WRAP_MODE,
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

export type { CanvasPicture, ResizeHandle };

interface DocumentPictureRendererProps {
  config: CanvasPicture;
  figureEl: HTMLElement;
}

export const DocumentPictureRenderer: React.FC<DocumentPictureRendererProps> = ({
  config,
  figureEl,
}) => {
  const [x, setX] = useState<number>(config.x || 0);
  const [y, setY] = useState<number>(config.y || 0);
  const [width, setWidth] = useState<number>(config.width || DEFAULT_PICTURE_WIDTH);
  const [height, setHeight] = useState<number>(config.height || DEFAULT_PICTURE_HEIGHT);
  const [rotate, setRotate] = useState<number>(config.rotate || 0);
  const [wrapMode, setWrapMode] = useState<ImageWrapMode>(
    normalizeImageWrapMode(
      config.wrapMode || figureEl.getAttribute("data-wrap-mode"),
      DEFAULT_IMAGE_WRAP_MODE
    )
  );
  const [alignment, setAlignment] = useState<ImageWrapAlignment>(
    config.alignment ||
      (figureEl.getAttribute("data-wrap-align") as ImageWrapAlignment | null) ||
      "left"
  );
  const [isWrapMenuOpen, setIsWrapMenuOpen] = useState<boolean>(false);
  const wrapBtnRef = useRef<HTMLButtonElement>(null);

  const initialSelected =
    config.selected !== undefined
      ? config.selected
      : figureEl.getAttribute("data-picture-selected") !== "false";

  const [isSelected, setIsSelectedState] = useState<boolean>(initialSelected);
  const containerRef = useRef<HTMLDivElement>(null);

  // Sync newly inserted picture selection once on mount and subscribe to unified selection events
  useEffect(() => {
    ensureFigureFocusable(figureEl);
    if (initialSelected) {
      selectFigureElement(figureEl, { additive: false, focus: false });
    }

    const syncSelection = () => {
      const selected = isFigureSelected(figureEl);
      setIsSelectedState(selected);
      if (!selected) {
        setIsWrapMenuOpen(false);
      }
      updateDOMConfig({ selected });
    };

    window.addEventListener(FIGURE_SELECTION_EVENT, syncSelection);
    return () => {
      window.removeEventListener(FIGURE_SELECTION_EVENT, syncSelection);
    };
  }, [figureEl]);

  const stateRef = useRef({ x, y, width, height, wrapMode, alignment });
  stateRef.current = { x, y, width, height, wrapMode, alignment };

  const clampAndSyncToPage = () => {
    if (figureEl.hasAttribute("data-dragging-figure")) return;
    const cur = stateRef.current;
    const isAbs = isAbsoluteLayerWrapMode(cur.wrapMode);
    const clampedDims = clampFigureDimensions(figureEl, cur.width, cur.height, {
      minWidth: MIN_PICTURE_WIDTH,
      minHeight: MIN_PICTURE_HEIGHT,
      maxWidth: MAX_PICTURE_WIDTH,
      maxHeight: MAX_PICTURE_HEIGHT,
      preserveAspectRatio: true,
    });
    const clampedPos = clampFigureOffset(
      figureEl,
      cur.x,
      cur.y,
      clampedDims.width,
      clampedDims.height,
      {
        isAbsolute: isAbs,
        currentLeft: isAbs ? 0 : cur.x,
        currentTop: isAbs ? 0 : cur.y,
      }
    );

    if (
      clampedDims.width !== cur.width ||
      clampedDims.height !== cur.height ||
      clampedPos.x !== cur.x ||
      clampedPos.y !== cur.y
    ) {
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

  // Synchronize figure element styles (dimensions, wrapping mode, alignment, offset, mount height)
  useEffect(() => {
    applyImageWrapStylesToElement(figureEl, {
      wrapMode,
      alignment,
      width,
      x,
      y,
    });

    const mountEl = figureEl.querySelector(".editor-picture-mount") as HTMLElement | null;
    if (mountEl) {
      mountEl.style.width = "100%";
      mountEl.style.height = `${height}px`;
      mountEl.style.minHeight = `${height}px`;
    }
  }, [width, height, x, y, wrapMode, alignment, figureEl]);

  // Clamp picture bounds on initial mount, reflow, and cross-page reposition sync
  useEffect(() => {
    clampAndSyncToPage();
    const handleReflow = () => clampAndSyncToPage();
    const handleRepositioned = (ev: Event) => {
      const detail = (ev as CustomEvent<{
        figureEl?: HTMLElement;
        x?: number;
        y?: number;
        alignment?: ImageWrapAlignment;
      }>).detail;
      if (!detail || detail.figureEl !== figureEl) return;
      if (typeof detail.x === "number") {
        setX(detail.x);
        stateRef.current.x = detail.x;
      }
      if (typeof detail.y === "number") {
        setY(detail.y);
        stateRef.current.y = detail.y;
      }
      if (detail.alignment) {
        setAlignment(detail.alignment);
        stateRef.current.alignment = detail.alignment;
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
        setWidth(detail.width);
        stateRef.current.width = detail.width;
      }
      if (typeof detail.height === "number") {
        setHeight(detail.height);
        stateRef.current.height = detail.height;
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

  // Pointer listener on figure element to select picture when clicked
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

  const updateDOMConfig = (updates: Partial<CanvasPicture>) => {
    try {
      const raw = figureEl.getAttribute("data-picture-config");
      const current = raw ? JSON.parse(decodeURIComponent(raw)) : {};
      const updated = { ...current, ...updates };
      figureEl.setAttribute("data-picture-config", encodeURIComponent(JSON.stringify(updated)));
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

  const handleDelete = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    deleteFigureElements([figureEl]);
  };

  const handleSizeChange = (deltaW: number, deltaH: number) => {
    const isAbs = isAbsoluteLayerWrapMode(stateRef.current.wrapMode);
    const clampedDims = clampFigureDimensions(figureEl, width + deltaW, height + deltaH, {
      minWidth: MIN_PICTURE_WIDTH,
      minHeight: MIN_PICTURE_HEIGHT,
      maxWidth: MAX_PICTURE_WIDTH,
      maxHeight: MAX_PICTURE_HEIGHT,
    });
    const clampedPos = clampFigureOffset(figureEl, x, y, clampedDims.width, clampedDims.height, {
      isAbsolute: isAbs,
      currentLeft: isAbs ? 0 : x,
      currentTop: isAbs ? 0 : y,
    });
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
    notifyDocumentChange();
    triggerWorkspaceReflow(figureEl);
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
    applyImageWrapStylesToElement(figureEl, {
      wrapMode,
      alignment: nextAlign,
      width,
      x: 0,
      y,
    });
    updateDOMConfig({ alignment: nextAlign, x: 0 });
    notifyDocumentChange();
    triggerWorkspaceReflow(figureEl);
  };

  // Drag & Move handler on picture body
  const handleDragPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;

    const target = e.target as HTMLElement | null;
    if (!target) return;

    // Ignore drag start on interactive handles, buttons, inputs, captions
    if (
      target.closest("button") ||
      target.closest("figcaption") ||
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
    const initialX = x;
    const initialY = y;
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

      if (!isDraggingStarted && Math.hypot(deltaScreenX, moveEv.clientY - startY) > 2) {
        isDraggingStarted = true;
        prevSectionZIndex = beginCrossPageFigureDrag(figureEl);
        document.body.style.cursor = "move";
        document.body.style.userSelect = "none";
      }

      if (!isDraggingStarted) return;

      autoScrollWorkspaceDuringDrag(moveEv.clientY, figureEl);

      const totalDeltaScreenY = moveEv.clientY - startY + (getWorkspaceScrollTop(figureEl) - startScrollTop);
      const deltaX = Math.round(deltaScreenX / scale);
      const deltaY = Math.round(totalDeltaScreenY / scale);
      const isAbs = isAbsoluteLayerWrapMode(stateRef.current.wrapMode);

      const clampedPos = clampFigureOffset(
        figureEl,
        initialX + deltaX,
        initialY + deltaY,
        stateRef.current.width,
        stateRef.current.height,
        {
          isAbsolute: isAbs,
          currentLeft: isAbs ? 0 : parseFloat(figureEl.style.left) || 0,
          currentTop: isAbs ? 0 : parseFloat(figureEl.style.top) || 0,
          allowCrossPageY: true,
        }
      );

      curX = clampedPos.x;
      curY = clampedPos.y;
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
        const samePagePos = clampFigureOffset(
          figureEl,
          curX,
          curY,
          stateRef.current.width,
          stateRef.current.height,
          {
            isAbsolute: isAbs,
            currentLeft: isAbs ? 0 : parseFloat(figureEl.style.left) || 0,
            currentTop: isAbs ? 0 : parseFloat(figureEl.style.top) || 0,
          }
        );
        setX(samePagePos.x);
        setY(samePagePos.y);
        figureEl.style.left = `${samePagePos.x}px`;
        figureEl.style.top = `${samePagePos.y}px`;
        updateDOMConfig({ x: samePagePos.x, y: samePagePos.y });

        if (isSideFloatWrapMode(stateRef.current.wrapMode)) {
          const metrics = getPageContentMetrics(figureEl);
          if (metrics) {
            const pageRect = metrics.pageEl.getBoundingClientRect();
            const figRect = figureEl.getBoundingClientRect();
            const figCenter = figRect.left + figRect.width / 2 - pageRect.left;
            const pageMid = pageRect.width / 2;
            const targetAlign: ImageWrapAlignment = figCenter > pageMid ? "right" : "left";
            if (targetAlign !== stateRef.current.alignment) {
              setAlignment(targetAlign);
              setX(0);
              applyImageWrapStylesToElement(figureEl, {
                wrapMode: stateRef.current.wrapMode,
                alignment: targetAlign,
                width: stateRef.current.width,
                x: 0,
                y: samePagePos.y,
              });
              updateDOMConfig({ alignment: targetAlign, x: 0 });
            }
          }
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

  // 8 Interactive resize handles with anchor corner stability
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
    const startW = width;
    const startH = height;
    const startXPos = x;
    const startYPos = y;
    const scale = getWorkspaceScale(figureEl);

    const minW = MIN_PICTURE_WIDTH;
    const minH = MIN_PICTURE_HEIGHT;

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

      const rawDims = clampFigureDimensions(figureEl, newW, newH, {
        minWidth: minW,
        minHeight: minH,
        maxWidth: MAX_PICTURE_WIDTH,
        maxHeight: MAX_PICTURE_HEIGHT,
      });

      if (handle.includes("w")) {
        newX = startXPos + (startW - rawDims.width);
      }
      if (handle.includes("n")) {
        newY = startYPos + (startH - rawDims.height);
      }

      const isAbs = isAbsoluteLayerWrapMode(stateRef.current.wrapMode);
      const clampedPos = clampFigureOffset(
        figureEl,
        newX,
        newY,
        rawDims.width,
        rawDims.height,
        {
          isAbsolute: isAbs,
          currentLeft: isAbs ? 0 : stateRef.current.x,
          currentTop: isAbs ? 0 : stateRef.current.y,
        }
      );

      curW = rawDims.width;
      curH = rawDims.height;
      curX = clampedPos.x;
      curY = clampedPos.y;

      setWidth(curW);
      setHeight(curH);
      setX(curX);
      setY(curY);

      figureEl.style.width = `${curW}px`;
      figureEl.style.height = "auto";
      figureEl.style.left = `${curX}px`;
      figureEl.style.top = `${curY}px`;
      figureEl.style.transform = "none";
      const mountEl = figureEl.querySelector(".editor-picture-mount") as HTMLElement | null;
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

      updateDOMConfig({ width: curW, height: curH, x: curX, y: curY });
      notifyDocumentChange();
      triggerWorkspaceReflow(figureEl);
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
  };

  const suppressRotateClickRef = useRef<boolean>(false);

  const applyRotation = (nextDeg: number) => {
    const normalized = ((nextDeg % 360) + 360) % 360;
    setRotate(normalized);
    updateDOMConfig({ rotate: normalized });
    notifyDocumentChange();
  };

  // Rotation button handler: click rotates +90 deg, drag rotates smoothly 360 deg
  const handleRotatePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    setIsWrapMenuOpen(false);
    if (!isFigureSelected(figureEl)) {
      selectFigureElement(figureEl, { additive: false, focus: true });
    }

    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    const startX = e.clientX;
    const startY = e.clientY;
    const startAngle = Math.atan2(startY - centerY, startX - centerX);
    const initialRotate = rotate;

    const targetEl = e.currentTarget;
    const pointerId = e.pointerId;

    try {
      targetEl.setPointerCapture(pointerId);
    } catch {
      // ignore
    }

    document.body.style.userSelect = "none";

    let curRotate = initialRotate;
    let didDrag = false;

    const onPointerMove = (moveEv: PointerEvent) => {
      moveEv.preventDefault();
      if (!didDrag && Math.hypot(moveEv.clientX - startX, moveEv.clientY - startY) > 3) {
        didDrag = true;
        document.body.style.cursor = "grabbing";
      }
      if (!didDrag) return;

      const currentAngle = Math.atan2(moveEv.clientY - centerY, moveEv.clientX - centerX);
      const deltaDeg = Math.round((currentAngle - startAngle) * (180 / Math.PI));
      const deg = ((initialRotate + deltaDeg) % 360 + 360) % 360;
      curRotate = deg;
      setRotate(deg);
      updateDOMConfig({ rotate: deg });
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
      document.body.style.cursor = "";

      suppressRotateClickRef.current = true;
      setTimeout(() => {
        suppressRotateClickRef.current = false;
      }, 0);

      if (didDrag) {
        updateDOMConfig({ rotate: curRotate });
        notifyDocumentChange();
      } else if (upEv.type === "pointerup") {
        applyRotation(initialRotate + 90);
      }
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
  };

  const handleRotateClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (suppressRotateClickRef.current) {
      suppressRotateClickRef.current = false;
      return;
    }
    setIsWrapMenuOpen(false);
    applyRotation(rotate + 90);
  };

  return (
    <div
      ref={containerRef}
      onPointerDown={handleDragPointerDown}
      className="relative inline-flex flex-col items-center justify-center cursor-pointer select-none group"
      style={{
        width: `${width}px`,
        height: `${height}px`,
      }}
    >
      {/* Rotated visual layer (image + selection box + corner/edge resize handles) */}
      <div
        className="relative w-full h-full flex items-center justify-center"
        style={{
          opacity: config.opacity ?? 1,
          boxShadow:
            typeof config.shadow === "string"
              ? config.shadow
              : config.shadow
                ? "0 8px 20px rgba(0, 0, 0, 0.22)"
                : undefined,
          border:
            config.borderWidth && config.borderWidth > 0
              ? `${config.borderWidth}px solid ${config.borderColor || "#000000"}`
              : undefined,
          borderRadius: config.borderRadius !== undefined ? `${config.borderRadius}px` : undefined,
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
        {/* SELECTION OVERLAY BOUNDING BOX WHEN SELECTED */}
        {isSelected && (
          <div data-editor-ui="true" className="absolute inset-0 border-2 border-dashed border-primary pointer-events-none rounded-xs z-20" />
        )}

        {/* RENDER PICTURE IMAGE */}
        {config.src && (
          <div
            className="w-full h-full flex items-center justify-center relative overflow-hidden rounded-xs pointer-events-none"
            style={{
              borderRadius: config.borderRadius !== undefined ? `${config.borderRadius}px` : undefined,
              clipPath: config.crop
                ? `inset(${config.crop.top ?? 0}% ${config.crop.right ?? 0}% ${config.crop.bottom ?? 0}% ${config.crop.left ?? 0}%)`
                : undefined,
            }}
          >
            <img
              src={config.src}
              alt={config.title || "Picture"}
              className="w-full h-full object-contain pointer-events-none select-none"
              draggable={false}
            />
          </div>
        )}

        {/* 8 INTERACTIVE RESIZE HANDLES WHEN SELECTED (Stitch Screen 2 spec: circular, blue fill with white border) */}
        {isSelected && (
          <>
            {/* Top-Left */}
            <div
              data-editor-ui="true"
              onPointerDown={(e) => handleResizePointerDown(e, "nw")}
              className="resize-handle absolute top-0 left-0 -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-primary border border-white shadow-xs cursor-nwse-resize z-50 hover:scale-125 transition-transform"
              title="Resize picture (Top-Left)"
            />
            {/* Top-Middle */}
            <div
              data-editor-ui="true"
              onPointerDown={(e) => handleResizePointerDown(e, "n")}
              className="resize-handle absolute top-0 left-1/2 -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-primary border border-white shadow-xs cursor-ns-resize z-50 hover:scale-125 transition-transform"
              title="Resize picture height (Top-Center)"
            />
            {/* Top-Right */}
            <div
              data-editor-ui="true"
              onPointerDown={(e) => handleResizePointerDown(e, "ne")}
              className="resize-handle absolute top-0 right-0 translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-primary border border-white shadow-xs cursor-nesw-resize z-50 hover:scale-125 transition-transform"
              title="Resize picture (Top-Right)"
            />
            {/* Middle-Right */}
            <div
              data-editor-ui="true"
              onPointerDown={(e) => handleResizePointerDown(e, "e")}
              className="resize-handle absolute top-1/2 right-0 translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-primary border border-white shadow-xs cursor-ew-resize z-50 hover:scale-125 transition-transform"
              title="Resize picture width (Middle-Right)"
            />
            {/* Bottom-Right */}
            <div
              data-editor-ui="true"
              onPointerDown={(e) => handleResizePointerDown(e, "se")}
              className="resize-handle absolute bottom-0 right-0 translate-x-1/2 translate-y-1/2 w-2.5 h-2.5 rounded-full bg-primary border border-white shadow-xs cursor-nwse-resize z-50 hover:scale-125 transition-transform"
              title="Resize picture (Bottom-Right)"
            />
            {/* Bottom-Middle */}
            <div
              data-editor-ui="true"
              onPointerDown={(e) => handleResizePointerDown(e, "s")}
              className="resize-handle absolute bottom-0 left-1/2 -translate-x-1/2 translate-y-1/2 w-2.5 h-2.5 rounded-full bg-primary border border-white shadow-xs cursor-ns-resize z-50 hover:scale-125 transition-transform"
              title="Resize picture height (Bottom-Center)"
            />
            {/* Bottom-Left */}
            <div
              data-editor-ui="true"
              onPointerDown={(e) => handleResizePointerDown(e, "sw")}
              className="resize-handle absolute bottom-0 left-0 -translate-x-1/2 translate-y-1/2 w-2.5 h-2.5 rounded-full bg-primary border border-white shadow-xs cursor-nesw-resize z-50 hover:scale-125 transition-transform"
              title="Resize picture (Bottom-Left)"
            />
            {/* Middle-Left */}
            <div
              data-editor-ui="true"
              onPointerDown={(e) => handleResizePointerDown(e, "w")}
              className="resize-handle absolute top-1/2 left-0 -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-primary border border-white shadow-xs cursor-ew-resize z-50 hover:scale-125 transition-transform"
              title="Resize picture width (Middle-Left)"
            />
          </>
        )}
      </div>

      {/* Floating Toolbar Controls when selected (Stitch Level 2 Elevation) */}
      {isSelected && (
        <div
          data-editor-ui="true"
          className="absolute -top-12 left-1/2 -translate-x-1/2 flex items-center gap-1.5 bg-card dark:bg-secondary border border-secondary dark:border-muted p-1 rounded-lg shadow-lg text-11px backdrop-blur-md z-50 whitespace-nowrap text-foreground dark:text-muted"
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {/* Size controls */}
          <div className="flex items-center gap-0.5 bg-muted dark:bg-muted px-1 py-0.5 rounded">
            <button
              type="button"
              title="Decrease size"
              onClick={() => handleSizeChange(-20, -15)}
              className="p-0.5 rounded hover:bg-secondary dark:hover:bg-secondary-foreground text-secondary-foreground dark:text-muted-foreground"
            >
              <Minus className="w-3 h-3" />
            </button>
            <span className="text-10px font-mono px-1 text-secondary-foreground dark:text-muted-foreground tabular-nums">
              {width}×{height}
            </span>
            <button
              type="button"
              title="Increase size"
              onClick={() => handleSizeChange(20, 15)}
              className="p-0.5 rounded hover:bg-secondary dark:hover:bg-secondary-foreground text-secondary-foreground dark:text-muted-foreground"
            >
              <Plus className="w-3 h-3" />
            </button>
          </div>

          <div className="w-px h-3.5 bg-secondary dark:bg-secondary-foreground" />

          {/* Word-style Wrap Text options */}
          <button
            ref={wrapBtnRef}
            type="button"
            data-picture-wrap-trigger="true"
            title={`Wrap Text: ${IMAGE_WRAP_MODE_LABELS[wrapMode]}`}
            onClick={(e) => {
              e.stopPropagation();
              setIsWrapMenuOpen((prev) => !prev);
            }}
            className={`flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium transition-colors ${
              isWrapMenuOpen
                ? "bg-primary/15 text-primary"
                : "text-secondary-foreground dark:text-muted-foreground hover:bg-muted"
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

          <div className="w-px h-3.5 bg-secondary dark:bg-secondary-foreground" />

          {/* Rotate Button (beside Delete) */}
          <button
            type="button"
            title="Rotate picture (click +90° or drag)"
            onPointerDown={handleRotatePointerDown}
            onClick={handleRotateClick}
            className="rotate-handle p-1 rounded text-secondary-foreground dark:text-muted-foreground hover:bg-muted dark:hover:bg-secondary-foreground/20 hover:text-primary transition-colors cursor-pointer active:cursor-grabbing"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>

          {/* Delete Button */}
          <button
            type="button"
            title="Delete Picture"
            onClick={handleDelete}
            className="p-1 rounded text-destructive hover:bg-destructive/10 dark:hover:bg-destructive/50 hover:text-destructive transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Stitch Dimension Watermark in lower right corner when selected */}
      {isSelected && (
        <div data-editor-ui="true" className="absolute bottom-1 right-1 bg-foreground/80 text-primary-foreground backdrop-blur-xs px-1.5 py-0.5 rounded text-9px font-mono shadow-xs pointer-events-none z-30">
          {width} × {height} px
        </div>
      )}
    </div>
  );
};
