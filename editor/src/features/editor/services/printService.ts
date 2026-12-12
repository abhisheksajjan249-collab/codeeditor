/**
 * Dedicated print and PDF generation service.
 * Clones document pages, removes editor chrome, snapshots charts/inputs/canvases, and invokes native print.
 */
import {
  convertInputsToStaticSpans,
  replaceCanvasesWithImages,
  stripEditorChromeFromClone,
} from "../utils/exportSnapshotUtil";
import { EDITOR_TYPOGRAPHY, pxToMm } from "../utils/documentLayoutConfig";

const isDarkBackgroundCss = (bg: string | undefined): boolean => {
  if (!bg) return false;
  const s = bg.trim().toLowerCase();
  let r = 255;
  let g = 255;
  let b = 255;
  if (s.startsWith("#")) {
    const h = s.slice(1);
    const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
    if (full.length >= 6) {
      r = parseInt(full.slice(0, 2), 16) || 0;
      g = parseInt(full.slice(2, 4), 16) || 0;
      b = parseInt(full.slice(4, 6), 16) || 0;
    }
  } else {
    const m = s.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
    if (m) {
      r = parseInt(m[1], 10);
      g = parseInt(m[2], 10);
      b = parseInt(m[3], 10);
    }
  }
  const luma = 0.299 * r + 0.587 * g + 0.114 * b;
  return luma < 140;
};

