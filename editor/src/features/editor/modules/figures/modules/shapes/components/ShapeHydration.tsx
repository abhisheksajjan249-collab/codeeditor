import React, { useEffect, useState, useCallback, useRef } from "react";
import ReactDOM from "react-dom";
import DocumentShapeRenderer from "./DocumentShapeRenderer";
import type { CanvasShape } from "../types/shape";
import {
  FIGURE_DELETE_EVENT,
  deleteFigureElements,
  ensureFigureFocusable,
} from "@/features/editor/modules/figures/utils/figureSelection";
import { triggerWorkspaceReflow } from "@/features/editor/modules/figures/utils/figurePositioning";
import {
  applyImageWrapStylesToElement,
  normalizeImageWrapMode,
  type ImageWrapAlignment,
} from "@/features/editor/modules/figures/utils/imageWrap";

interface ShapeMountInfo {
  id: string;
  figureEl: HTMLElement;
  mountEl: HTMLElement;
  config: CanvasShape;
}

export const ShapeHydration: React.FC = () => {
  const [mounts, setMounts] = useState<ShapeMountInfo[]>([]);
  const mountsRef = useRef<ShapeMountInfo[]>([]);
  mountsRef.current = mounts;

  const scanDocumentForShapes = useCallback(() => {
    const foundFigureEls = Array.from(
      document.querySelectorAll(".editor-shape-figure")
    ) as HTMLElement[];

    const newMounts: ShapeMountInfo[] = [];

    foundFigureEls.forEach((figEl) => {
      // Remove any erroneous picture/icon mounts that were mistakenly attached
      figEl.querySelectorAll(".editor-picture-mount, .editor-icon-mount").forEach((badMount) => badMount.remove());

      const shapeId = figEl.getAttribute("data-shape-id");
      const mountEl = figEl.querySelector(".editor-shape-mount") as HTMLElement | null;
      const rawConfig = figEl.getAttribute("data-shape-config");
      const shapeType = figEl.getAttribute("data-shape-type") || "rectangle";

      if (shapeId && mountEl) {
        figEl.setAttribute("contenteditable", "false");
        ensureFigureFocusable(figEl);
        const shapeSelectedAttr = figEl.getAttribute("data-shape-selected");
        const isSel = shapeSelectedAttr !== "false";

        let config: CanvasShape = {
          id: shapeId,
          type: shapeType,
          x: 0,
          y: 0,
          width: 140,
          height: 100,
          rotate: 0,
          fillColor: "transparent",
          strokeColor: "#000000",
          strokeWidth: 1.5,
          wrapMode: normalizeImageWrapMode(figEl.getAttribute("data-wrap-mode"), "square"),
          alignment: (figEl.getAttribute("data-wrap-align") as ImageWrapAlignment) || "left",
          selected: isSel,
        };

        if (rawConfig) {
          try {
            config = { ...config, ...JSON.parse(decodeURIComponent(rawConfig)) };
            if (shapeSelectedAttr !== null) {
              config.selected = isSel;
            }
          } catch {
            // fallback
          }
        }

        const effectiveWrap = normalizeImageWrapMode(
          config.wrapMode || figEl.getAttribute("data-wrap-mode"),
          "square"
        );
        const effectiveAlign: ImageWrapAlignment =
          config.alignment ||
          (figEl.getAttribute("data-wrap-align") as ImageWrapAlignment) ||
          "left";
        config.wrapMode = effectiveWrap;
        config.alignment = effectiveAlign;

        if (!figEl.hasAttribute("data-dragging-figure")) {
          applyImageWrapStylesToElement(figEl, {
            wrapMode: effectiveWrap,
            alignment: effectiveAlign,
            width: config.width || 140,
            x: config.x || 0,
            y: config.y || 0,
          });
        }

        const existing = mountsRef.current.find(
          (m) => m.id === shapeId && m.mountEl === mountEl
        );

        if (!existing) {
          mountEl.innerHTML = "";
        }

        newMounts.push({
          id: shapeId,
          figureEl: figEl,
          mountEl,
          config,
        });
      }
    });

    setMounts((prev) => {
      if (
        prev.length === newMounts.length &&
        prev.every(
          (p, i) =>
            p.id === newMounts[i].id &&
            p.mountEl === newMounts[i].mountEl &&
            JSON.stringify(p.config) === JSON.stringify(newMounts[i].config)
        )
      ) {
        return prev;
      }
      return newMounts;
    });
  }, []);

  useEffect(() => {
    scanDocumentForShapes();
    const interval = setInterval(scanDocumentForShapes, 1000);
    const observer = new MutationObserver(scanDocumentForShapes);
    observer.observe(document.body, { childList: true, subtree: true });
    const handleDeleted = () => scanDocumentForShapes();
    window.addEventListener(FIGURE_DELETE_EVENT, handleDeleted);

    return () => {
      clearInterval(interval);
      observer.disconnect();
      window.removeEventListener(FIGURE_DELETE_EVENT, handleDeleted);
    };
  }, [scanDocumentForShapes]);

  useEffect(() => {
    const firstFig = mountsRef.current[0]?.figureEl;
    if (firstFig) {
      triggerWorkspaceReflow(firstFig);
    }
  }, [mounts.length]);

  const handleDeleteShape = useCallback((shapeId: string, figEl: HTMLElement) => {
    deleteFigureElements([figEl]);
    setMounts((prev) => prev.filter((m) => m.id !== shapeId));
  }, []);

  return (
    <>
      {mounts.map((m) =>
        ReactDOM.createPortal(
          <DocumentShapeRenderer
            key={m.id}
            config={m.config}
            figureEl={m.figureEl}
            onDelete={() => handleDeleteShape(m.id, m.figureEl)}
          />,
          m.mountEl
        )
      )}
    </>
  );
};
