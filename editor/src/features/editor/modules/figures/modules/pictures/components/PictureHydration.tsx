import React, { useEffect, useState, useCallback, useRef } from "react";
import ReactDOM from "react-dom";
import { DocumentPictureRenderer } from "./DocumentPictureRenderer";
import type { CanvasPicture, PictureMountInfo, PictureInsertEventDetail } from "../types";
import { extractPictureTitle, generatePictureHTML } from "../utils";
import { PICTURE_INSERT_EVENT } from "../constants";
import {
  FIGURE_DELETE_EVENT,
  ensureFigureFocusable,
} from "@/features/editor/modules/figures/utils/figureSelection";
import {
  clampFigureDimensions,
  triggerWorkspaceReflow,
  unwrapNestedFiguresInPage,
} from "@/features/editor/modules/figures/utils/figurePositioning";
import {
  DEFAULT_IMAGE_WRAP_MODE,
  applyImageWrapStylesToElement,
  normalizeImageWrapMode,
  type ImageWrapAlignment,
  type ImageWrapMode,
} from "@/features/editor/modules/figures/utils/imageWrap";

export type { PictureMountInfo };

export const PictureHydration: React.FC = () => {
  const [mounts, setMounts] = useState<PictureMountInfo[]>([]);
  const mountsRef = useRef<PictureMountInfo[]>([]);
  mountsRef.current = mounts;

  const scanDocumentForPictures = useCallback(() => {
    // PDF imports are full-page content, not floating pictures. Older saved
    // imports may already have been wrapped before this exclusion existed;
    // unwrap them so the original page-sized image and dimensions survive.
    document.querySelectorAll("figure.editor-picture-figure").forEach((figure) => {
      const importedPage = figure.querySelector<HTMLImageElement>("img[data-imported-pdf-page='true']");
      if (importedPage?.parentElement) {
        figure.replaceWith(importedPage);
      }
    });

    // Find all picture figures inside contenteditable containers (excluding shapes and icons)
    const rawFound = Array.from(
      document.querySelectorAll(
        '.editor-picture-figure, figure[data-picture-figure="true"]'
      )
    ) as HTMLElement[];

    const foundFigureEls: HTMLElement[] = rawFound.filter(
      (fig) =>
        !fig.classList.contains("editor-shape-figure") &&
        !fig.classList.contains("editor-icon-figure") &&
        !fig.hasAttribute("data-shape-figure") &&
        !fig.hasAttribute("data-icon-figure")
    );

    // Also look for un-annotated figures and standalone <img> tags inside document pages (excluding shapes/icons)
    const editablePages = document.querySelectorAll(
      '[data-editor-page][contenteditable="true"], [contenteditable="true"][data-page-id]:not([data-hf-type])'
    );
    editablePages.forEach((page) => {
      if (page.hasAttribute("data-hf-type") || page.closest("[data-hf-container]")) return;
      const allImgs = Array.from(page.querySelectorAll("img")) as HTMLImageElement[];
      allImgs.forEach((img) => {
        // Keep a PDF page image at the page's physical size. Picture hydration
        // assigns ordinary inserted pictures a fixed canvas size and caption.
        if (img.matches("img[data-imported-pdf-page='true']")) return;

        // Skip images inside React portal mounts of non-picture modules
        if (
          img.closest(".editor-shape-mount") ||
          img.closest(".editor-icon-mount") ||
          img.closest(".editor-chart-mount") ||
          img.closest(".editor-smartart-mount")
        ) {
          return;
        }

        let fig = img.closest("figure") as HTMLElement | null;
        if (!fig) {
          // Infer wrapping & position from existing imported <img> styles/attributes
          const imgStyle = img.style;
          const imgWrapAttr = img.getAttribute("data-wrap-mode");
          const imgAlignAttr = img.getAttribute("data-wrap-align");
          let inferredWrap: ImageWrapMode = imgWrapAttr
            ? normalizeImageWrapMode(imgWrapAttr, DEFAULT_IMAGE_WRAP_MODE)
            : DEFAULT_IMAGE_WRAP_MODE;
          let inferredAlign: ImageWrapAlignment =
            imgAlignAttr === "right" || imgAlignAttr === "center" || imgAlignAttr === "left"
              ? imgAlignAttr
              : "left";
          let inferredX = 0;
          let inferredY = 0;

          if (!imgWrapAttr) {
            if (imgStyle.position === "absolute") {
              inferredWrap = Number(imgStyle.zIndex) === 1 ? "behind" : "inFront";
              inferredX = parseFloat(imgStyle.left) || 0;
              inferredY = parseFloat(imgStyle.top) || 0;
            } else if (imgStyle.float === "left" || imgStyle.float === "right") {
              inferredWrap = "square";
              inferredAlign = imgStyle.float === "right" ? "right" : "left";
            } else if (imgStyle.display === "block" && (imgStyle.margin.includes("auto") || imgStyle.clear === "both")) {
              inferredWrap = "topBottom";
              inferredAlign = "center";
            } else {
              inferredWrap = "inline";
            }
          } else {
            inferredX = parseFloat(imgStyle.left) || 0;
            inferredY = parseFloat(imgStyle.top) || 0;
          }

          const rawImgW =
            parseFloat(imgStyle.width) ||
            Number(img.getAttribute("width")) ||
            (img.naturalWidth ? Math.min(img.naturalWidth, 480) : 320);
          const rawImgH =
            parseFloat(imgStyle.height) ||
            Number(img.getAttribute("height")) ||
            (img.naturalHeight && img.naturalWidth
              ? Math.round((rawImgW * img.naturalHeight) / img.naturalWidth)
              : Math.round(rawImgW * 0.66));

          // Auto-wrap standalone <img> cleanly in figure structure while keeping inline/wrapped flow intact
          fig = document.createElement("figure");
          fig.className = "editor-figure editor-picture-figure";
          fig.setAttribute("data-picture-figure", "true");
          const picId = `figure-pic-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
          fig.id = picId;
          fig.setAttribute("data-picture-id", picId);
          fig.setAttribute("data-picture-selected", "false");
          fig.setAttribute("contenteditable", "false");

          const initCfg: CanvasPicture = {
            id: picId,
            src: img.src,
            title: img.alt?.trim() || extractPictureTitle(img.src || "", img.alt?.trim()),
            mode: "withoutTitle",
            wrapMode: inferredWrap,
            alignment: inferredAlign,
            x: inferredX,
            y: inferredY,
            width: Math.round(rawImgW),
            height: Math.round(rawImgH),
            rotate: 0,
            selected: false,
          };
          fig.setAttribute("data-picture-config", encodeURIComponent(JSON.stringify(initCfg)));
          applyImageWrapStylesToElement(fig, {
            wrapMode: inferredWrap,
            alignment: inferredAlign,
            width: initCfg.width || 320,
            x: inferredX,
            y: inferredY,
          });

          const parent = img.parentNode;
          if (parent) {
            parent.insertBefore(fig, img);
            const mount = document.createElement("div");
            mount.className = "editor-picture-mount";
            mount.setAttribute("data-picture-mount-id", picId);
            mount.style.width = "100%";
            mount.style.display = "block";
            mount.appendChild(img);
            fig.appendChild(mount);
          }
        }

        if (
          fig &&
          !fig.classList.contains("editor-shape-figure") &&
          !fig.classList.contains("editor-icon-figure") &&
          !fig.hasAttribute("data-shape-figure") &&
          !fig.hasAttribute("data-icon-figure") &&
          !foundFigureEls.includes(fig)
        ) {
          foundFigureEls.push(fig);
        }
      });
    });

    const newMounts: PictureMountInfo[] = [];

    foundFigureEls.forEach((figEl) => {
      figEl.oncontextmenu = (e) => e.preventDefault();
      figEl.classList.add("editor-picture-figure");
      figEl.setAttribute("data-picture-figure", "true");
      figEl.setAttribute("contenteditable", "false");
      ensureFigureFocusable(figEl);

      let pictureId = figEl.getAttribute("data-picture-id") || figEl.id;
      if (!pictureId) {
        pictureId = `figure-pic-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
        figEl.id = pictureId;
        figEl.setAttribute("data-picture-id", pictureId);
      }

      let mountEl = figEl.querySelector(".editor-picture-mount") as HTMLElement | null;
      if (!mountEl) {
        mountEl = document.createElement("div");
        mountEl.className = "editor-picture-mount";
        mountEl.setAttribute("data-picture-mount-id", pictureId);
        mountEl.style.width = "100%";
        mountEl.style.display = "block";

        const existingImg = figEl.querySelector("img");
        if (existingImg) {
          mountEl.appendChild(existingImg);
          figEl.insertBefore(mountEl, figEl.firstChild);
        } else {
          figEl.appendChild(mountEl);
        }
      }

      const pictureSelectedAttr = figEl.getAttribute("data-picture-selected");
      const isSel = pictureSelectedAttr !== "false";

      const rawConfig = figEl.getAttribute("data-picture-config");
      const imgEl = figEl.querySelector("img");

      const rawW = figEl.offsetWidth || (imgEl?.naturalWidth ? Math.min(imgEl.naturalWidth, 600) : 360);
      const clampedInit = clampFigureDimensions(figEl, rawW, 240, {
        minWidth: 30,
        minHeight: 30,
        maxWidth: 1000,
        maxHeight: 800,
        preserveAspectRatio: true,
        captionAllowance: figEl.querySelector("figcaption") ? 36 : 0,
      });

      let config: CanvasPicture = {
        id: pictureId,
        wrapMode: normalizeImageWrapMode(figEl.getAttribute("data-wrap-mode"), DEFAULT_IMAGE_WRAP_MODE),
        alignment: (figEl.getAttribute("data-wrap-align") as ImageWrapAlignment | null) || "left",
        x: 0,
        y: 0,
        width: clampedInit.width,
        height: clampedInit.height,
        rotate: 0,
        selected: isSel,
      };

      if (imgEl && imgEl.src) {
        config.src = imgEl.src;
        config.title = imgEl.alt || "Picture";
      }

      if (rawConfig) {
        try {
          config = { ...config, ...JSON.parse(decodeURIComponent(rawConfig)) };
          if (pictureSelectedAttr !== null) {
            config.selected = isSel;
          }
        } catch {
          // fallback
        }
      } else {
        figEl.setAttribute("data-picture-config", encodeURIComponent(JSON.stringify(config)));
      }

      const existing = mountsRef.current.find(
        (m) => m.id === pictureId && m.mountEl === mountEl
      );

      if (!existing && mountEl) {
        mountEl.innerHTML = "";
      }

      newMounts.push({
        id: pictureId,
        figureEl: figEl,
        mountEl,
        config,
      });
    });

    const hadMountCountChange = mountsRef.current.length !== newMounts.length;

    setMounts((prev) => {
      if (
        prev.length === newMounts.length &&
        prev.every(
          (p, i) =>
            p.id === newMounts[i].id &&
            p.mountEl === newMounts[i].mountEl &&
            p.config.src === newMounts[i].config.src &&
            p.config.selected === newMounts[i].config.selected &&
            p.config.wrapMode === newMounts[i].config.wrapMode &&
            p.config.alignment === newMounts[i].config.alignment
        )
      ) {
        return prev;
      }
      return newMounts;
    });

    if (hadMountCountChange && newMounts.length > 0) {
      requestAnimationFrame(() => triggerWorkspaceReflow());
    }
  }, []);

  useEffect(() => {
    scanDocumentForPictures();
    const interval = setInterval(scanDocumentForPictures, 800);
    const observer = new MutationObserver(scanDocumentForPictures);
    observer.observe(document.body, { childList: true, subtree: true });
    const handleDeleted = () => scanDocumentForPictures();
    window.addEventListener(FIGURE_DELETE_EVENT, handleDeleted);

    return () => {
      clearInterval(interval);
      observer.disconnect();
      window.removeEventListener(FIGURE_DELETE_EVENT, handleDeleted);
    };
  }, [scanDocumentForPictures]);

  // Ensure pf-insert-picture events are inserted into the editor document even if PicturesSection is unmounted
  useEffect(() => {
    const handleInsertPictureFallback = (event: Event) => {
      if ((window as unknown as { __hasPicturesSection?: boolean }).__hasPicturesSection) {
        return; // PicturesSection is actively handling this event; do not duplicate
      }
      const customEvent = event as CustomEvent<PictureInsertEventDetail>;
      if (!customEvent.detail) return;
      if (customEvent.detail.mode !== "titleOnly" && !customEvent.detail.src) return;

      const { src, name, mode, caption } = customEvent.detail;
      const html = generatePictureHTML({
        src: src || "",
        name: name || "Image",
        mode: mode || "withTitle",
        caption,
      });

      const activeEl = document.activeElement;
      const bodySelector =
        '[data-editor-page][contenteditable="true"], [contenteditable="true"][data-page-id]:not([data-hf-type])';
      const candidateFromActive = activeEl?.closest(bodySelector) as HTMLElement | null;
      const editable =
        (candidateFromActive &&
        !candidateFromActive.hasAttribute("data-hf-type") &&
        !candidateFromActive.closest("[data-hf-container]")
          ? candidateFromActive
          : null) || document.querySelector<HTMLElement>(bodySelector);

      if (editable) {
        if (editable.children.length === 0 && !(editable.textContent || "").trim()) {
          editable.innerHTML = "<p><br></p>";
        }
        editable.focus({ preventScroll: true });
        const sel = window.getSelection();
        if (sel && (sel.rangeCount === 0 || !editable.contains(sel.getRangeAt(0).startContainer))) {
          const range = document.createRange();
          const lastBlock = (editable.lastElementChild || editable) as HTMLElement;
          range.selectNodeContents(lastBlock);
          range.collapse(false);
          sel.removeAllRanges();
          sel.addRange(range);
        }
        if (sel && sel.rangeCount > 0) {
          const range = sel.getRangeAt(0);
          range.deleteContents();
          const parentBlock = (
            range.startContainer.nodeType === Node.ELEMENT_NODE
              ? (range.startContainer as HTMLElement)
              : range.startContainer.parentElement
          )?.closest("p, h1, h2, h3, h4, h5, h6, li, blockquote");
          if (
            parentBlock &&
            parentBlock.childNodes.length === 1 &&
            parentBlock.firstElementChild?.tagName === "BR"
          ) {
            parentBlock.firstElementChild.remove();
            range.selectNodeContents(parentBlock);
            range.collapse(true);
          } else if (
            range.startContainer === editable
          ) {
            const p = document.createElement("p");
            editable.insertBefore(p, editable.childNodes[range.startOffset] || null);
            range.selectNodeContents(p);
            range.collapse(true);
          }
          const frag = range.createContextualFragment(html);
          const lastInserted = frag.lastChild;
          range.insertNode(frag);
          if (lastInserted) {
            const afterRange = document.createRange();
            afterRange.setStartAfter(lastInserted);
            afterRange.collapse(true);
            sel.removeAllRanges();
            sel.addRange(afterRange);
          }
        } else {
          document.execCommand("insertHTML", false, html);
        }
        unwrapNestedFiguresInPage(editable);
        editable.dispatchEvent(new Event("input", { bubbles: true }));
        requestAnimationFrame(() => triggerWorkspaceReflow(editable));
      }
    };

    window.addEventListener(PICTURE_INSERT_EVENT, handleInsertPictureFallback);
    return () => {
      window.removeEventListener(PICTURE_INSERT_EVENT, handleInsertPictureFallback);
    };
  }, []);

  return (
    <>
      {mounts.map((m) =>
        ReactDOM.createPortal(
          <DocumentPictureRenderer key={m.id} config={m.config} figureEl={m.figureEl} />,
          m.mountEl
        )
      )}
    </>
  );
};
