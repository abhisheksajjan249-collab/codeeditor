import React, { useEffect, useState, useCallback, useRef } from "react";
import ReactDOM from "react-dom";
import DocumentIconRenderer from "./DocumentIconRenderer";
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
  type ImageWrapMode,
} from "@/features/editor/modules/figures/utils/imageWrap";

interface IconMountInfo {
  id: string;
  figureEl: HTMLElement;
  mountEl: HTMLElement;
  config: {
    id: string;
    icon: string;
    x?: number;
    y?: number;
    width: number;
    height: number;
    rotate?: number;
    flipH?: boolean;
    flipV?: boolean;
    opacity?: number;
    shadow?: boolean | string;
    zIndex?: number;
    color: string;
    wrapMode?: ImageWrapMode;
    alignment?: ImageWrapAlignment;
    caption?: string;
  };
}

export const IconHydration: React.FC = () => {
  const [mounts, setMounts] = useState<IconMountInfo[]>([]);
  const mountsRef = useRef<IconMountInfo[]>([]);
  mountsRef.current = mounts;

  const scanDocumentForIcons = useCallback(() => {
    const foundFigureEls = Array.from(
      document.querySelectorAll(".editor-icon-figure")
    ) as HTMLElement[];

    const newMounts: IconMountInfo[] = [];

    foundFigureEls.forEach((figEl) => {
      const iconId = figEl.getAttribute("data-icon-id");
      const mountEl = figEl.querySelector(".editor-icon-mount") as HTMLElement | null;
      const rawConfig = figEl.getAttribute("data-icon-config");
      const iconName = figEl.getAttribute("data-icon-name") || "mdi:star";

      if (iconId && mountEl) {
        ensureFigureFocusable(figEl);
        let config: IconMountInfo["config"] = {
          id: iconId,
          icon: iconName,
          x: 0,
          y: 0,
          width: 64,
          height: 64,
          color: "#000000",
          wrapMode: normalizeImageWrapMode(figEl.getAttribute("data-wrap-mode"), "inline"),
          alignment: (figEl.getAttribute("data-wrap-align") as ImageWrapAlignment) || "left",
        };
        if (rawConfig) {
          try {
            config = { ...config, ...JSON.parse(decodeURIComponent(rawConfig)) };
          } catch {
            // fallback
          }
        }
        config.color = config.color || "#000000";
        const effectiveWrap = normalizeImageWrapMode(
          config.wrapMode || figEl.getAttribute("data-wrap-mode"),
          "inline"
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
            width: config.width || 64,
            x: config.x || 0,
            y: config.y || 0,
          });
        }

        const existing = mountsRef.current.find(
          (m) => m.id === iconId && m.mountEl === mountEl
        );

        if (!existing) {
          mountEl.innerHTML = "";
        }

        newMounts.push({
          id: iconId,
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
    scanDocumentForIcons();
    const interval = setInterval(scanDocumentForIcons, 1000);
    const observer = new MutationObserver(scanDocumentForIcons);
    observer.observe(document.body, { childList: true, subtree: true });
    const handleDeleted = () => scanDocumentForIcons();
    window.addEventListener(FIGURE_DELETE_EVENT, handleDeleted);

    return () => {
      clearInterval(interval);
      observer.disconnect();
      window.removeEventListener(FIGURE_DELETE_EVENT, handleDeleted);
    };
  }, [scanDocumentForIcons]);

  useEffect(() => {
    const firstFig = mountsRef.current[0]?.figureEl;
    if (firstFig) {
      triggerWorkspaceReflow(firstFig);
    }
  }, [mounts.length]);

  const handleDeleteIcon = useCallback((iconId: string, figEl: HTMLElement) => {
    deleteFigureElements([figEl]);
    setMounts((prev) => prev.filter((m) => m.id !== iconId));
  }, []);

  return (
    <>
      {mounts.map((m) =>
        ReactDOM.createPortal(
          <DocumentIconRenderer
            key={m.id}
            config={m.config}
            figureEl={m.figureEl}
            onDelete={() => handleDeleteIcon(m.id, m.figureEl)}
          />,
          m.mountEl
        )
      )}
    </>
  );
};