export const printService = {
  async printDocument(): Promise<void> {
    document.getElementById("print-root")?.remove();

    const pageElements = Array.from(
      document.querySelectorAll<HTMLElement>("section[data-page-id]")
    ).filter((el) => !el.closest("#print-root, .print-area, [data-thumb-page-id]"));
    if (pageElements.length === 0) {
      window.print();
      return;
    }

    const printRoot = document.createElement("div");
    printRoot.id = "print-root";
    printRoot.className = "print-area";
    // Keep printRoot hidden on screen until @media print overrides display to block !important
    printRoot.style.display = "none";
    const pageRules: string[] = [];
    let defaultPageRule = "";

    pageElements.forEach((page, index) => {
      const clone = page.cloneNode(true) as HTMLElement;
      clone.removeAttribute("data-page-id");
      clone.style.transform = "none";
      clone.style.transformOrigin = "initial";
      clone.style.marginBottom = "0";
      clone.style.outline = "none";

      // Page dimensions are held in unscaled CSS pixels at 96 dpi. Divide out workspace zoom
      // so zoomed editor views never distort printed paper dimensions or SVG charts.
      const rect = page.getBoundingClientRect();
      const zoomScale =
        page.offsetWidth > 0 && rect.width > 0 ? rect.width / page.offsetWidth : 1;
      const rawStyleW = Number.parseFloat(page.style.width);
      const rawStyleH = Number.parseFloat(page.style.height);
      const rawMinH = Number.parseFloat(page.style.minHeight);
      const widthPx =
        (Number.isFinite(rawStyleW) && rawStyleW > 0 ? rawStyleW : page.offsetWidth) ||
        Math.round(rect.width / zoomScale);
      const heightPx =
        (Number.isFinite(rawStyleH) && rawStyleH > 0
          ? rawStyleH
          : Number.isFinite(rawMinH) && rawMinH > 0
            ? rawMinH
            : page.offsetHeight) || Math.round(rect.height / zoomScale);

      if (Number.isFinite(widthPx) && Number.isFinite(heightPx) && widthPx > 0 && heightPx > 0) {
        const widthMm = pxToMm(widthPx);
        const heightMm = pxToMm(heightPx);
        const safePrintHeightMm = Math.max(10, Math.round((heightMm - 0.25) * 100) / 100);
        const pageName = `editor-page-${index}`;
        for (const property of ["width", "min-width", "max-width"]) {
          clone.style.setProperty(property, `${widthMm}mm`, "important");
        }
        for (const property of ["height", "min-height", "max-height"]) {
          clone.style.setProperty(property, `${safePrintHeightMm}mm`, "important");
        }
        clone.style.setProperty("page", pageName);
        clone.style.setProperty("overflow", "hidden", "important");
        clone.style.setProperty("box-sizing", "border-box", "important");
        if (!defaultPageRule) {
          defaultPageRule = `@page { size: ${widthMm}mm ${heightMm}mm; margin: 0; }`;
        }
        pageRules.push(`@page ${pageName} { size: ${widthMm}mm ${heightMm}mm; margin: 0; }`);
      }

      const hasCustomBorder = Boolean(
        page.style.border || page.style.borderTop || page.style.borderBottom ||
        page.style.borderLeft || page.style.borderRight
      );
      if (!hasCustomBorder) {
        clone.style.border = "none";
        clone.style.boxShadow = "none";
      }

      // Remove dark-mode utility class from page background unless custom pageColor is set
      if (!clone.style.backgroundColor) {
        clone.style.backgroundColor = "#ffffff";
      }

      clone.classList.add("print-page", "print-preview-page");
      if (index === pageElements.length - 1) clone.classList.add("print-last-page");

      // Preserve explicit SVG chart/icon/shape pixel dimensions before media print layout kicks in
      const liveSvgs = Array.from(page.querySelectorAll<SVGSVGElement>("svg"));
      const cloneSvgs = Array.from(clone.querySelectorAll<SVGSVGElement>("svg"));
      liveSvgs.forEach((liveSvg, svgIdx) => {
        const dstSvg = cloneSvgs[svgIdx];
        if (!dstSvg) return;
        if (liveSvg.closest('[data-editor-ui="true"], button, .resize-handle, .rotate-handle')) return;
        const svgRect = liveSvg.getBoundingClientRect();
        if (svgRect.width > 0 && svgRect.height > 0 && liveSvg.closest(".recharts-wrapper, .editor-chart-figure")) {
          const w = Math.max(1, Math.round(svgRect.width / zoomScale));
          const h = Math.max(1, Math.round(svgRect.height / zoomScale));
          dstSvg.setAttribute("width", String(w));
          dstSvg.setAttribute("height", String(h));
          dstSvg.style.width = `${w}px`;
          dstSvg.style.height = `${h}px`;
        }
      });

      clone.querySelectorAll(
        "[data-editor-ui], [data-table-control], [data-hf-label], .print\\:hidden, .absolute.-left-12, [data-no-print], .page-placeholder, [data-placeholder='true']"
      ).forEach((element) => element.remove());
      clone.querySelectorAll("[contenteditable]").forEach((element) => {
        element.removeAttribute("contenteditable");
        element.removeAttribute("suppresscontenteditablewarning");
      });

      // Preserve dark-mode surface adaptation when Page Color itself is dark; keep light Page Color readable
      const isDarkPaper = isDarkBackgroundCss(clone.style.backgroundColor);
      clone.setAttribute("data-paper-theme", isDarkPaper ? "dark" : "light");

      clone.querySelectorAll<HTMLElement>("[data-editor-page]").forEach((editableEl) => {
        editableEl.classList.remove("dark:text-white");
        editableEl.style.color = isDarkPaper ? "#ffffff" : "#000000";
        if (!editableEl.style.fontFamily) {
          editableEl.style.fontFamily = EDITOR_TYPOGRAPHY.fontFamilyCss;
        }
        // Allow flex body to fill safePrintHeightMm without pushing footer out by 0.25mm rounding
        editableEl.style.setProperty("min-height", "0px", "important");
        editableEl.style.setProperty("flex", "1 1 auto", "important");
        editableEl.style.setProperty("height", "auto", "important");

        // Remove redundant boundary page-break markers at start/end of an already-paginated sheet
        // so .page-break { break-after: page } never compounds with .print-page { break-after: page }.
        const breaks = Array.from(
          editableEl.querySelectorAll<HTMLElement>(".page-break, [data-page-break='true']")
        );
        breaks.forEach((brk) => {
          const isLeading = brk === editableEl.firstElementChild;
          const isTrailing =
            brk === editableEl.lastElementChild ||
            (brk.nextElementSibling === editableEl.lastElementChild &&
              !(editableEl.lastElementChild?.textContent || "").trim());
          if (isLeading || isTrailing) {
            brk.remove();
          }
        });
      });
      clone.querySelectorAll<HTMLElement>('[data-watermark="text"] span').forEach((wmSpan) => {
        const inlineColor = wmSpan.style.color.trim().toLowerCase();
        if (
          !inlineColor ||
          (!isDarkPaper &&
            (inlineColor === "#e2e8f0" ||
              inlineColor === "rgb(226, 232, 240)" ||
              inlineColor === "#ffffff" ||
              inlineColor === "rgb(255, 255, 255)"))
        ) {
          wmSpan.style.color = isDarkPaper ? "#e2e8f0" : "#64748b";
        }
      });

      // Remove header/footer editing guides, outlines, and backgrounds from the print clone
      clone.querySelectorAll<HTMLElement>("[data-hf-container]").forEach((el) => {
        el.classList.remove(
          "border-b", "border-t", "border-dashed", "border-sky-500", "border-sky-400",
          "bg-sky-50/20", "dark:bg-sky-950/20", "ring-1", "ring-sky-300/30",
          "shadow-xs", "cursor-pointer", "select-text", "select-none"
        );
        el.style.border = "none";
        el.style.backgroundColor = "transparent";
        el.style.boxShadow = "none";
        el.style.outline = "none";
      });

      // Canvas drawings and inputs are not copied by cloneNode. Snapshot them 1-to-1 BEFORE removing chrome.
      replaceCanvasesWithImages(page, clone);
      convertInputsToStaticSpans(page, clone);

      // Sanitize SmartArt figures for print/PDF export:
      // 1. Prevent editor SmartArtHydration from scanning and wiping cloned mounts.
      // 2. Remove floating action toolbar, text pane, and resize handles.
      // 3. Convert interactive inputs/textareas into styled typography spans carrying live user-edited values.
      const origSmartArts = Array.from(
        page.querySelectorAll<HTMLElement>(".editor-smartart-figure")
      );
      const cloneSmartArts = Array.from(
        clone.querySelectorAll<HTMLElement>(".editor-smartart-figure")
      );

      origSmartArts.forEach((origFig, figIdx) => {
        const cloneFig = cloneSmartArts[figIdx];
        if (!cloneFig) return;

        // Decouple from editor hydration so MutationObserver never wipes print clones
        cloneFig.classList.remove("editor-smartart-figure");
        cloneFig.classList.add("print-smartart-figure");
        const cloneMount = cloneFig.querySelector(".editor-smartart-mount");
        if (cloneMount) {
          cloneMount.classList.remove("editor-smartart-mount");
          cloneMount.classList.add("print-smartart-mount");
        }

        // Remove editor chrome overlays from the clone:
        // Contextual floating toolbar
        const chromeToolbars = cloneFig.querySelectorAll(
          ".absolute.-top-11, [class*=\"-top-11\"], [role=\"toolbar\"], .fixed.z-50"
        );
        chromeToolbars.forEach((el) => el.remove());

        // SmartArt side Text Pane
        const textPanes = cloneFig.querySelectorAll(".w-56, [class*=\"w-56\"]");
        textPanes.forEach((el) => el.remove());

        // Resize handles
        const resizeHandles = cloneFig.querySelectorAll(
          "[class*=\"cursor-\"][class*=\"-resize\"], .border-\\[\\#0078d4\\], [class*=\"cursor-nwse\"], [class*=\"cursor-nesw\"]"
        );
        resizeHandles.forEach((el) => el.remove());

        // Action buttons
        const buttons = cloneFig.querySelectorAll("button");
        buttons.forEach((el) => el.remove());

        // Clean selection outline and focus ring on the container
        const container = (cloneFig.querySelector(".group.select-none") ||
          cloneFig.firstElementChild?.firstElementChild) as HTMLElement | null;
        if (container) {
          container.classList.remove(
            "ring-2",
            "ring-[#0078d4]",
            "shadow-xl",
            "hover:ring-1",
            "hover:ring-slate-300"
          );
          container.style.outline = "none";
          container.style.boxShadow = "none";
        }

        // Parse fallback config nodes if available
        let configNodes: { text?: string; subtitle?: string }[] = [];
        const rawConfig = origFig.getAttribute("data-smartart-config");
        if (rawConfig) {
          try {
            const parsed = JSON.parse(decodeURIComponent(rawConfig));
            if (Array.isArray(parsed.nodes)) {
              configNodes = parsed.nodes;
            }
          } catch {
            // ignore
          }
        }

        // Pair diagram graphic inputs 1-to-1 in document order between original and clone
        const origDiagram =
          origFig.querySelector(".flex-1.min-w-0.h-full") || origFig;
        const cloneDiagram =
          cloneFig.querySelector(".flex-1.min-w-0.h-full") || cloneFig;

        const origInputs = Array.from(
          origDiagram.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
            "input, textarea"
          )
        );
        const cloneInputs = Array.from(
          cloneDiagram.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
            "input, textarea"
          )
        );

        cloneInputs.forEach((cloneInput, inputIdx) => {
          const origInput = origInputs[inputIdx];

          // Capture the current live edited text value
          let textValue = origInput ? origInput.value : "";
          if (!textValue && origInput) {
            textValue = origInput.getAttribute("value") || "";
          }
          if (!textValue && cloneInput) {
            textValue = cloneInput.value || cloneInput.getAttribute("value") || "";
          }
          if (!textValue && configNodes.length > 0) {
            const isSub =
              cloneInput.className.includes("text-[11px]") ||
              cloneInput.className.includes("mt-0.5");
            const nodeIdx = Math.floor(inputIdx / 2);
            if (configNodes[nodeIdx]) {
              textValue =
                (isSub
                  ? configNodes[nodeIdx].subtitle
                  : configNodes[nodeIdx].text) || "";
            }
          }

          // Create printable typography span preserving colors and styles
          const span = document.createElement("span");
          span.className = cloneInput.className;
          span.textContent = textValue;

          if (origInput) {
            try {
              const comp = window.getComputedStyle(origInput);
              span.style.fontSize = comp.fontSize;
              span.style.fontWeight = comp.fontWeight;
              span.style.fontFamily = comp.fontFamily;
              span.style.color = comp.color;
              span.style.textAlign = comp.textAlign;
              span.style.letterSpacing = comp.letterSpacing;
              span.style.lineHeight = comp.lineHeight;
            } catch {
              // fallback
            }
          }

          span.style.display = "block";
          span.style.width = "100%";
          span.style.wordBreak = "break-word";
          span.style.whiteSpace = "pre-wrap";
          span.style.border = "none";
          span.style.outline = "none";
          span.style.background = "transparent";
          span.style.boxSizing = "border-box";
          span.style.pointerEvents = "none";

          cloneInput.parentNode?.replaceChild(span, cloneInput);
        });

        // Replace any remaining unhandled inputs in the figure
        const remainingCloneInputs = Array.from(
          cloneFig.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
            "input, textarea"
          )
        );
        remainingCloneInputs.forEach((inp) => {
          const span = document.createElement("span");
          span.className = inp.className;
          span.textContent = inp.value || inp.getAttribute("value") || "";
          span.style.display = "block";
          span.style.width = "100%";
          span.style.wordBreak = "break-word";
          span.style.whiteSpace = "pre-wrap";
          inp.parentNode?.replaceChild(span, inp);
        });
      });

      // Decouple all hydrated figure mounts so MutationObserver hydrators don't wipe or re-hydrate cloned print DOM
      const figureClasses = [
        ["editor-chart-figure", "print-chart-figure", "editor-chart-mount", "print-chart-mount", "data-chart-figure"],
        ["editor-picture-figure", "print-picture-figure", "editor-picture-mount", "print-picture-mount", "data-picture-figure"],
        ["editor-icon-figure", "print-icon-figure", "editor-icon-mount", "print-icon-mount", "data-icon-figure"],
        ["editor-shape-figure", "print-shape-figure", "editor-shape-mount", "print-shape-mount", "data-shape-figure"],
        ["editor-smartart-figure", "print-smartart-figure", "editor-smartart-mount", "print-smartart-mount", "data-smartart-figure"],
      ] as const;

      figureClasses.forEach(([figCls, printFigCls, mountCls, printMountCls, dataAttr]) => {
        clone.querySelectorAll<HTMLElement>(`.${figCls}, [${dataAttr}="true"]`).forEach((fig) => {
          fig.classList.remove(figCls);
          fig.classList.add(printFigCls);
          fig.removeAttribute(dataAttr);
          fig.setAttribute("data-print-figure", "true");
          fig.removeAttribute("data-picture-selected");
          fig.removeAttribute("data-shape-selected");
          fig.removeAttribute("data-icon-selected");
          fig.removeAttribute("data-chart-selected");
          fig.removeAttribute("data-smartart-selected");
          fig.removeAttribute("data-figure-selected");
          const mount = fig.querySelector<HTMLElement>(`.${mountCls}`);
          if (mount) {
            mount.classList.remove(mountCls);
            mount.classList.add(printMountCls);
          }
        });
      });

      // Strip interactive selection handles, floating UI controls, and selection outlines on print clones
      stripEditorChromeFromClone(clone);
      clone.querySelectorAll("[data-editor-ui], [contenteditable]").forEach((el) => {
        if (el.hasAttribute("data-editor-ui")) el.remove();
        else el.removeAttribute("contenteditable");
      });

      printRoot.appendChild(clone);
    });

    const printContrastCss = `
      @media print {
        #print-root .print-page {
          position: relative !important;
        }
        #print-root [data-watermark="text"],
        #print-root [data-watermark="image"] {
          position: absolute !important;
          inset: 0 !important;
          z-index: 0 !important;
          pointer-events: none !important;
        }
        #print-root [data-page-border="true"] {
          z-index: 15 !important;
          pointer-events: none !important;
        }
        #print-root .print-page[data-paper-theme="light"],
        #print-root .print-page[data-paper-theme="light"] [data-editor-page] {
          color: #000000 !important;
          --border: #CBD5E1;
          --border-color: #CBD5E1;
          --foreground: #000000;
          --muted: #F0F4F8;
          --muted-foreground: #64748B;
        }
        #print-root .print-page[data-paper-theme="dark"],
        #print-root .print-page[data-paper-theme="dark"] [data-editor-page] {
          color: #ffffff !important;
        }
        #print-root [data-editor-page] {
          position: relative !important;
          z-index: 12 !important;
        }
        #print-root [data-editor-page] :is(p, div, span, li, h1, h2, h3, h4, h5, h6, blockquote, td, th, strong, em, u, s, sub, sup):not([style*="color"]):not(.editor-heading-number):not(.print-smartart-figure *):not(.print-chart-figure *):not(.print-shape-figure *):not(.print-icon-figure *):not(.print-picture-figure *) {
          color: inherit !important;
        }
        #print-root .print-smartart-mount,
        #print-root .print-smartart-mount * {
          overflow: visible !important;
        }
        #print-root .print-chart-figure,
        #print-root .print-smartart-figure,
        #print-root .print-shape-figure,
        #print-root .print-icon-figure,
        #print-root .print-picture-figure {
          break-inside: avoid;
          page-break-inside: avoid;
        }
        #print-root .print-page[data-paper-theme="light"] [data-hf-container] {
          color: #334155 !important;
          z-index: 10 !important;
        }
        #print-root .print-page[data-paper-theme="dark"] [data-hf-container] {
          color: #e2e8f0 !important;
          z-index: 10 !important;
        }
        #print-root [data-hf-container] :not([style*="color"]) {
          color: inherit !important;
        }
        #print-root .editor-heading-number {
          color: inherit !important;
        }
      }
    `;

    const pageStyle = document.createElement("style");
    pageStyle.dataset.printPageRules = "true";
    pageStyle.textContent = `${defaultPageRule ? `${defaultPageRule}\n` : ""}${pageRules.join("\n")}\n${printContrastCss}`;
    printRoot.appendChild(pageStyle);
    document.body.appendChild(printRoot);
    document.body.classList.add("printing-active");

    let cleaned = false;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    const printMediaQuery = window.matchMedia?.("print");
    const handlePrintMediaChange = (e: MediaQueryListEvent) => {
      if (!e.matches) cleanup();
    };
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      printRoot.remove();
      document.body.classList.remove("printing-active");
      window.removeEventListener("afterprint", cleanup);
      printMediaQuery?.removeEventListener?.("change", handlePrintMediaChange);
    };
    window.addEventListener("afterprint", cleanup);
    printMediaQuery?.addEventListener?.("change", handlePrintMediaChange);

    try {
      if (document.fonts?.ready) {
        await Promise.race([
          document.fonts.ready,
          new Promise<void>((resolve) => setTimeout(resolve, 1500)),
        ]).catch(() => undefined);
      }
      await Promise.all(
        Array.from(printRoot.querySelectorAll("img")).map(async (image) => {
          if (!image.complete) {
            await Promise.race([
              new Promise<void>((resolve) => {
                image.addEventListener("load", () => resolve(), { once: true });
                image.addEventListener("error", () => resolve(), { once: true });
              }),
              new Promise<void>((resolve) => setTimeout(resolve, 2000)),
            ]);
          }
          try {
            await image.decode();
          } catch {
            /* retain broken image placeholder */
          }
        })
      );
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      );
      window.print();
    } finally {
      // Generous safety fallback only if neither afterprint nor print media change fires
      fallbackTimer = setTimeout(cleanup, 60000);
    }
  },
};
