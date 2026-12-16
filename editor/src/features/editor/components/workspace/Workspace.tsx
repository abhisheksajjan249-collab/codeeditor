/*
### `Workspace.tsx` — Description

**Purpose:**
`Workspace.tsx` is the **main document editing workspace**. It displays document pages,
manages page editing, synchronizes content with the document model, handles zoom,
and provides true Word-style content-overflow pagination across pages.

**Pagination Rules:**
1. Enter does NOT mean "create a new page". Normal Enter only creates a normal new paragraph.
2. Content stays on the current page as long as there is available writing space.
3. Next page is created/used ONLY when actual document content genuinely exceeds the usable writing area.
4. If next page already exists, overflowing content is moved to that page.
5. If current page is the last page and content genuinely overflows, exactly ONE new page is created via addPage().
6. Ctrl + Enter remains dedicated to immediate manual Page Breaks.
7. Backspace at the beginning of a page navigates cleanly back to the previous page.
8. Dynamic page numbers in footers are based on actual page order (Page 1, Page 2, Page 3...).
*/

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import { useEditor, getCaretCharacterOffsetWithin, type ViewMode } from "../../context/EditorContext";
import {
  cleanupEmptyDeletedHeadingAfterInput,
  cleanupOrphanedNumberSpans,
  findClosestHeadingBlock,
  handleHeadingEnterCleanup,
  handleHeadingKeyboardDeletion,
  isHeadingNumberNode,
  updateHeadingNumbers,
} from "../../modules/styles/utils/headingNumbering";
import { useDocumentModel, type PageModel, type SectionModel, type PageBorderConfig } from "../../store/documentModel";
import { useHeaderFooter } from "../../modules/document/context/HeaderFooterContext";
import {
  TableControlsOverlay,
  TableFloatingFormatToolbar,
  TableContextMenu,
  type TableContextMenuState,
} from "../../modules/tables/components";
import { PictureHydration } from "@/features/editor/modules/figures/modules/pictures";
import { IconHydration } from "@/features/editor/modules/figures/modules/icons";
import { ShapeHydration } from "@/features/editor/modules/figures/modules/shapes";
import { ChartHydration, useChartContext } from "@/features/editor/modules/figures/modules/chart";
import { SmartArtHydration } from "@/features/editor/modules/figures/modules/smartart";
import { useFigureKeyboardDeletion } from "@/features/editor/modules/figures/hooks";
import {
  FIGURE_MOVE_PAGE_EVENT,
  placeFigureInTargetPage,
  type CrossPageFigureMoveRequest,
} from "@/features/editor/modules/figures/utils/figurePositioning";
import { FIGURE_SELECTOR } from "@/features/editor/modules/figures/utils/figureSelection";
import { isAbsoluteLayerWrapMode, normalizeImageWrapMode } from "@/features/editor/modules/figures/utils/imageWrap";
import { useTrackChanges } from "../../modules/trackChanges";
import DocumentRuler from "./DocumentRuler";
import { useSettings } from "../../modules/settings/hooks";
import { resolveSectionLayout, EDITOR_TYPOGRAPHY } from "../../utils/documentLayoutConfig";

export default function Workspace() {
  const {
    model,
    activePage,
    setActivePage,
    setPageHtml,
    addPage,
    removePage,
    updatePage,
    updateSection,
  } = useDocumentModel();

  const {
    isHeaderFooterActive,
  } = useHeaderFooter();

  const {
    zoom,
    isEditable,
    editorRef,
    aiPanelOpen,
    setAiPanelOpen,
    viewMode,
  } = useEditor();

  const { settings } = useSettings();

  useFigureKeyboardDeletion({
    enabled: isEditable && viewMode !== "read" && !isHeaderFooterActive,
  });

  const pendingCrossPageFigureMoveRef = useRef<{
    request: CrossPageFigureMoveRequest;
    targetPageId: string;
  } | null>(null);
  const livePageHtmlRef = useRef<Record<string, string>>(model.pageHtml || {});
  livePageHtmlRef.current = { ...(model.pageHtml || {}), ...livePageHtmlRef.current };
  // Reconcile keys so deleted pages never linger and external model resets stay fresh
  useEffect(() => {
    livePageHtmlRef.current = { ...(model.pageHtml || {}) };
  }, [model.id, model.pageHtml]);

  const syncAndSetPageHtml = useCallback(
    (targetPageId: string, nextHtml: string) => {
      livePageHtmlRef.current[targetPageId] = nextHtml;
      setPageHtml(targetPageId, nextHtml);
    },
    [setPageHtml]
  );

  const [pendingCrossPageMoveId, setPendingCrossPageMoveId] = useState<string | null>(null);

  useEffect(() => {
    const handleMoveFigureToPage = (ev: Event) => {
      const detail = (ev as CustomEvent<CrossPageFigureMoveRequest>).detail;
      if (!detail || !detail.figureEl || !detail.sourcePageEl || !detail.target) return;

      if (detail.target.kind === "existing") {
        placeFigureInTargetPage({
          figureEl: detail.figureEl,
          sourcePageEl: detail.sourcePageEl,
          targetPageEl: detail.target.pageEl,
          dropScreenRect: detail.target.dropScreenRect,
          width: detail.width,
          height: detail.height,
          wrapMode: detail.wrapMode,
          alignment: detail.alignment,
          usesTransform: detail.usesTransform,
        });
        setActivePage(detail.target.pageId);
        detail.target.sectionEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
        return;
      }

      if (detail.target.kind === "new-page") {
        const newPageId = addPage(detail.target.lastPageId, "<p><br></p>", { manualBreak: false });
        pendingCrossPageFigureMoveRef.current = {
          request: detail,
          targetPageId: newPageId,
        };
        setPendingCrossPageMoveId(newPageId);
      }
    };

    window.addEventListener(FIGURE_MOVE_PAGE_EVENT, handleMoveFigureToPage);
    return () => {
      window.removeEventListener(FIGURE_MOVE_PAGE_EVENT, handleMoveFigureToPage);
    };
  }, [addPage, setActivePage]);

  useEffect(() => {
    if (!pendingCrossPageMoveId) return;
    const pending = pendingCrossPageFigureMoveRef.current;
    if (!pending || pending.targetPageId !== pendingCrossPageMoveId) return;

    const targetSection = document.querySelector<HTMLElement>(
      `section[data-page-id="${pendingCrossPageMoveId}"]`
    );
    const targetPageEl = targetSection?.querySelector<HTMLElement>(
      '[data-editor-page][contenteditable="true"], [contenteditable="true"][data-page-id]:not([data-hf-type])'
    );
    if (!targetSection || !targetPageEl) return;

    pendingCrossPageFigureMoveRef.current = null;
    setPendingCrossPageMoveId(null);

    placeFigureInTargetPage({
      figureEl: pending.request.figureEl,
      sourcePageEl: pending.request.sourcePageEl,
      targetPageEl,
      dropScreenRect: pending.request.target.dropScreenRect,
      isNewPage: true,
      width: pending.request.width,
      height: pending.request.height,
      wrapMode: pending.request.wrapMode,
      alignment: pending.request.alignment,
      usesTransform: pending.request.usesTransform,
    });
    setActivePage(pendingCrossPageMoveId);
    targetSection.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [pendingCrossPageMoveId, model.pages, setActivePage]);

  const [activeTable, setActiveTable] = useState<HTMLTableElement | null>(null);
  const [tableContextMenu, setTableContextMenu] = useState<TableContextMenuState>({
    open: false,
    x: 0,
    y: 0,
    table: null,
    cell: null,
    savedRange: null,
  });

  // Unified global table selection tracking across all document pages
  useEffect(() => {
    const handleGlobalTableSelection = (e?: Event) => {
      // Do not clear activeTable if interacting with move/resize handle or table toolbar
      if (e && e.target instanceof Element) {
        if (e.target.closest("[data-editor-ui]") || e.target.closest("[data-table-control]")) {
          return;
        }

        const clickedTable = e.target.closest("table") as HTMLTableElement | null;
        if (clickedTable) {
          const pageContainer = clickedTable.closest('[contenteditable="true"]');
          if (pageContainer) {
            setActiveTable(clickedTable);
            const pageSection = clickedTable.closest("section[data-page-id]");
            const pageId = pageSection?.getAttribute("data-page-id");
            if (pageId && activePage !== pageId) {
              setActivePage(pageId);
            }
            return;
          }
        }
      }

      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        const anchor = sel.anchorNode;
        const el = anchor?.nodeType === Node.ELEMENT_NODE ? (anchor as HTMLElement) : anchor?.parentElement;
        const table = el?.closest("table") as HTMLTableElement | null;
        if (table && table.closest('[contenteditable="true"]')) {
          setActiveTable(table);
          const pageSection = table.closest("section[data-page-id]");
          const pageId = pageSection?.getAttribute("data-page-id");
          if (pageId && activePage !== pageId) {
            setActivePage(pageId);
          }
          return;
        }
      }

      if (document.activeElement) {
        const table = document.activeElement.closest("table") as HTMLTableElement | null;
        if (table && table.closest('[contenteditable="true"]')) {
          setActiveTable(table);
          const pageSection = table.closest("section[data-page-id]");
          const pageId = pageSection?.getAttribute("data-page-id");
          if (pageId && activePage !== pageId) {
            setActivePage(pageId);
          }
          return;
        }
      }

      setActiveTable(null);
    };

    document.addEventListener("selectionchange", handleGlobalTableSelection);
    document.addEventListener("pointerdown", handleGlobalTableSelection);

    return () => {
      document.removeEventListener("selectionchange", handleGlobalTableSelection);
      document.removeEventListener("pointerdown", handleGlobalTableSelection);
    };
  }, [activePage, setActivePage]);

  // Close table context menu when navigating pages
  useEffect(() => {
    setTableContextMenu((prev: TableContextMenuState) => (prev.open ? { ...prev, open: false } : prev));
  }, [activePage]);

  // Native contextmenu detection specifically for table cells (td, th)
  useEffect(() => {
    const handleContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;

      // Determine clicked element using closest("td, th")
      const cell = target.closest("td, th") as HTMLTableCellElement | null;
      const table = cell?.closest("table") as HTMLTableElement | null;

      if (cell && table) {
        const pageSection = table.closest("section[data-page-id]");
        if (pageSection) {
          // 1. Prevent browser's default context menu
          e.preventDefault();

          // 2. Update active table and active page
          setActiveTable(table);
          const pageId = pageSection.getAttribute("data-page-id");
          if (pageId && activePage !== pageId) {
            setActivePage(pageId);
          }

          // 3. Preserve the text selection range so actions like bullets/numbering can
          //    work on it. Keep it in three cases:
          //      a) the selection is inside the clicked cell (single-cell edit),
          //      b) its common ancestor is this table/row (multi-cell drag selection),
          //      c) it merely intersects the table — e.g. "select the whole table",
          //         where the range boundaries sit OUTSIDE the table so the common
          //         ancestor is the table's parent section, not the table itself.
          let savedRange: Range | null = null;
          const sel = window.getSelection();
          if (sel && sel.rangeCount > 0) {
            const r = sel.getRangeAt(0);
            let intersectsTable = false;
            try {
              intersectsTable = r.intersectsNode(table);
            } catch {
              intersectsTable = false;
            }
            if (
              cell.contains(r.commonAncestorContainer) ||
              table.contains(r.commonAncestorContainer) ||
              intersectsTable
            ) {
              savedRange = r.cloneRange();
            }
          }

          // 4. Open table context menu at pointer position
          setTableContextMenu({
            open: true,
            x: e.clientX,
            y: e.clientY,
            table,
            cell,
            savedRange,
          });
          return;
        }
      }

      // If clicked outside a table cell, close any open table context menu and leave default behavior
      setTableContextMenu((prev: TableContextMenuState) => (prev.open ? { ...prev, open: false } : prev));
    };

    document.addEventListener("contextmenu", handleContextMenu);
    return () => {
      document.removeEventListener("contextmenu", handleContextMenu);
    };
  }, [activePage, setActivePage]);

  // Open hyperlinks clicked inside the document pages. This lives on the always-mounted
  // Workspace so links open everywhere in the editor, not only while the Links panel is
  // open (its own handler is in LinksPage). Runs on capture and stops immediate
  // propagation after handling so the two handlers never open the link twice.
  useEffect(() => {
    const handleEditorLinkClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;

      const link = target.closest("a") as HTMLAnchorElement | null;
      if (!link) return;

      // Only act on links inside the editable document pages (not sidebar/dialog links).
      const inEditor =
        link.closest('[contenteditable="true"]') ||
        link.closest("section[data-page-id]");
      if (!inEditor) return;

      const href = link.getAttribute("href");
      if (!href) return;

      if (/^https?:\/\//i.test(href)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        window.open(href, "_blank", "noopener,noreferrer");
      } else if (href.startsWith("mailto:")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        window.location.href = href;
      }
    };

    document.addEventListener("click", handleEditorLinkClick, true);
    return () => document.removeEventListener("click", handleEditorLinkClick, true);
  }, []);

  const activePageObj =
    model.pages.find((p) => p.id === activePage) ?? model.pages[0];
  const activeSection =
    model.sections.find((s) => s.id === activePageObj?.sectionId) ??
    model.sections[0];

  const activeLayout = resolveSectionLayout(activeSection, 1);
  const activePageWidth = activeLayout.pageWidthPx;
  const activeMarginLeft = activeLayout.marginsPx.left;
  const activeMarginRight = activeLayout.marginsPx.right;

  return (
    <main
      className="
        relative
        flex
        h-full
        w-full
        min-w-0
        min-h-0
        flex-1
        flex-col
        overflow-x-auto
        overflow-y-auto
        bg-[#F0F8FF]
        dark:bg-[#0B1528]
      "
    >
      {/* WORD HORIZONTAL RULER */}
      {settings?.showRuler !== false && viewMode !== "read" && (
        <DocumentRuler
          pageWidth={activePageWidth || 816}
          zoom={zoom || 100}
          marginLeft={activeMarginLeft ?? 96}
          marginRight={activeMarginRight ?? 96}
          onMarginChange={(newLeft, newRight) => {
            if (activeSection?.id) {
              updateSection(activeSection.id, {
                marginConfig: {
                  top: activeSection.marginConfig?.top ?? 96,
                  bottom: activeSection.marginConfig?.bottom ?? 96,
                  left: newLeft,
                  right: newRight,
                },
              });
            }
          }}
        />
      )}

      {/* DOCUMENT AREA */}
      <div
        className="
          flex
          min-w-full
          w-fit
          mx-auto
          flex-col
          items-center
          gap-8
          px-8
          py-8
          pb-16
        "
      >
        {(() => {
          const pageNumbersMap: Record<string, number> = {};
          let currentNum = 1;
          let currentSecId = "";

          model.pages.forEach((p, idx) => {
            const pSec =
              model.sections.find((s) => s.id === p.sectionId) ??
              model.sections[0];
            if (pSec && pSec.id !== currentSecId) {
              currentSecId = pSec.id;
              if (pSec.pageNumberStartAt !== undefined && pSec.pageNumberStartAt > 0) {
                currentNum = pSec.pageNumberStartAt;
              } else if (idx === 0) {
                currentNum = 1;
              }
            }
            pageNumbersMap[p.id] = currentNum;
            currentNum++;
          });

          return model.pages.map((page, index) => {
            const section =
              model.sections.find((s) => s.id === page.sectionId) ??
              model.sections[0];
            const isEffectiveActive = activePage
              ? activePage === page.id
              : index === 0;

            const sectionPages = model.pages.filter(
              (p) => p.sectionId === section?.id
            );
            const isFirstPageOfSection = sectionPages[0]?.id === page.id;

            const sectionBorders = section?.pageBordersConfig ?? section?.pageBorders;
            let effectivePageBorders: PageBorderConfig | undefined = undefined;
            if (page.pageBorders !== undefined) {
              effectivePageBorders = page.pageBorders;
            } else if (sectionBorders) {
              const applyTo = sectionBorders.applyTo;
              if (applyTo === "firstPage") {
                if (isFirstPageOfSection) {
                  effectivePageBorders = sectionBorders;
                }
              } else if (applyTo === "exceptFirstPage") {
                if (!isFirstPageOfSection) {
                  effectivePageBorders = sectionBorders;
                }
              } else {
                effectivePageBorders = sectionBorders;
              }
            }

            return (
              <DocumentPage
                key={page.id}
                pageId={page.id}
                pageIndex={index}
                pageNumber={pageNumbersMap[page.id] ?? (index + 1)}
                totalPages={model.pages.length}
                section={section}
                pageBorders={effectivePageBorders}
                headerText={section?.header || ""}
                footerText={section?.footer ?? ""}
                pageNumberPosition={section?.pageNumberPosition}
                pageNumberAlignment={section?.pageNumberAlignment}
                pageNumberFormat={section?.pageNumberFormat}
                pageNumberStyle={section?.pageNumberStyle}
                html={model.pageHtml?.[page.id] ?? ""}
                active={isEffectiveActive}
                editable={isEditable && viewMode !== "read"}
                editorRef={editorRef}
                allPages={model.pages}
                pageHtmlMap={model.pageHtml}
                livePageHtmlRef={livePageHtmlRef}
                activeTable={activeTable}
                onSetActiveTable={setActiveTable}
                onActivate={() => {
                  if (activePage !== page.id) {
                    setActivePage(page.id);
                  }
                }}
                onChange={(html) => syncAndSetPageHtml(page.id, html)}
                onAddPage={addPage}
                onUpdatePage={updatePage}
                onRemovePage={removePage}
                onSetPageHtml={syncAndSetPageHtml}
                onSetActivePage={setActivePage}
                zoom={zoom}
                viewMode={viewMode}
              />
            );
          });
        })()}
      </div>

      {/* DOCUMENT CHART, SMARTART, ICON & SHAPE HYDRATION */}
      <style>{`
        .editor-figure:focus {
          outline: none;
        }
        .editor-figure[data-figure-selected="true"]:not(.editor-chart-figure):not(.editor-smartart-figure):not(.editor-picture-figure):not(.editor-icon-figure):not(.editor-shape-figure) {
          outline: 2px solid var(--color-primary, #3b82f6);
          outline-offset: 2px;
          border-radius: 4px;
        }
      `}</style>
      <ChartHydration />
      <SmartArtHydration />
      <IconHydration />
      <ShapeHydration />
      <PictureHydration />

      {/* WORD-STYLE CONTEXTUAL TABLE TEXT FORMATTING TOOLBAR
          Appears automatically near selection when text inside a table cell is selected
      */}
      {isEditable && viewMode !== "read" && <TableFloatingFormatToolbar />}

      {/* MICROSOFT WORD-STYLE TABLE CELL CONTEXT MENU
          Appears exclusively when right-clicking inside a table cell (td, th)
      */}
      {isEditable && viewMode !== "read" && (
        <TableContextMenu
          state={tableContextMenu}
          onClose={() => setTableContextMenu((prev: TableContextMenuState) => ({ ...prev, open: false }))}
          onUpdateTable={() => {
            if (tableContextMenu.table) {
              const editable = tableContextMenu.table.closest('[contenteditable="true"]') as HTMLElement | null;
              if (editable) {
                editable.dispatchEvent(new Event("input", { bubbles: true }));
                const pageSection = editable.closest("section[data-page-id]");
                const pageId = pageSection?.getAttribute("data-page-id");
                if (pageId) {
                  setPageHtml(pageId, editable.innerHTML);
                }
              }
            }
          }}
        />
      )}

      {/* AI FLOATING BUTTON
          Only show when AI panel is closed and not in read mode
      */}
      {!aiPanelOpen && viewMode !== "read" && (
        <button
          type="button"
          onClick={() => setAiPanelOpen(true)}
          title="Open AI Assistant"
          aria-label="Open AI Assistant"
          className="
            fixed
            right-6
            bottom-6
            z-50
            flex
            h-11
            w-11
            items-center
            justify-center
            rounded-full
            bg-[#D3E3FD]
            text-[#324480]
            shadow-md
            transition-all
            hover:bg-[#C2D8FC]
            hover:scale-105
            hover:shadow-lg
            dark:bg-[#1E3A8A]
            dark:text-[#93C5FD]
            cursor-pointer
          "
        >
          <Sparkles className="h-5 w-5" />
        </button>
      )}
    </main>
  );
}

function isPinnedAbsoluteFigure(fig: HTMLElement): boolean {
  if (fig.hasAttribute("data-dragging-figure")) return true;
  const wrapAttr = fig.getAttribute("data-wrap-mode") || fig.getAttribute("data-chart-wrap");
  if (wrapAttr) {
    const mode = normalizeImageWrapMode(wrapAttr);
    if (isAbsoluteLayerWrapMode(mode)) return true;
  }
  if (fig.classList.contains("editor-chart-figure")) {
    try {
      const raw = fig.getAttribute("data-chart-config");
      if (raw) {
        const cfg = JSON.parse(decodeURIComponent(raw));
        return cfg?.wrapMode !== "inline" && cfg?.positionMode === "fixPosition";
      }
    } catch {
      // ignore
    }
  }
  return false;
}

function elementHasOverflowingFlowFigure(root: HTMLElement, maxBottom: number): boolean {
  const figs = root.matches(FIGURE_SELECTOR)
    ? [root]
    : Array.from(root.querySelectorAll<HTMLElement>(FIGURE_SELECTOR));
  return figs.some((fig) => {
    if (isPinnedAbsoluteFigure(fig)) return false;
    return fig.getBoundingClientRect().bottom > maxBottom + 2;
  });
}

function normalizeOverflowingFiguresInTemp(tempDiv: HTMLElement): void {
  tempDiv.querySelectorAll<HTMLElement>(FIGURE_SELECTOR).forEach((fig) => {
    if (isPinnedAbsoluteFigure(fig)) return;
    const topPx = parseFloat(fig.style.top || "0");
    if (Number.isFinite(topPx) && topPx > 48) {
      fig.style.top = "0px";
      const attr = fig.classList.contains("editor-picture-figure") || fig.hasAttribute("data-picture-figure")
        ? "data-picture-config"
        : fig.classList.contains("editor-icon-figure")
          ? "data-icon-config"
          : fig.classList.contains("editor-shape-figure")
            ? "data-shape-config"
            : fig.classList.contains("editor-smartart-figure")
              ? "data-smartart-config"
              : fig.classList.contains("editor-chart-figure")
                ? "data-chart-config"
                : null;
      if (attr) {
        try {
          const raw = fig.getAttribute(attr);
          if (raw) {
            const cfg = JSON.parse(decodeURIComponent(raw));
            if ((attr === "data-chart-config" || attr === "data-smartart-config") && cfg.position) {
              cfg.position = { ...cfg.position, y: 0 };
            } else {
              cfg.y = 0;
            }
            fig.setAttribute(attr, encodeURIComponent(JSON.stringify(cfg)));
          }
        } catch {
          // ignore
        }
      }
    }
    const transform = fig.style.transform || "";
    const trMatch = transform.match(/translate\(\s*([^,]+)\s*,\s*([^)]+)\s*\)/i);
    if (trMatch) {
      const ty = parseFloat(trMatch[2]);
      if (Number.isFinite(ty) && ty > 48) {
        fig.style.transform = `translate(${trMatch[1].trim()}, 0px)`;
        const attr = fig.classList.contains("editor-icon-figure")
          ? "data-icon-config"
          : fig.classList.contains("editor-shape-figure")
            ? "data-shape-config"
            : null;
        if (attr) {
          try {
            const raw = fig.getAttribute(attr);
            if (raw) {
              const cfg = JSON.parse(decodeURIComponent(raw));
              cfg.y = 0;
              fig.setAttribute(attr, encodeURIComponent(JSON.stringify(cfg)));
            }
          } catch {
            // ignore
          }
        }
      }
    }
  });
}

// --------------------------------------------------------------------------
// Helper: Focus Page & Place Cursor
// --------------------------------------------------------------------------
function focusPage(pageId: string, position: "start" | "end" = "start", retryCount = 0) {
  const section = document.querySelector(`section[data-page-id="${pageId}"]`);
  const editable =
    section?.querySelector<HTMLDivElement>('[contenteditable="true"]') ||
    document.querySelector<HTMLDivElement>(`[contenteditable="true"][data-page-id="${pageId}"]`);

  if (!editable) {
    if (retryCount < 7) {
      setTimeout(() => focusPage(pageId, position, retryCount + 1), 50);
    }
    return;
  }

  editable.focus();

  try {
    const sel = window.getSelection();
    if (!sel) return;

    const range = document.createRange();

    if (position === "start") {
      let target: Node = editable.firstElementChild || editable.firstChild || editable;
      while (target.firstChild && target.nodeType !== Node.TEXT_NODE) {
        target = target.firstChild;
      }
      if (target.nodeType === Node.TEXT_NODE) {
        range.setStart(target, 0);
        range.collapse(true);
      } else {
        range.selectNodeContents(target);
        range.collapse(true);
      }
    } else {
      let target: Node = editable.lastElementChild || editable.lastChild || editable;
      while (target.lastChild && target.nodeType !== Node.TEXT_NODE) {
        target = target.lastChild;
      }
      if (target.nodeType === Node.TEXT_NODE) {
        range.setStart(target, target.textContent?.length ?? 0);
        range.collapse(true);
      } else {
        range.selectNodeContents(target);
        range.collapse(false);
      }
    }

    sel.removeAllRanges();
    sel.addRange(range);
  } catch {
    // ignore
  }

  (section || editable).scrollIntoView({ behavior: "smooth", block: "center" });
}

// --------------------------------------------------------------------------
// Helper: Check if cursor is at the very end of the editable container
// --------------------------------------------------------------------------
function isCursorAtEnd(container: HTMLElement): boolean {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return false;
  const range = sel.getRangeAt(0);
  if (!range.collapsed) return false;

  const node = range.endContainer;
  const offset = range.endOffset;
  const len = node.nodeType === Node.TEXT_NODE
    ? (node.textContent?.length || 0)
    : node.childNodes.length;
  if (offset < len) return false;

  let curr: Node | null = node;
  while (curr && curr !== container) {
    if (curr.nextSibling) return false;
    curr = curr.parentNode;
  }
  return true;
}

// --------------------------------------------------------------------------
// Helper: Split a single overflowing paragraph at container boundary (binary search)
// --------------------------------------------------------------------------
function splitLongParagraphAtOverflow(
  p: HTMLElement,
  container: HTMLElement,
  effectiveMaxBottom?: number
): HTMLElement | null {
  try {
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
    let textNode: Text | null = null;
    let splitOffset = -1;
    const containerBottom = effectiveMaxBottom ?? container.getBoundingClientRect().bottom;
    const probeRange = document.createRange();

    while ((textNode = walker.nextNode() as Text | null)) {
      const len = textNode.textContent?.length || 0;
      if (len === 0) continue;

      probeRange.setStart(textNode, len);
      probeRange.setEnd(textNode, len);
      if (probeRange.getBoundingClientRect().bottom <= containerBottom - 2) {
        continue;
      }

      // Binary search for the exact character offset crossing containerBottom
      let lo = 0;
      let hi = len;
      let firstOverflow = len;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        probeRange.setStart(textNode, mid);
        probeRange.setEnd(textNode, mid);
        const r = probeRange.getBoundingClientRect();
        if (r.height > 0 && r.bottom > containerBottom - 2) {
          firstOverflow = mid;
          hi = mid - 1;
        } else {
          lo = mid + 1;
        }
      }

      if (firstOverflow <= len) {
        const text = textNode.textContent || "";
        const lastSpace = text.lastIndexOf(" ", firstOverflow);
        splitOffset = lastSpace > 0 ? lastSpace + 1 : firstOverflow;
        break;
      }
    }

    if (textNode && splitOffset > 0) {
      const range = document.createRange();
      range.setStart(textNode, splitOffset);
      range.setEnd(p, p.childNodes.length);
      const fragment = range.extractContents();
      const hasContent =
        (fragment.textContent || "").trim().length > 0 ||
        Boolean(fragment.querySelector("img, svg, canvas, table, br"));
      if (!hasContent) return null;
      const newP = p.cloneNode(false) as HTMLElement;
      newP.removeAttribute("id");
      newP.setAttribute("data-continued-paragraph", "true");
      newP.appendChild(fragment);
      p.parentElement?.insertBefore(newP, p.nextSibling);
      return newP;
    }
  } catch {
    // ignore
  }
  return null;
}

// --------------------------------------------------------------------------
// Helper: Split a multi-row table across page boundary cleanly without leaving gaps
// --------------------------------------------------------------------------
function splitTableAtOverflow(
  table: HTMLTableElement,
  maxBottom: number
): HTMLTableElement | null {
  try {
    const tHead = table.tHead;
    const bodyRows = Array.from(table.rows).filter((r) => r.parentElement !== tHead);
    if (bodyRows.length < 2) return null;

    // Require at least the first body row to fit cleanly on the current page
    const firstRowBottom = bodyRows[0].getBoundingClientRect().bottom;
    if (firstRowBottom <= 0 || firstRowBottom > maxBottom + 2) return null;

    const firstOverflowIdx = bodyRows.findIndex(
      (r, idx) => idx > 0 && r.getBoundingClientRect().bottom > maxBottom + 2
    );
    if (firstOverflowIdx <= 0 || firstOverflowIdx >= bodyRows.length) return null;

    const contTable = table.cloneNode(false) as HTMLTableElement;
    contTable.removeAttribute("id");
    contTable.setAttribute("data-continued-table", "true");

    const colgroup = table.querySelector(":scope > colgroup");
    if (colgroup) contTable.appendChild(colgroup.cloneNode(true));
    if (tHead) contTable.appendChild(tHead.cloneNode(true));

    const contTbody = document.createElement("tbody");
    const movingRows = bodyRows.slice(firstOverflowIdx);
    movingRows.forEach((tr) => contTbody.appendChild(tr));
    contTable.appendChild(contTbody);

    table.parentElement?.insertBefore(contTable, table.nextSibling);
    return contTable;
  } catch {
    return null;
  }
}

// --------------------------------------------------------------------------
// Helper: Focus Table Cell & Place Caret
// --------------------------------------------------------------------------
function focusTableCell(cell: HTMLElement) {
  try {
    const editableHost = cell.closest<HTMLElement>('[contenteditable="true"]');
    if (editableHost && document.activeElement !== editableHost) {
      editableHost.focus({ preventScroll: true });
    }
    const sel = window.getSelection();
    if (!sel) return;
    const range = document.createRange();
    const p = cell.querySelector("p") || cell;
    range.selectNodeContents(p);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
  } catch {
    // ignore
  }
}

// --------------------------------------------------------------------------
// Helper: Check if cursor is at the very beginning of the editable container
// --------------------------------------------------------------------------
function isCursorAtStart(container: HTMLElement): boolean {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return false;
  const range = sel.getRangeAt(0);
  if (!range.collapsed) return false;
  if (range.startOffset !== 0) return false;

  let node: Node | null = range.startContainer;
  while (node && node !== container) {
    let prev = node.previousSibling;
    while (prev) {
      if (prev.nodeType !== Node.TEXT_NODE || (prev.textContent && prev.textContent.trim() !== "")) {
        return false;
      }
      prev = prev.previousSibling;
    }
    node = node.parentNode;
  }
  return true;
}

/**
 * Strips rendered React portal contents from .editor-chart-mount and .editor-smartart-mount
 * so that live interactive DOM is never baked into static page HTML.
 */
export function cleanChartMountsForHtml(html: string): string {
  if (
    !html ||
    (!html.includes("editor-chart-mount") &&
      !html.includes("editor-smartart-mount") &&
      !html.includes("editor-picture-mount") &&
      !html.includes("editor-icon-mount") &&
      !html.includes("editor-shape-mount"))
  )
    return html;
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(`<body>${html}</body>`, "text/html");
    const mounts = doc.querySelectorAll(
      ".editor-chart-mount, .editor-smartart-mount, .editor-picture-mount, .editor-icon-mount, .editor-shape-mount"
    );
    if (mounts.length === 0) return html;
    mounts.forEach((m) => {
      m.innerHTML = "";
    });
    return doc.body.innerHTML;
  } catch {
    return html;
  }
}

// --------------------------------------------------------------------------
// Helper: Check if current typing position should auto-capitalize (Sentence Case)
// Word-style auto-capitalization:
// 1. At start of block/paragraph (or empty block, or only whitespace before caret)
// 2. Immediately after Enter or line break (<br>, \r, \n)
// 3. After sentence-ending punctuation (.?! or …) followed by whitespace
// --------------------------------------------------------------------------
function shouldAutoCapitalize(container: HTMLElement): boolean {
  try {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return false;
    const range = sel.getRangeAt(0);
    if (!container.contains(range.startContainer)) return false;

    // Find the enclosing block element (p, h1-h6, li, blockquote, td, th, div)
    const node = range.startContainer;
    const el = node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement;
    if (!el) return false;

    const block =
      (el.closest("p, h1, h2, h3, h4, h5, h6, li, blockquote, td, th") as HTMLElement | null) ||
      (el === container ? container : (el.closest("div") as HTMLElement | null) || container);

    // Check if directly preceded by a <br>
    if (range.startContainer.nodeType === Node.ELEMENT_NODE) {
      if (range.startOffset > 0) {
        const prevChild = range.startContainer.childNodes[range.startOffset - 1];
        if (prevChild && prevChild.nodeName === "BR") {
          return true;
        }
      }
    } else if (range.startContainer.nodeType === Node.TEXT_NODE && range.startOffset === 0) {
      let prev: Node | null = range.startContainer.previousSibling;
      while (prev && prev.nodeType === Node.TEXT_NODE && (prev.textContent || "") === "") {
        prev = prev.previousSibling;
      }
      if (prev && prev.nodeName === "BR") {
        return true;
      }
    }

    // Get text before caret inside the block
    const preRange = document.createRange();
    preRange.setStart(block, 0);
    preRange.setEnd(range.startContainer, range.startOffset);
    const textBefore = preRange.toString();

    // 1. At the start of the block (empty or only whitespace/quotes/brackets)
    if (/^[\s\u00A0"'“‘([]*$/.test(textBefore)) {
      return true;
    }

    // 2. Directly after a newline
    if (/[\r\n][\s\u00A0"'“‘([]*$/.test(textBefore)) {
      return true;
    }

    // 3. After sentence-ending punctuation (. ? !) followed by at least one space
    if (/[.?!][\s\u00A0]+["'“‘([]*$/.test(textBefore)) {
      return true;
    }

    return false;
  } catch {
    return false;
  }
}

interface SavedSelection {
  start: number;
  end: number;
  childIndex?: number;
}

function saveSelection(container: HTMLElement): SavedSelection | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!container.contains(range.startContainer) || !container.contains(range.endContainer)) {
    return null;
  }

  const preStartRange = range.cloneRange();
  preStartRange.selectNodeContents(container);
  preStartRange.setEnd(range.startContainer, range.startOffset);
  const start = preStartRange.toString().length;

  const preEndRange = range.cloneRange();
  preEndRange.selectNodeContents(container);
  preEndRange.setEnd(range.endContainer, range.endOffset);
  const end = preEndRange.toString().length;

  let childIndex = 0;
  const targetChild = range.startContainer.nodeType === Node.ELEMENT_NODE
    ? (range.startContainer as HTMLElement)
    : range.startContainer.parentElement;
  if (targetChild) {
    const parentBlock = targetChild.closest("[data-editor-page] > *");
    if (parentBlock && parentBlock.parentElement === container) {
      childIndex = Array.from(container.children).indexOf(parentBlock as HTMLElement);
    }
  }

  return { start, end, childIndex };
}

function restoreSelection(container: HTMLElement, saved: SavedSelection | null): void {
  if (!saved) return;
  const sel = window.getSelection();
  if (!sel) return;

  const savedStart = saved.start;
  const savedEnd = saved.end;

  let charIndex = 0;
  const found = {
    startNode: null as Node | null,
    startOffset: 0,
    endNode: null as Node | null,
    endOffset: 0,
  };

  function traverse(node: Node) {
    if (found.startNode && found.endNode) return;

    if (node.nodeType === Node.TEXT_NODE) {
      const textLen = (node as Text).length ?? node.textContent?.length ?? 0;
      const nextCharIndex = charIndex + textLen;

      if (!found.startNode && savedStart >= charIndex && savedStart <= nextCharIndex) {
        if (!isHeadingNumberNode(node)) {
          found.startNode = node;
          found.startOffset = savedStart - charIndex;
        }
      }
      if (!found.endNode && savedEnd >= charIndex && savedEnd <= nextCharIndex) {
        if (!isHeadingNumberNode(node)) {
          found.endNode = node;
          found.endOffset = savedEnd - charIndex;
        }
      }

      if (!found.startNode && savedStart < charIndex && !isHeadingNumberNode(node)) {
        found.startNode = node;
        found.startOffset = 0;
      }
      if (!found.endNode && savedEnd < charIndex && !isHeadingNumberNode(node)) {
        found.endNode = node;
        found.endOffset = 0;
      }

      charIndex = nextCharIndex;
    } else {
      for (let i = 0; i < node.childNodes.length; i++) {
        traverse(node.childNodes[i]);
        if (found.startNode && found.endNode) return;
      }
    }
  }

  traverse(container);

  try {
    const range = document.createRange();
    if (found.startNode && found.endNode) {
      const sLen = found.startNode.textContent?.length ?? 0;
      const eLen = found.endNode.textContent?.length ?? 0;
      range.setStart(found.startNode, Math.min(found.startOffset, sLen));
      range.setEnd(found.endNode, Math.min(found.endOffset, eLen));
    } else if (found.startNode) {
      const sLen = found.startNode.textContent?.length ?? 0;
      range.setStart(found.startNode, Math.min(found.startOffset, sLen));
      range.collapse(true);
    } else {
      const children = Array.from(container.children);
      const targetChild = (saved.childIndex !== undefined && children[saved.childIndex]) ? children[saved.childIndex] : (children[0] || container);
      range.selectNodeContents(targetChild);
      range.collapse(true);
    }
    sel.removeAllRanges();
    sel.addRange(range);
  } catch {
    // ignore
  }
}

function isDarkColorValue(color: string | null | undefined): boolean {
  if (!color) return false;
  const trimmed = color.trim().toLowerCase();
  if (!trimmed || trimmed === "transparent") return false;

  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(trimmed);
  if (hexMatch) {
    const raw = hexMatch[1];
    const full =
      raw.length === 3
        ? raw[0] + raw[0] + raw[1] + raw[1] + raw[2] + raw[2]
        : raw.slice(0, 6);
    const r = parseInt(full.slice(0, 2), 16);
    const g = parseInt(full.slice(2, 4), 16);
    const b = parseInt(full.slice(4, 6), 16);
    return 0.299 * r + 0.587 * g + 0.114 * b < 140;
  }

  const rgbMatch = /^rgba?\(\s*(\d+(?:\.\d+)?)\s*[,\s]\s*(\d+(?:\.\d+)?)\s*[,\s]\s*(\d+(?:\.\d+)?)(?:\s*[,/]\s*(\d+(?:\.\d+)?))?\s*\)$/i.exec(trimmed);
  if (rgbMatch) {
    const alpha = rgbMatch[4] !== undefined ? Number(rgbMatch[4]) : 1;
    if (alpha === 0) return false;
    const r = Number(rgbMatch[1]);
    const g = Number(rgbMatch[2]);
    const b = Number(rgbMatch[3]);
    return 0.299 * r + 0.587 * g + 0.114 * b < 140;
  }

  return false;
}

interface DocumentPageProps {
  pageId: string;
  pageIndex: number;
  pageNumber: number;
  totalPages: number;
  headerText: string;
  footerText: string;
  section?: SectionModel;
  pageBorders?: PageBorderConfig;
  pageNumberPosition?: "header" | "footer" | "margin-left" | "margin-right";
  pageNumberAlignment?: "left" | "center" | "right";
  pageNumberFormat?: "1" | "i" | "I" | "a" | "A";
  pageNumberStyle?: string;
  html: string;
  active: boolean;
  editable: boolean;
  editorRef: React.RefObject<HTMLDivElement | null>;
  allPages: PageModel[];
  pageHtmlMap: Record<string, string>;
  livePageHtmlRef?: React.MutableRefObject<Record<string, string>>;
  activeTable: HTMLTableElement | null;
  onSetActiveTable: (table: HTMLTableElement | null) => void;
  onActivate: () => void;
  onChange: (html: string) => void;
  onAddPage: (afterPageId?: string, initialHtml?: string, options?: { focus?: boolean; manualBreak?: boolean }) => string;
  onUpdatePage: (pageId: string, patch: Partial<PageModel>) => void;
  onRemovePage: (pageId: string) => void;
  onSetPageHtml: (pageId: string, html: string) => void;
  onSetActivePage: (id: string | null) => void;
  zoom: number;
  viewMode?: ViewMode;
}

function DocumentPage({
  pageId,
  pageIndex,
  pageNumber,
  totalPages,
  section,
  pageBorders,
  pageNumberPosition,
  pageNumberAlignment,
  pageNumberFormat,
  pageNumberStyle,
  html,
  active,
  editable,
  editorRef,
  allPages,
  pageHtmlMap,
  livePageHtmlRef,
  activeTable,
  onSetActiveTable,
  onActivate,
  onChange,
  onAddPage,
  onUpdatePage,
  onRemovePage,
  onSetPageHtml,
  onSetActivePage,
  zoom,
  viewMode,
}: DocumentPageProps) {
  const pageSectionRef = useRef<HTMLElement | null>(null);
  const localEditorRef = useRef<HTMLDivElement | null>(null);
  const lastHtmlRef = useRef<string | null>(null);
  const consecutiveEnterRef = useRef<boolean>(false);
  const isReflowingRef = useRef<boolean>(false);
  const [isDocumentSurfaceDark, setIsDocumentSurfaceDark] = useState<boolean>(() =>
    isDarkColorValue(section?.pageColor || "#ffffff")
  );

  useEffect(() => {
    const checkSurfaceContrast = () => {
      const configuredBg = section?.pageColor || "#ffffff";
      const computedBg = pageSectionRef.current
        ? window.getComputedStyle(pageSectionRef.current).backgroundColor
        : configuredBg;
      const effectiveBg =
        computedBg && computedBg !== "transparent" && computedBg !== "rgba(0, 0, 0, 0)"
          ? computedBg
          : configuredBg;
      setIsDocumentSurfaceDark(isDarkColorValue(effectiveBg));
    };

    checkSurfaceContrast();

    if (typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(() => {
      checkSurfaceContrast();
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme"],
    });
    return () => observer.disconnect();
  }, [section?.pageColor]);

  const { activeChartId, isSpreadsheetOpen } = useChartContext();
  const isEditingChartOnThisPage = Boolean(
    isSpreadsheetOpen && activeChartId && html.includes(activeChartId)
  );

  const { recordSnapshot, initHistory, insertPageBreak, insertLineBreak, insertColumnBreak } = useEditor();
  const {
    showMarkup,
    handleBeforeInput,
    handleKeyDown: handleTcKeyDown,
    handleInput: handleTcInput,
    handleClick: handleTcClick,
  } = useTrackChanges();

  useEffect(() => {
    initHistory(pageId, html || "<p><br></p>");
  }, [pageId, initHistory]);

  const isImportedPdfPage = /<img\b[^>]*data-imported-pdf-page/i.test(html);
  const isWeb = viewMode === "web";
  const isDraft = viewMode === "draft";
  const isRead = viewMode === "read";

  const layout = resolveSectionLayout(section, pageNumber, { isDraft, isImportedPdfPage });
  const isLandscape = layout.orientation === "landscape";
  const marginT = layout.marginsPx.top;
  const marginB = layout.marginsPx.bottom;
  const marginL = layout.effectiveMarginsPx.left;
  const marginR = layout.effectiveMarginsPx.right;
  const bodyPaddingTop = 0;
  const bodyPaddingBottom = 0;

  const pageWidth = layout.pageWidthPx;
  const pageHeight = layout.pageHeightPx;
  const scaledPageWidth = Math.round((pageWidth * zoom) / 100);
  const scaledPageHeight = Math.round((pageHeight * zoom) / 100);

  const headerHeight = layout.headerHeightPx;
  const headerPaddingTop = layout.headerPaddingTopPx;
  const headerPaddingBottom = layout.headerPaddingBottomPx;

  const footerHeight = layout.footerHeightPx;
  const footerPaddingTop = layout.footerPaddingTopPx;
  const footerPaddingBottom = layout.footerPaddingBottomPx;

  const contentHeight = layout.contentHeightPx;
  const effectiveColumns = layout.columns;

  const {
    model: docModel,
    updateSection: docUpdateSection,
    pendingFocusPageId,
    clearPendingFocusPageId,
  } = useDocumentModel();
  const {
    isHeaderFooterActive,
    activeHFType,
    showDocumentText,
    enterHeaderFooterMode,
    exitHeaderFooterMode,
    setActiveHFType,
  } = useHeaderFooter();

  const sectionIndex = docModel.sections.findIndex((s) => s.id === section?.id);
  const secNumber = sectionIndex >= 0 ? sectionIndex + 1 : 1;

  // Link to previous section resolution (follows chain recursively to root section)
  const resolveEffectiveSection = useCallback((sec: SectionModel | undefined): SectionModel | undefined => {
    if (!sec) return docModel.sections[0];
    let curr = sec;
    while (curr.linkToPrevious) {
      const idx = docModel.sections.findIndex((s) => s.id === curr.id);
      if (idx > 0) {
        curr = docModel.sections[idx - 1];
      } else {
        break;
      }
    }
    return curr;
  }, [docModel.sections]);

  const effectiveSection = resolveEffectiveSection(section);
  const isLinked = Boolean(section?.linkToPrevious && sectionIndex > 0);

  // Section pages for first-page check
  const sectionPages = docModel.pages.filter((p) => p.sectionId === section?.id);
  const isFirstPageOfSection = (sectionPages[0]?.id === pageId) || pageIndex === 0;
  const isEvenPage = pageNumber % 2 === 0;

  // Header resolution
  let headerKind: "first" | "even" | "odd" | "normal" = "normal";
  let headerLabel = `HEADER - SECTION ${secNumber}`;
  let effectiveHeaderText = effectiveSection?.header || "";
  let effectiveHeaderHtml = effectiveSection?.headerHtml || "";

  if (effectiveSection?.differentFirstPage && isFirstPageOfSection) {
    headerKind = "first";
    headerLabel = `FIRST PAGE HEADER - SECTION ${secNumber}`;
    effectiveHeaderText = effectiveSection.firstHeader || effectiveSection.header || "";
    effectiveHeaderHtml = effectiveSection.firstHeaderHtml || effectiveSection.headerHtml || "";
  } else if (effectiveSection?.differentOddEven && isEvenPage) {
    headerKind = "even";
    headerLabel = `EVEN PAGE HEADER - SECTION ${secNumber}`;
    effectiveHeaderText = effectiveSection.evenHeader || effectiveSection.header || "";
    effectiveHeaderHtml = effectiveSection.evenHeaderHtml || effectiveSection.headerHtml || "";
  } else if (effectiveSection?.differentOddEven && !isEvenPage) {
    headerKind = "odd";
    headerLabel = `ODD PAGE HEADER - SECTION ${secNumber}`;
    effectiveHeaderText = effectiveSection.header || "";
    effectiveHeaderHtml = effectiveSection.headerHtml || "";
  }

  // Footer resolution
  const defaultFooter = "";
  let footerKind: "first" | "even" | "odd" | "normal" = "normal";
  let footerLabel = `FOOTER - SECTION ${secNumber}`;
  let effectiveFooterText = effectiveSection?.footer !== undefined ? effectiveSection.footer : defaultFooter;
  let effectiveFooterHtml = effectiveSection?.footerHtml || "";

  if (effectiveSection?.differentFirstPage && isFirstPageOfSection) {
    footerKind = "first";
    footerLabel = `FIRST PAGE FOOTER - SECTION ${secNumber}`;
    effectiveFooterText = effectiveSection.firstFooter !== undefined ? effectiveSection.firstFooter : (effectiveSection.footer !== undefined ? effectiveSection.footer : defaultFooter);
    effectiveFooterHtml = effectiveSection.firstFooterHtml || effectiveSection.footerHtml || "";
  } else if (effectiveSection?.differentOddEven && isEvenPage) {
    footerKind = "even";
    footerLabel = `EVEN PAGE FOOTER - SECTION ${secNumber}`;
    effectiveFooterText = effectiveSection.evenFooter !== undefined ? effectiveSection.evenFooter : (effectiveSection.footer !== undefined ? effectiveSection.footer : defaultFooter);
    effectiveFooterHtml = effectiveSection.evenFooterHtml || effectiveSection.footerHtml || "";
  } else if (effectiveSection?.differentOddEven && !isEvenPage) {
    footerKind = "odd";
    footerLabel = `ODD PAGE FOOTER - SECTION ${secNumber}`;
    effectiveFooterText = effectiveSection.footer !== undefined ? effectiveSection.footer : defaultFooter;
    effectiveFooterHtml = effectiveSection.footerHtml || "";
  }

  // The stored header/footer HTML holds a literal page-number placeholder (e.g. "1").
  // Substitute the dynamic field(s) with THIS page's number for display, so each page
  // shows its own sequential number instead of "1" everywhere. The editable copy keeps
  // the raw placeholder so the field is preserved while editing.
  const substitutePageNumberFields = (rawHtml: string): string => {
    if (!rawHtml || !rawHtml.includes("data-field")) return rawHtml;
    const tmp = document.createElement("div");
    tmp.innerHTML = rawHtml;
    const formattedNum = formatPageNumber(pageNumber, pageNumberFormat);
    const formattedTotal = formatPageNumber(totalPages, pageNumberFormat);
    tmp.querySelectorAll<HTMLElement>("[data-field]").forEach((field) => {
      if (field.getAttribute("data-static") === "true") return;
      const t = field.getAttribute("data-field");
      if (t === "page-number") field.textContent = formattedNum;
      else if (t === "page-x") field.textContent = `Page ${formattedNum}`;
      else if (t === "page-x-of-y") field.textContent = `Page ${formattedNum} of ${formattedTotal}`;
      else if (t === "x-of-y") field.textContent = `${formattedNum} of ${formattedTotal}`;
      else if (t === "total-pages") field.textContent = formattedTotal;
    });
    return tmp.innerHTML;
  };
  const displayHeaderHtml = substitutePageNumberFields(effectiveHeaderHtml);
  const displayFooterHtml = substitutePageNumberFields(effectiveFooterHtml);

  const headerContentRef = useRef<HTMLDivElement | null>(null);
  const footerContentRef = useRef<HTMLDivElement | null>(null);
  const isEditingHeaderRef = useRef(false);
  const isEditingFooterRef = useRef(false);

  useEffect(() => {
    if (headerContentRef.current && !isEditingHeaderRef.current) {
      const currentHtml = headerContentRef.current.innerHTML;
      const targetHtml = effectiveHeaderHtml || (effectiveHeaderText ? `<p>${effectiveHeaderText}</p>` : "");
      if (currentHtml !== targetHtml) {
        headerContentRef.current.innerHTML = targetHtml;
      }
    }
  }, [effectiveHeaderHtml, effectiveHeaderText, isHeaderFooterActive]);

  useEffect(() => {
    if (footerContentRef.current && !isEditingFooterRef.current) {
      const currentHtml = footerContentRef.current.innerHTML;
      const targetHtml = effectiveFooterHtml || (effectiveFooterText ? `<p>${effectiveFooterText}</p>` : "");
      if (currentHtml !== targetHtml) {
        footerContentRef.current.innerHTML = targetHtml;
      }
    }
  }, [effectiveFooterHtml, effectiveFooterText, isHeaderFooterActive]);

  const handleHeaderUpdate = useCallback(
    (newText: string, newHtml: string) => {
      if (!section) return;
      const targetSec = resolveEffectiveSection(section) || section;
      const targetSecId = targetSec.id;

      if (headerKind === "first") {
        docUpdateSection(targetSecId, { firstHeader: newText, firstHeaderHtml: newHtml });
      } else if (headerKind === "even") {
        docUpdateSection(targetSecId, { evenHeader: newText, evenHeaderHtml: newHtml });
      } else {
        docUpdateSection(targetSecId, { header: newText, headerHtml: newHtml });
      }
    },
    [section, resolveEffectiveSection, headerKind, docUpdateSection]
  );

  const handleFooterUpdate = useCallback(
    (newText: string, newHtml: string) => {
      if (!section) return;
      const targetSec = resolveEffectiveSection(section) || section;
      const targetSecId = targetSec.id;

      if (footerKind === "first") {
        docUpdateSection(targetSecId, { firstFooter: newText, firstFooterHtml: newHtml });
      } else if (footerKind === "even") {
        docUpdateSection(targetSecId, { evenFooter: newText, evenFooterHtml: newHtml });
      } else {
        docUpdateSection(targetSecId, { footer: newText, footerHtml: newHtml });
      }
    },
    [section, resolveEffectiveSection, footerKind, docUpdateSection]
  );

  const handleHFKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    // Isolate Ctrl+A / Cmd+A to the active header/footer editable area
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.code === "KeyA" || e.key === "a" || e.key === "A")) {
      e.preventDefault();
      e.stopPropagation();
      const range = document.createRange();
      range.selectNodeContents(e.currentTarget);
      const sel = window.getSelection();
      if (sel) {
        sel.removeAllRanges();
        sel.addRange(range);
      }
    }
  }, []);

  /*
   * Keep dynamic page number fields inside document content synchronized
   * with current pageNumber, totalPages, and format across all pages.
   */
  useEffect(() => {
    const element = localEditorRef.current;
    if (!element) return;

    const dynamicFields = element.querySelectorAll<HTMLElement>(".page-number-field, [data-field]");
    if (dynamicFields.length === 0) return;

    let hasChange = false;
    const formattedNum = formatPageNumber(pageNumber, pageNumberFormat);
    const formattedTotal = formatPageNumber(totalPages, pageNumberFormat);

    dynamicFields.forEach((field) => {
      if (field.getAttribute("data-static") === "true") return;

      const fieldType = field.getAttribute("data-field");
      let expectedText = "";

      if (fieldType === "page-number") {
        expectedText = formattedNum;
      } else if (fieldType === "page-x") {
        expectedText = `Page ${formattedNum}`;
      } else if (fieldType === "page-x-of-y") {
        expectedText = `Page ${formattedNum} of ${formattedTotal}`;
      } else if (fieldType === "x-of-y") {
        expectedText = `${formattedNum} of ${formattedTotal}`;
      } else if (fieldType === "total-pages") {
        expectedText = formattedTotal;
      }

      if (expectedText && field.textContent !== expectedText) {
        field.textContent = expectedText;
        hasChange = true;
      }
    });

    if (hasChange) {
      lastHtmlRef.current = element.innerHTML;
      onChange(element.innerHTML);
    }
  }, [pageNumber, totalPages, pageNumberFormat, onChange]);
  /*
     * Keep the page HTML synchronized with the document model
     * only when genuine external updates occur (undo/redo, file load).
     */
  useEffect(() => {
    const element = localEditorRef.current;
    if (!element) return;

    const normalize = (s: string) =>
      cleanChartMountsForHtml(s)
        .replace(/<br\s*\/?>/gi, "<br>")
        .replace(/\s+/g, " ")
        .trim();

    // If element in DOM is empty or not yet initialized, populate with incoming html
    if (!element.hasChildNodes() || element.innerHTML.trim() === "" || lastHtmlRef.current === null) {
      element.innerHTML = cleanChartMountsForHtml(html) || "<p><br></p>";
      lastHtmlRef.current = html;
      updateHeadingNumbers(element);
      return;
    }

    // If current element innerHTML or last saved html already matches new html, do not replace innerHTML
    if (normalize(element.innerHTML) === normalize(html)) {
      lastHtmlRef.current = html;
      return;
    }

    if (normalize(lastHtmlRef.current) === normalize(html)) {
      return;
    }

    // External change occurred (undo/redo, format, paste, external update) - preserve selection!
    const savedSel = saveSelection(element);
    element.innerHTML = cleanChartMountsForHtml(html) || "<p><br></p>";
    lastHtmlRef.current = html;
    updateHeadingNumbers(element);
    if (savedSel) {
      restoreSelection(element, savedSel);
    }
  }, [html]);

  // Native DOM event listeners for Track Changes engine:
  // Native beforeinput interception ensures synchronous cancellation before browser DOM mutation
  useEffect(() => {
    const el = localEditorRef.current;
    if (!el) return;

    // Events bubbling up from a form field or a non-editable island (e.g. a shape's
    // text <input>, which lives in a contenteditable="false" figure) must NOT be treated
    // as document edits. Otherwise Track Changes cancels the input's own typing and
    // writes the characters into the document instead. The input's React stopPropagation
    // cannot block these native, ancestor-level listeners, so guard here.
    const isFromNonDocumentField = (e: Event) => {
      const t = e.target as HTMLElement | null;
      if (!t || typeof t.closest !== "function") return false;
      return !!(t.closest("input, textarea, select") || t.closest('[contenteditable="false"]'));
    };

    const onNativeBeforeInput = (e: Event) => {
      if (isFromNonDocumentField(e)) return;
      handleBeforeInput(e as InputEvent, pageId);
    };

    const onNativeKeyDown = (e: KeyboardEvent) => {
      if (isFromNonDocumentField(e)) return;
      handleTcKeyDown(e, pageId);
    };

    const onNativeInput = (e: Event) => {
      if (isFromNonDocumentField(e)) return;
      handleTcInput(e, pageId);
      cleanupEmptyDeletedHeadingAfterInput(e, el);
      cleanupOrphanedNumberSpans(el);
      updateHeadingNumbers(el);
    };

    const onNativeClick = (e: MouseEvent) => {
      if (isFromNonDocumentField(e)) return;
      handleTcClick(e, pageId);
    };

    el.addEventListener("beforeinput", onNativeBeforeInput);
    el.addEventListener("keydown", onNativeKeyDown);
    el.addEventListener("input", onNativeInput);
    el.addEventListener("click", onNativeClick);

    return () => {
      el.removeEventListener("beforeinput", onNativeBeforeInput);
      el.removeEventListener("keydown", onNativeKeyDown);
      el.removeEventListener("input", onNativeInput);
      el.removeEventListener("click", onNativeClick);
    };
  }, [pageId, handleBeforeInput, handleTcKeyDown, handleTcInput, handleTcClick]);

  // Sync editorRef with active page
  useEffect(() => {
    if (active && localEditorRef.current && editorRef) {
      (editorRef as React.MutableRefObject<HTMLDivElement | null>).current = localEditorRef.current;
    }
  }, [active, editorRef]);

  // External activation focus guard:
  // Never steal focus or collapse cursor if interacting with toolbar/ribbon or if selection already exists
  useEffect(() => {
    if (active && editable && localEditorRef.current) {
      const el = localEditorRef.current;
      // Do nothing if focus is already inside this editor
      if (document.activeElement === el || el.contains(document.activeElement)) {
        return;
      }
      // Never steal focus or reset cursor if user is interacting with toolbar, ribbon, controls, or dialogs
      if (document.activeElement?.closest("[data-editor-ui], [data-ribbon], nav, header, [role='dialog'], .ribbon-toolbar")) {
        return;
      }
      // Never reset cursor if selection already exists within this page
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && sel.anchorNode && el.contains(sel.anchorNode)) {
        return;
      }
      // Only set initial caret for a newly activated empty page with no selection
      try {
        if (!sel || sel.rangeCount === 0) {
          el.focus({ preventScroll: true });
          const range = document.createRange();
          const target = el.querySelector("p") || el.firstChild || el;
          range.selectNodeContents(target);
          range.collapse(true);
          sel?.removeAllRanges();
          sel?.addRange(range);
        }
      } catch {
        // ignore
      }
    }
  }, [active, pageId, editable]);

  // Focus, place caret at beginning, and scroll when a page is explicitly added via Insert -> Add Page
  useEffect(() => {
    if (pendingFocusPageId !== pageId) return;
    if (!editable || isHeaderFooterActive) return;

    const el = localEditorRef.current;
    if (!el || !el.isContentEditable) return;

    onSetActiveTable(null);

    if (editorRef) {
      (editorRef as React.MutableRefObject<HTMLDivElement | null>).current = el;
    }

    if (!el.firstElementChild) {
      el.innerHTML = "<p><br></p>";
      lastHtmlRef.current = el.innerHTML;
    }

    const sectionEl = pageSectionRef.current;
    (sectionEl || el).scrollIntoView({ behavior: "smooth", block: "center" });

    el.focus({ preventScroll: true });

    try {
      const sel = window.getSelection();
      if (sel) {
        const range = document.createRange();
        let target: Node = el.firstElementChild || el.firstChild || el;
        while (target.firstChild && target.nodeType !== Node.TEXT_NODE) {
          target = target.firstChild;
        }
        if (target.nodeType === Node.TEXT_NODE) {
          range.setStart(target, 0);
          range.collapse(true);
        } else {
          range.selectNodeContents(target);
          range.collapse(true);
        }
        sel.removeAllRanges();
        sel.addRange(range);
      }
    } catch {
      // ignore
    }

    clearPendingFocusPageId();
  }, [
    pendingFocusPageId,
    pageId,
    editable,
    isHeaderFooterActive,
    editorRef,
    onSetActiveTable,
    clearPendingFocusPageId,
  ]);

  // ------------------------------------------------------------------------
  // True Content-Overflow Pagination Engine
  // Checks if the actual content inside this page exceeds its usable writing area.
  // If content fits -> DOES ABSOLUTELY NOTHING.
  // If content overflows -> moves ONLY the overflowing children to next page.
  // ------------------------------------------------------------------------
  const checkAndPaginateOverflow = useCallback(() => {
    if (isEditingChartOnThisPage || isWeb || isDraft || isImportedPdfPage || isReflowingRef.current) return;

    const container = localEditorRef.current;
    if (!container) return;

    let children = Array.from(container.children) as HTMLElement[];
    if (children.length === 0) return;

    const containerRect = container.getBoundingClientRect();
    if (containerRect.height === 0) return;

    const scale = zoom / 100;
    // Available writing boundary: header + content + footer = exact pageHeight
    const maxBottom = containerRect.top + contentHeight * scale - 2;

    if (children.length === 1) {
      if (children[0].tagName === "TABLE") {
        const splitTbl = splitTableAtOverflow(children[0] as HTMLTableElement, maxBottom);
        if (splitTbl) {
          children = Array.from(container.children) as HTMLElement[];
        }
      } else if (container.scrollHeight > contentHeight + 4 || container.offsetHeight > contentHeight + 4) {
        splitLongParagraphAtOverflow(children[0], container, maxBottom);
        children = Array.from(container.children) as HTMLElement[];
      }
      if (children.length <= 1) return;
    }

    // Check if an explicit page break marker is present with content after it
    const breakIdx = children.findIndex(
      (child) =>
        child.classList.contains("page-break") ||
        child.getAttribute("data-page-break") === "true" ||
        child.querySelector?.(".page-break, [data-page-break='true']") !== null
    );

    let splitIdx = -1;

    if (breakIdx !== -1 && breakIdx < children.length - 1) {
      splitIdx = breakIdx + 1;
    } else {
      const hasFlowFigOverflow = elementHasOverflowingFlowFigure(container, maxBottom);
      // Multi-column overflow is horizontal (extra columns), so the vertical
      // scrollHeight/offsetHeight stay within contentHeight. Detect the sideways spill
      // too, otherwise column content that overruns the page is never paginated.
      const hasColumnOverflow =
        (effectiveColumns.count ?? 1) > 1 && container.scrollWidth > container.clientWidth + 2;
      if (
        !hasFlowFigOverflow &&
        !hasColumnOverflow &&
        container.scrollHeight <= contentHeight + 2 &&
        container.offsetHeight <= contentHeight + 2
      ) {
        return;
      }

      const columnCount = effectiveColumns.count ?? 1;
      const isMultiColumn = columnCount > 1;

      for (let i = 0; i < children.length; i++) {
        const childRect = children[i].getBoundingClientRect();

        if (isMultiColumn) {
          const isPastRightBoundary =
            childRect.right > containerRect.right - marginR * scale + 10 ||
            childRect.left >= containerRect.right - marginR * scale;

          const approxColWidth =
            (containerRect.width - (marginL + marginR) * scale - (columnCount - 1) * (effectiveColumns.gap ?? 32) * scale) /
            columnCount;
          const lastColLeftThreshold = containerRect.right - marginR * scale - approxColWidth - 15;
          const isInLastColumn = childRect.left >= lastColLeftThreshold;
          const isPastBottomInLastCol = isInLastColumn && childRect.bottom > maxBottom;

          if (isPastRightBoundary || isPastBottomInLastCol) {
            splitIdx = i;
            break;
          }
        } else {
          if (
            childRect.bottom > maxBottom ||
            children[i].offsetTop + children[i].offsetHeight > contentHeight + 2 ||
            elementHasOverflowingFlowFigure(children[i], maxBottom)
          ) {
            splitIdx = i;
            break;
          }
        }
      }

      // Split a multi-row table cleanly or a long paragraph mid-page instead of creating huge gaps
      if (splitIdx >= 0 && !isMultiColumn && children[splitIdx]) {
        const targetBlock = children[splitIdx];
        if (targetBlock.tagName === "TABLE") {
          const splitTbl = splitTableAtOverflow(targetBlock as HTMLTableElement, maxBottom);
          if (splitTbl) {
            children = Array.from(container.children) as HTMLElement[];
            splitIdx = splitIdx + 1;
          }
        } else if (
          targetBlock.matches("p, blockquote") &&
          (splitIdx === 0 || targetBlock.getBoundingClientRect().top < maxBottom - 36 * scale)
        ) {
          const splitBlock = splitLongParagraphAtOverflow(targetBlock, container, maxBottom);
          if (splitBlock) {
            children = Array.from(container.children) as HTMLElement[];
            splitIdx = splitIdx + 1;
          }
        }
      }

      // Enforce Word-style keepWithNext after split attempts so headings never strand alone at page bottom
      if (splitIdx > 1 && children[splitIdx - 1]?.matches("h1, h2, h3, h4, h5, h6")) {
        splitIdx = splitIdx - 1;
      }
    }

    if (splitIdx <= 0) {
      return;
    }

    const safeSplitIdx = Math.max(1, splitIdx);
    if (safeSplitIdx >= children.length) {
      return;
    }

    const overflowNodes = children.slice(safeSplitIdx);
    if (overflowNodes.length === 0) return;

    isReflowingRef.current = true;
    try {
      const sel = window.getSelection();
      const isCaretInOverflow = Boolean(
        sel &&
        sel.rangeCount > 0 &&
        overflowNodes.some((node) => node.contains(sel.anchorNode))
      );

      const tempDiv = document.createElement("div");
      overflowNodes.forEach((node) => tempDiv.appendChild(node.cloneNode(true)));
      normalizeOverflowingFiguresInTemp(tempDiv);
      const overflowHtml = cleanChartMountsForHtml(tempDiv.innerHTML.trim());

      overflowNodes.forEach((node) => node.remove());
      if (breakIdx !== -1 && breakIdx < children.length) {
        const marker = children[breakIdx];
        if (marker && marker.parentElement === container) {
          marker.remove();
        }
      }
      const remainingHtml = cleanChartMountsForHtml(container.innerHTML.trim()) || "<p><br/></p>";
      lastHtmlRef.current = remainingHtml;
      onChange(remainingHtml);

      const currentIdx = allPages.findIndex((p) => p.id === pageId);
      const nextPage = allPages[currentIdx + 1];

      if (!nextPage) {
        const newPageId = onAddPage(pageId, overflowHtml, { manualBreak: breakIdx !== -1 });
        if (isCaretInOverflow) {
          setTimeout(() => {
            onSetActivePage(newPageId);
            focusPage(newPageId, "start");
          }, 50);
        }
      } else {
        const existingNextHtml =
          (livePageHtmlRef?.current?.[nextPage.id] ?? pageHtmlMap[nextPage.id]) || "";
        const isNextBlank =
          !existingNextHtml ||
          existingNextHtml.trim() === "<p><br/></p>" ||
          existingNextHtml.trim() === "<p><br></p>" ||
          existingNextHtml.trim() === "<p></p>";

        if (isNextBlank && !nextPage.manualBreak) {
          if (breakIdx !== -1) onUpdatePage(nextPage.id, { manualBreak: true });
          onSetPageHtml(nextPage.id, overflowHtml);
          if (isCaretInOverflow) {
            setTimeout(() => {
              onSetActivePage(nextPage.id);
              focusPage(nextPage.id, "start");
            }, 50);
          }
        } else if (breakIdx !== -1 || nextPage.manualBreak) {
          const newPageId = onAddPage(pageId, overflowHtml, { manualBreak: breakIdx !== -1 });
          if (isCaretInOverflow) {
            setTimeout(() => {
              onSetActivePage(newPageId);
              focusPage(newPageId, "start");
            }, 50);
          }
        } else {
          const mergedHtml = overflowHtml + existingNextHtml;
          onSetPageHtml(nextPage.id, mergedHtml);
          if (isCaretInOverflow) {
            setTimeout(() => {
              onSetActivePage(nextPage.id);
              focusPage(nextPage.id, "start");
            }, 50);
          }
        }
      }
    } finally {
      setTimeout(() => {
        isReflowingRef.current = false;
      }, 40);
    }
  }, [allPages, contentHeight, effectiveColumns.count, effectiveColumns.gap, isDraft, isEditingChartOnThisPage, isImportedPdfPage, isWeb, marginL, marginR, onAddPage, onChange, onSetActivePage, onSetPageHtml, onUpdatePage, pageHtmlMap, pageId, zoom]);

  // Reverse reflow: pulls fitting blocks back from next page in the same section when space frees up
  const pullContentFromNextPage = useCallback(() => {
    if (isEditingChartOnThisPage || isWeb || isDraft || isImportedPdfPage || isReflowingRef.current) return;
    const container = localEditorRef.current;
    if (!container) return;

    if (container.querySelector(".page-break, [data-page-break='true']")) return;
    if ((effectiveColumns.count ?? 1) > 1) return;

    const currentIdx = allPages.findIndex((p) => p.id === pageId);
    const currentPageObj = allPages[currentIdx];
    const nextPage = allPages[currentIdx + 1];
    if (!nextPage || nextPage.manualBreak || nextPage.sectionId !== currentPageObj?.sectionId) return;

    const nextRawHtml =
      ((livePageHtmlRef?.current?.[nextPage.id] ?? pageHtmlMap[nextPage.id]) || "").trim();
    const isNextEmpty =
      !nextRawHtml ||
      nextRawHtml === "<p><br></p>" ||
      nextRawHtml === "<p><br/></p>" ||
      nextRawHtml === "<p></p>";
    if (isNextEmpty) return; // Never disturb intentional blank pages

    const tempNext = document.createElement("div");
    tempNext.innerHTML = nextRawHtml;
    const nextChildren = Array.from(tempNext.children) as HTMLElement[];
    if (nextChildren.length === 0) return;

    const children = Array.from(container.children) as HTMLElement[];
    const lastChild = children[children.length - 1];
    const usedHeight = lastChild ? lastChild.offsetTop + lastChild.offsetHeight : 0;
    const remainingSpace = contentHeight - usedHeight;
    if (remainingSpace < 28) return;

    // Probe candidate block height inside an identical invisible shadow container (avoids layout flash)
    const probe = document.createElement("div");
    probe.className = container.className;
    probe.style.position = "fixed";
    probe.style.left = "-99999px";
    probe.style.top = "0";
    probe.style.visibility = "hidden";
    probe.style.pointerEvents = "none";
    probe.style.width = `${pageWidth}px`;
    probe.style.paddingLeft = `${marginL}px`;
    probe.style.paddingRight = `${marginR}px`;
    probe.style.fontFamily = container.style.fontFamily || EDITOR_TYPOGRAPHY.fontFamilyCss;
    probe.style.fontSize = container.style.fontSize || `${EDITOR_TYPOGRAPHY.bodyFontSizePx}px`;
    probe.style.lineHeight = container.style.lineHeight || String(EDITOR_TYPOGRAPHY.bodyLineHeight);
    probe.style.boxSizing = "border-box";
    document.body.appendChild(probe);

    const measureProbeHeight = (node: HTMLElement) => {
      const clone = node.cloneNode(true) as HTMLElement;
      probe.innerHTML = "";
      probe.appendChild(clone);
      const cs = window.getComputedStyle(clone);
      const mt = parseFloat(cs.marginTop || "0") || 0;
      const mb = parseFloat(cs.marginBottom || "0") || 0;
      return Math.ceil(clone.getBoundingClientRect().height + mt + mb);
    };

    const pulledNodes: HTMLElement[] = [];
    try {
      let available = remainingSpace - 4;
      for (let i = 0; i < nextChildren.length; i++) {
        const candidate = nextChildren[i];
        if (
          candidate.classList.contains("page-break") ||
          candidate.getAttribute("data-page-break") === "true" ||
          candidate.querySelector("canvas, .page-break, [data-page-break='true']")
        ) {
          break;
        }
        const blockH = measureProbeHeight(candidate);
        if (blockH <= 0 || blockH > available) {
          break;
        }
        // Keep headings paired with their immediately following sibling block (keepNext)
        if (candidate.matches("h1, h2, h3, h4, h5, h6") && nextChildren[i + 1]) {
          const nextSibling = nextChildren[i + 1];
          const nextH = measureProbeHeight(nextSibling);
          if (blockH + nextH > available) {
            break;
          }
        }
        pulledNodes.push(candidate);
        available -= blockH;
      }
    } finally {
      probe.remove();
    }

    if (pulledNodes.length === 0) return;

    isReflowingRef.current = true;
    try {
      pulledNodes.forEach((node) => {
        node.remove();
        container.appendChild(node);
      });
      updateHeadingNumbers(container);
      const updatedCurrent = cleanChartMountsForHtml(container.innerHTML.trim());
      lastHtmlRef.current = updatedCurrent;
      onChange(updatedCurrent);

      const remainingNext = cleanChartMountsForHtml(tempNext.innerHTML.trim());
      if (!remainingNext || remainingNext === "<p><br></p>" || remainingNext === "<p><br/></p>" || remainingNext === "<p></p>") {
        onRemovePage(nextPage.id);
      } else {
        onSetPageHtml(nextPage.id, remainingNext);
      }
    } finally {
      setTimeout(() => {
        isReflowingRef.current = false;
      }, 40);
    }
  }, [allPages, contentHeight, effectiveColumns.count, isDraft, isEditingChartOnThisPage, isImportedPdfPage, isWeb, marginL, marginR, onChange, onRemovePage, onSetPageHtml, pageHtmlMap, pageId, pageWidth, updateHeadingNumbers]);

  // Listen for editor reflow events & async figure/image height changes (ResizeObserver)
  useEffect(() => {
    const handleReflow = () => {
      checkAndPaginateOverflow();
    };
    window.addEventListener("editor:reflow", handleReflow);

    const element = localEditorRef.current;
    let ro: ResizeObserver | null = null;
    let rafId = 0;
    if (element && typeof ResizeObserver !== "undefined" && !isWeb && !isDraft && !isImportedPdfPage) {
      ro = new ResizeObserver(() => {
        if (isReflowingRef.current || isEditingChartOnThisPage) return;
        if (element.scrollHeight > contentHeight + 2) {
          cancelAnimationFrame(rafId);
          rafId = requestAnimationFrame(() => {
            checkAndPaginateOverflow();
          });
        }
      });
      ro.observe(element);
    }

    return () => {
      window.removeEventListener("editor:reflow", handleReflow);
      cancelAnimationFrame(rafId);
      ro?.disconnect();
    };
  }, [checkAndPaginateOverflow, contentHeight, isDraft, isEditingChartOnThisPage, isImportedPdfPage, isWeb]);

  // Reflow automatically whenever page content OR layout dimensions/margins/columns change
  useEffect(() => {
    if (isWeb || isDraft || isImportedPdfPage) return;
    const element = localEditorRef.current;
    if (!element) return;
    if (element.querySelector(".page-break, [data-page-break='true']")) {
      const children = Array.from(element.children);
      const bIdx = children.findIndex(
        (c) =>
          c.classList.contains("page-break") ||
          c.getAttribute("data-page-break") === "true" ||
          c.querySelector?.(".page-break, [data-page-break='true']") !== null
      );
      if (bIdx !== -1 && bIdx < children.length - 1) {
        checkAndPaginateOverflow();
      }
      return;
    }

    const elRect = element.getBoundingClientRect();
    const scale = zoom / 100;
    const maxBottom = elRect.top + contentHeight * scale - 2;
    // In multi-column mode, overflow spills sideways into extra columns (scrollWidth >
    // clientWidth) while the height stays pinned, so also treat horizontal overflow as
    // "needs pagination" — otherwise column content runs off the page.
    const hasColumnOverflow =
      (effectiveColumns.count ?? 1) > 1 && element.scrollWidth > element.clientWidth + 2;
    if (
      element.scrollHeight > contentHeight + 2 ||
      element.offsetHeight > contentHeight + 2 ||
      hasColumnOverflow ||
      (elRect.height > 0 && elementHasOverflowingFlowFigure(element, maxBottom))
    ) {
      checkAndPaginateOverflow();
    } else {
      pullContentFromNextPage();
    }
  }, [
    html,
    checkAndPaginateOverflow,
    pullContentFromNextPage,
    contentHeight,
    marginL,
    marginR,
    pageWidth,
    pageHeight,
    effectiveColumns.count,
    effectiveColumns.gap,
    isDraft,
    isImportedPdfPage,
    isWeb,
    zoom,
  ]);

  // ------------------------------------------------------------------------
  // KeyDown: Enter, Ctrl+Enter, and Backspace Handlers
  // ------------------------------------------------------------------------
  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const container = localEditorRef.current;
    if (!container) return;

    // Reset consecutive enter tracking on any key other than Enter
    if (e.key !== "Enter") {
      consecutiveEnterRef.current = false;
    }

    // ------------------------------------------------------------------
    // Word-style Sentence Auto-Capitalization:
    // When typing a lowercase letter at the start of a block, after Enter,
    // or after sentence-ending punctuation (. ? !), auto-capitalize it.
    // ------------------------------------------------------------------
    if (
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      e.key.length === 1 &&
      e.key >= "a" &&
      e.key <= "z"
    ) {
      if (shouldAutoCapitalize(container)) {
        e.preventDefault();
        const upper = e.key.toUpperCase();
        let inserted: boolean;
        try {
          inserted = document.execCommand("insertText", false, upper);
        } catch {
          inserted = false;
        }

        if (!inserted) {
          const sel = window.getSelection();
          if (sel && sel.rangeCount > 0) {
            const range = sel.getRangeAt(0);
            range.deleteContents();
            const textNode = document.createTextNode(upper);
            range.insertNode(textNode);
            range.setStartAfter(textNode);
            range.setEndAfter(textNode);
            sel.removeAllRanges();
            sel.addRange(range);
          }
        }
        handleInput();
        return;
      }
    }

    // ------------------------------------------------------------------
    // 1. Column Break: Ctrl + Shift + Enter / Cmd + Shift + Enter
    // Inserts a column break that breaks content into the next column (or next page)
    // ------------------------------------------------------------------
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && e.shiftKey) {
      e.preventDefault();
      consecutiveEnterRef.current = false;
      insertColumnBreak();
      return;
    }

    // ------------------------------------------------------------------
    // 2. Manual Page Break: Ctrl + Enter / Cmd + Enter
    // Intentionally splits content at cursor and creates a new page immediately
    // ------------------------------------------------------------------
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.shiftKey) {
      e.preventDefault();
      consecutiveEnterRef.current = false;
      handleManualPageBreak();
      return;
    }

    // ------------------------------------------------------------------
    // 3. Line Break (Soft Break): Shift + Enter
    // Inserts a soft break (<br>) within current paragraph block
    // ------------------------------------------------------------------
    if (e.key === "Enter" && e.shiftKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      insertLineBreak();
      return;
    }

    // ------------------------------------------------------------------
    // 4. Enter Key Handling:
    // Ctrl+Enter or Cmd+Enter -> Manual Page Break
    // Normal Enter -> Native paragraph creation on current page, check overflow
    // ------------------------------------------------------------------
    if (e.key === "Enter" && !e.shiftKey) {
      if (e.ctrlKey || e.metaKey) {
        // Ctrl+Enter or Cmd+Enter: Manual Page Break
        e.preventDefault();
        insertPageBreak();
        return;
      }

      const sel = window.getSelection();
      const node = sel?.anchorNode;
      const el = node?.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node?.parentElement;
      const cell = el?.closest("td, th") as HTMLTableCellElement | null;
      if (cell) {
        // Normal Enter in table cell: keep typing inside the cell without pagination
        return;
      }

      const headingBeforeEnter = findClosestHeadingBlock(node, container);

      // Normal Enter: Browser creates a new paragraph on current page
      // Check for content overflow after the DOM has updated
      setTimeout(() => {
        handleHeadingEnterCleanup(headingBeforeEnter, container);
        checkAndPaginateOverflow();
      }, 50);
      return;
    }

    // ------------------------------------------------------------------
    // 3. Tab key inside table cell: navigate to next cell, or add row on last cell
    // ------------------------------------------------------------------
    if (e.key === "Tab") {
      const sel = window.getSelection();
      const node = sel?.anchorNode;
      const el = node?.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node?.parentElement;
      const currentCell = el?.closest("td, th") as HTMLTableCellElement | null;

      if (currentCell) {
        e.preventDefault();
        const table = currentCell.closest("table");
        if (table) {
          const allCells = Array.from(table.querySelectorAll("td, th")) as HTMLTableCellElement[];
          const currentIndex = allCells.indexOf(currentCell);

          if (e.shiftKey) {
            if (currentIndex > 0) {
              focusTableCell(allCells[currentIndex - 1]);
            }
          } else {
            if (currentIndex < allCells.length - 1) {
              focusTableCell(allCells[currentIndex + 1]);
            } else {
              // Last cell: Append a new row to the table (MS Word standard behavior)
              const lastRow = table.rows[table.rows.length - 1];
              if (lastRow) {
                const newRow = lastRow.cloneNode(true) as HTMLTableRowElement;
                Array.from(newRow.cells).forEach((c) => {
                  c.innerHTML = "<p><br></p>";
                  c.style.height = "auto";
                });
                lastRow.parentElement?.appendChild(newRow);
                const firstNewCell = newRow.cells[0];
                if (firstNewCell) {
                  focusTableCell(firstNewCell);
                }
                handleInput();
              }
            }
          }
          return;
        }
      }
    }

    // ------------------------------------------------------------------
    // 4. Backspace inside Heading 1-9 or at start of page (Page N > 1)
    // ------------------------------------------------------------------
    if (e.key === "Backspace") {
      if (!showMarkup && handleHeadingKeyboardDeletion(e, container)) {
        handleInput();
        return;
      }
      handleBackspaceKey(e);
      return;
    }

    // ------------------------------------------------------------------
    // 5. Delete inside Heading 1-9 or at end of page (Page N < totalPages - 1)
    // ------------------------------------------------------------------
    if (e.key === "Delete") {
      if (!showMarkup && handleHeadingKeyboardDeletion(e, container)) {
        handleInput();
        return;
      }
      handleDeleteKey(e);
      return;
    }
  };

  // ------------------------------------------------------------------------
  // Manual Page Break (Ctrl + Enter)
  // ------------------------------------------------------------------------
  const handleManualPageBreak = () => {
    insertPageBreak();
  };

  // ------------------------------------------------------------------------
  // Backspace at Beginning of Page
  // ------------------------------------------------------------------------
  const handleBackspaceKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const container = localEditorRef.current;
    if (!container) return;

    if (pageIndex <= 0) return; // Only applies to Page 2, Page 3, etc.

    const isAtStart = isCursorAtStart(container);
    if (!isAtStart) return;

    const text = container.textContent?.trim() || "";
    const hasMedia = container.querySelector("table, img, video, iframe");

    if (text === "" && !hasMedia) {
      // Empty page: delete this page and return to previous page
      e.preventDefault();
      const prevPageId = allPages[pageIndex - 1].id;
      onRemovePage(pageId);
      setTimeout(() => {
        onSetActivePage(prevPageId);
        focusPage(prevPageId, "end");
      }, 50);
      return;
    }

    // Non-empty page with cursor at beginning:
    // Merge first child into previous page's content
    e.preventDefault();
    const prevPageId = allPages[pageIndex - 1].id;
    const prevHtml = (livePageHtmlRef?.current?.[prevPageId] ?? pageHtmlMap[prevPageId]) || "";
    const children = Array.from(container.children) as HTMLElement[];
    const firstChild = children[0];

    if (firstChild) {
      const childHtml = firstChild.outerHTML;
      firstChild.remove();
      const remainingHtml = cleanChartMountsForHtml(container.innerHTML.trim());

      const mergedPrevHtml = prevHtml + childHtml;
      onSetPageHtml(prevPageId, mergedPrevHtml);

      if (!remainingHtml || remainingHtml === "<p><br></p>" || remainingHtml === "<p><br/></p>" || remainingHtml === "<p></p>") {
        onRemovePage(pageId);
      } else {
        lastHtmlRef.current = remainingHtml;
        onChange(remainingHtml);
      }

      onSetActivePage(prevPageId);
      focusPage(prevPageId, "end");
    } else {
      onSetActivePage(prevPageId);
      focusPage(prevPageId, "end");
    }
  };

  // ------------------------------------------------------------------------
  // Delete at End of Page
  // ------------------------------------------------------------------------
  const handleDeleteKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const container = localEditorRef.current;
    if (!container) return;

    if (pageIndex >= allPages.length - 1) return; // Only if next page exists

    const isAtEnd = isCursorAtEnd(container);
    if (!isAtEnd) return;

    const nextPage = allPages[pageIndex + 1];
    if (!nextPage) return;

    const nextHtml = (livePageHtmlRef?.current?.[nextPage.id] ?? pageHtmlMap[nextPage.id]) || "";
    const tempDiv = document.createElement("div");
    tempDiv.innerHTML = nextHtml;

    const nextChildren = Array.from(tempDiv.children) as HTMLElement[];
    if (nextChildren.length === 0 || tempDiv.textContent?.trim() === "") {
      // Next page is empty: remove next page
      e.preventDefault();
      onRemovePage(nextPage.id);
      return;
    }

    // Pull first child of next page to the end of current page
    e.preventDefault();
    const pulledChild = nextChildren[0];
    pulledChild.remove();
    container.appendChild(pulledChild);
    updateHeadingNumbers(container);

    const updatedCurrentHtml = cleanChartMountsForHtml(container.innerHTML.trim());
    lastHtmlRef.current = updatedCurrentHtml;
    onChange(updatedCurrentHtml);

    const remainingNextHtml = cleanChartMountsForHtml(tempDiv.innerHTML.trim());
    if (!remainingNextHtml || remainingNextHtml === "<p><br></p>" || remainingNextHtml === "<p><br/></p>" || remainingNextHtml === "<p></p>") {
      onRemovePage(nextPage.id);
    } else {
      onSetPageHtml(nextPage.id, remainingNextHtml);
    }
  };

  const handleInput = () => {
    consecutiveEnterRef.current = false;
    const element = localEditorRef.current;
    if (!element) return;

    element.querySelectorAll("ul[data-custom-bullet]").forEach((ul) => {
      const bulletChar = ul.getAttribute("data-custom-bullet") || "•";
      ul.querySelectorAll(":scope > li").forEach((li) => {
        if (!li.getAttribute("data-custom-bullet")) {
          li.setAttribute("data-custom-bullet", bulletChar);
          (li as HTMLElement).style.listStyleType = "none";
        }
      });
    });

    const currentHtml = cleanChartMountsForHtml(element.innerHTML);
    lastHtmlRef.current = currentHtml;
    onChange(currentHtml);
    recordSnapshot(pageId, currentHtml, getCaretCharacterOffsetWithin(element));

    // Always schedule a post-input pagination check. Measuring only when the
    // current scrollHeight appears too large can miss overflow caused by a
    // newly-created paragraph, font metrics, or a layout update that has not
    // completed yet. The check itself exits quickly when content fits.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        checkAndPaginateOverflow();
        pullContentFromNextPage();
      });
    });
  };

  const handleFocus = () => {
    onActivate();
    consecutiveEnterRef.current = false;

    if (editorRef) {
      (
        editorRef as React.MutableRefObject<HTMLDivElement | null>
      ).current = localEditorRef.current;
    }
  };

  // ------------------------------------------------------------------------
  // Word-style Click-to-Position-Cursor (Click & Type)
  // Ensures clicking anywhere on the page moves the text caret '|' to that position
  // ------------------------------------------------------------------------
  const handlePageMouseDown = (e: React.MouseEvent<HTMLElement>) => {
    if (e.defaultPrevented) return;
    if (isHeaderFooterActive) return;

    // Do not interfere if click is inside header/footer or editor ui controls
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.closest("[data-hf-container]") ||
        target.closest("[data-editor-ui]") ||
        target.closest("button") ||
        target.closest("table") ||
        target.closest("[data-table-control]"))
    ) {
      return;
    }

    onActivate();
    consecutiveEnterRef.current = false;

    const container = localEditorRef.current;
    if (!container || !editable) return;

    // Ensure the container has at least one paragraph if completely empty
    if (!container.firstElementChild) {
      container.innerHTML = "<p><br></p>";
      lastHtmlRef.current = container.innerHTML;
      onChange(container.innerHTML);
    }

    const children = Array.from(container.children) as HTMLElement[];
    if (children.length === 0) return;
    const firstChild = children[0];
    const lastChild = children[children.length - 1];
    const lastEditableChild =
      lastChild?.classList.contains("page-break") && children.length > 1
        ? children[children.length - 2]
        : lastChild;

    // 1. If clicking directly on an existing text element / child of container (not the container background):
    if (target && target !== container && container.contains(target)) {
      // If clicking left of an inline/floated figure that begins a paragraph, place caret cleanly before it
      const block = target.closest("p, h1, h2, h3, h4, h5, h6, li, blockquote") as HTMLElement | null;
      if (
        block &&
        !target.closest("figure") &&
        block.firstElementChild?.matches("figure[contenteditable='false']")
      ) {
        const firstFig = block.firstElementChild as HTMLElement;
        const figRect = firstFig.getBoundingClientRect();
        if (
          e.clientX <= figRect.left + 4 &&
          e.clientY >= figRect.top - 4 &&
          e.clientY <= figRect.bottom + 4
        ) {
          e.preventDefault();
          container.focus();
          const sel = window.getSelection();
          if (sel) {
            const range = document.createRange();
            range.setStartBefore(firstFig);
            range.collapse(true);
            sel.removeAllRanges();
            sel.addRange(range);
          }
          return;
        }
      }
      // Let browser native text placement and selection work naturally!
      return;
    }

    // 2. User clicked in empty space on the page (container whitespace, margins, or section)

    // Case A: Clicking above the first paragraph (in top margin / spacing below header):
    if (firstChild && e.clientY < firstChild.getBoundingClientRect().top) {
      e.preventDefault();
      container.focus();
      const sel = window.getSelection();
      if (sel) {
        const range = document.createRange();
        range.selectNodeContents(firstChild);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      return;
    }

    const referenceChild = lastEditableChild || lastChild;
    const lastChildRect = referenceChild.getBoundingClientRect();

    // Case B: Clicking below the last paragraph on the page (Word-style Click-to-Position Cursor)
    if (e.clientY > lastChildRect.bottom + 6) {
      e.preventDefault();
      container.focus();

      // Position cursor at the end of the content on this page without injecting unwanted blank paragraphs
      const sel = window.getSelection();
      if (sel) {
        const range = document.createRange();
        range.selectNodeContents(referenceChild);
        range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      return;
    }

    // Case C: Clicking alongside an existing child (e.g. in the left/right page margins or paragraph gap)
    let targetChild = children.find((child) => {
      const rect = child.getBoundingClientRect();
      return e.clientY >= rect.top && e.clientY <= rect.bottom;
    });

    if (!targetChild && children.length > 0) {
      let minDistance = Infinity;
      for (const child of children) {
        const rect = child.getBoundingClientRect();
        const dist = Math.min(
          Math.abs(e.clientY - rect.top),
          Math.abs(e.clientY - rect.bottom)
        );
        if (dist < minDistance) {
          minDistance = dist;
          targetChild = child;
        }
      }
    }

    if (targetChild) {
      e.preventDefault();
      container.focus();
      const sel = window.getSelection();
      if (sel) {
        const range = document.createRange();
        const rect = targetChild.getBoundingClientRect();
        if (targetChild.getAttribute("contenteditable") === "false") {
          if (e.clientX < rect.left + rect.width / 2) {
            range.setStartBefore(targetChild);
          } else {
            range.setStartAfter(targetChild);
          }
          range.collapse(true);
        } else {
          range.selectNodeContents(targetChild);
          range.collapse(e.clientX < rect.left + rect.width / 2);
        }
        sel.removeAllRanges();
        sel.addRange(range);
      }
      return;
    }

    if (!container.contains(document.activeElement)) {
      container.focus();
    }
  };

  const extractCleanTitle = (src?: string, fileName?: string): string => {
    if (fileName && fileName.trim() && fileName !== "Online Picture") {
      return fileName.replace(/\.[^/.]+$/, "").replace(/[-_]/g, " ");
    }
    if (src && !src.startsWith("data:")) {
      try {
        const match = src.match(/\/([^/?#]+?)(?:\.[a-zA-Z0-9]+)?(?:\?|#|$)/);
        if (match && match[1]) {
          const decoded = decodeURIComponent(match[1]).replace(/[-_]/g, " ");
          if (decoded.length > 1 && !/^[0-9a-f]{20,}$/i.test(decoded)) {
            return decoded;
          }
        }
      } catch {
        // ignore
      }
    }
    return fileName || "Picture";
  };

  const handlePageDrop = (e: React.DragEvent<HTMLElement>) => {
    const files = e.dataTransfer.files;
    if (files && files.length > 0) {
      const file = files[0];
      if (file.type.startsWith("image/")) {
        e.preventDefault();
        e.stopPropagation();

        const reader = new FileReader();
        reader.onload = () => {
          const src = reader.result as string;
          if (src) {
            window.dispatchEvent(
              new CustomEvent("pf-insert-picture", {
                detail: {
                  src,
                  name: extractCleanTitle(src, file.name),
                  mode: "withTitle",
                },
              })
            );
          }
        };
        reader.readAsDataURL(file);
        return;
      }
    }

    let uri = e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain");
    const htmlData = e.dataTransfer.getData("text/html");

    if (!uri && htmlData) {
      const match = htmlData.match(/src=["'](https?:\/\/[^"']+|data:image\/[^"']+)["']/i);
      if (match) {
        uri = match[1];
      }
    }

    if (uri && (uri.startsWith("http://") || uri.startsWith("https://") || uri.startsWith("data:image/"))) {
      e.preventDefault();
      e.stopPropagation();
      window.dispatchEvent(
        new CustomEvent("pf-insert-picture", {
          detail: {
            src: uri,
            name: extractCleanTitle(uri),
            mode: "withTitle",
          },
        })
      );
    }
  };

  const handlePagePaste = (e: React.ClipboardEvent<HTMLElement>) => {
    const clipboardData = e.clipboardData;
    if (!clipboardData) return;

    const items = Array.from(clipboardData.items || []);
    let imageFile: File | null = null;

    const imageItem = items.find((item) => item.type.startsWith("image/"));
    if (imageItem) {
      imageFile = imageItem.getAsFile();
    } else if (clipboardData.files && clipboardData.files.length > 0) {
      const file = clipboardData.files[0];
      if (file.type.startsWith("image/")) {
        imageFile = file;
      }
    }

    if (imageFile) {
      e.preventDefault();
      e.stopPropagation();
      const reader = new FileReader();
      reader.onload = () => {
        const src = reader.result as string;
        if (src) {
          window.dispatchEvent(
            new CustomEvent("pf-insert-picture", {
              detail: {
                src,
                name: extractCleanTitle(src, imageFile!.name || "Pasted Image"),
                mode: "withTitle",
              },
            })
          );
        }
      };
      reader.readAsDataURL(imageFile);
      return;
    }

    const pastedText = clipboardData.getData("text/plain")?.trim();
    if (
      pastedText &&
      (pastedText.startsWith("http://") ||
        pastedText.startsWith("https://") ||
        pastedText.startsWith("data:image/")) &&
      (/\.(png|jpe?g|gif|webp|svg)(\?.*)?$/i.test(pastedText) ||
        pastedText.includes("google.com/images") ||
        pastedText.includes("gstatic.com/images") ||
        pastedText.includes("images.unsplash.com"))
    ) {
      e.preventDefault();
      e.stopPropagation();
      window.dispatchEvent(
        new CustomEvent("pf-insert-picture", {
          detail: {
            src: pastedText,
            name: extractCleanTitle(pastedText),
            mode: "withTitle",
          },
        })
      );
    }
  };

  return (
    <div
      data-page-wrapper={pageId}
      className="relative flex justify-center shrink-0 print:contents"
      style={{
        width: `${scaledPageWidth}px`,
        height: isEditingChartOnThisPage ? "auto" : (isWeb ? "auto" : `${scaledPageHeight}px`),
      }}
    >
      <section
        ref={pageSectionRef}
        data-page-id={pageId}
        onMouseDown={handlePageMouseDown}
        onPaste={handlePagePaste}
        onDragOver={(e) => {
          if (
            e.dataTransfer.types.includes("Files") ||
            e.dataTransfer.types.includes("text/uri-list") ||
            e.dataTransfer.types.includes("text/plain") ||
            e.dataTransfer.types.includes("text/html")
          ) {
            e.preventDefault();
          }
        }}
        onDrop={handlePageDrop}
        onClick={(e) => {
          if (!isRead && !isDraft && isHeaderFooterActive && !(e.target as HTMLElement).closest('[data-hf-container]')) {
            e.stopPropagation();
            exitHeaderFooterMode();
            setTimeout(() => {
              localEditorRef.current?.focus();
            }, 50);
          }
        }}
        onDoubleClick={(e) => {
          if (!isRead && !isDraft && isHeaderFooterActive && !(e.target as HTMLElement).closest('[data-hf-container]')) {
            e.stopPropagation();
            exitHeaderFooterMode();
            setTimeout(() => {
              localEditorRef.current?.focus();
            }, 50);
          }
        }}
        className={`
          relative
          overflow-visible
          shrink-0
          cursor-text
          box-border
          ring-1
          ${isWeb || isDraft
            ? "shadow-xs ring-[#CBD5E1] dark:ring-[#294564]"
            : "shadow-[0_2px_10px_rgba(15,23,42,0.08)] ring-[#CBD5E1] dark:ring-[#294564] dark:shadow-[0_4px_24px_rgba(0,0,0,0.45)]"
          }
        `}
        style={{
          display: "flex",
          flexDirection: "column",
          width: `${pageWidth}px`,
          minWidth: `${pageWidth}px`,
          minHeight: `${pageHeight}px`,
          height: isEditingChartOnThisPage ? "auto" : (isWeb ? "auto" : `${pageHeight}px`),
          maxHeight: isEditingChartOnThisPage ? undefined : (isWeb ? "none" : `${pageHeight}px`),
          transform: `scale(${zoom / 100})`,
          transformOrigin: "top center",
          backgroundColor: section?.pageColor || "#ffffff",
        }}
      >
        {/* WORD-STYLE PAGE BORDER OVERLAY */}
        {!isDraft && (() => {
          if (!pageBorders || pageBorders.setting === "none" || pageBorders.style === "none") {
            return null;
          }

          const {
            setting = "box",
            lineStyle,
            style,
            color = "#000000",
            width = 2,
            top = true,
            bottom = true,
            left = true,
            right = true,
            distance,
          } = pageBorders;

          if (!top && !bottom && !left && !right) {
            return null;
          }

          const effectiveLineStyle =
            lineStyle ||
            (style === "dashed"
              ? "dashed"
              : style === "dotted"
                ? "dotted"
                : style === "double"
                  ? "double"
                  : style === "dash-dot"
                    ? "dash-dot"
                    : style === "thick-solid"
                      ? "thick-solid"
                      : "solid");

          const effectiveBorderWidth =
            effectiveLineStyle === "thick-solid"
              ? Math.max(4, width * 1.5)
              : effectiveLineStyle === "double"
                ? Math.max(3, width)
                : width;

          const effectiveBorderType =
            setting === "3d"
              ? "inset"
              : effectiveLineStyle === "dash-dot"
                ? "dashed"
                : effectiveLineStyle === "thick-solid"
                  ? "solid"
                  : effectiveLineStyle;

          const borderVal = `${effectiveBorderWidth}px ${effectiveBorderType} ${color}`;

          const distTop = distance?.top ?? 24;
          const distBottom = distance?.bottom ?? 24;
          const distLeft = distance?.left ?? 24;
          const distRight = distance?.right ?? 24;

          const borderOverlayStyles: React.CSSProperties = {
            position: "absolute",
            top: `${distTop}px`,
            bottom: `${distBottom}px`,
            left: `${distLeft}px`,
            right: `${distRight}px`,
            pointerEvents: "none",
            zIndex: 15,
            boxSizing: "border-box",
            borderTop: top ? borderVal : "none",
            borderBottom: bottom ? borderVal : "none",
            borderLeft: left ? borderVal : "none",
            borderRight: right ? borderVal : "none",
          };

          if (setting === "shadow") {
            borderOverlayStyles.filter = `drop-shadow(4px 4px 0px ${color || "#000000"})`;
          }

          return (
            <div
              data-page-border="true"
              className="pointer-events-none absolute z-15 select-none"
              style={borderOverlayStyles}
            />
          );
        })()}

        {/* WATERMARK OVERLAY */}
        {!isDraft && section?.watermark?.text && (
          <div
            data-watermark="text"
            className="pointer-events-none absolute inset-0 z-0 flex items-center justify-center select-none overflow-hidden"
            style={{ opacity: section.watermark.opacity ?? 0.12 }}
          >
            <span
              className="font-bold uppercase tracking-wider"
              style={{
                fontSize:
                  section.watermark.fontSize === "auto" || !section.watermark.fontSize
                    ? isLandscape
                      ? "80px"
                      : "64px"
                    : `${section.watermark.fontSize}px`,
                fontFamily: section.watermark.font || "inherit",
                transform: `rotate(${section.watermark.rotation === "horizontal"
                  ? 0
                  : typeof section.watermark.rotation === "number"
                    ? section.watermark.rotation
                    : -35
                  }deg)`,
                color:
                  section.watermark.color ||
                  (isDocumentSurfaceDark ? "#e2e8f0" : "#64748b"),
              }}
            >
              {section.watermark.text}
            </span>
          </div>
        )}
        {!isDraft && section?.watermark?.image && (
          <div
            data-watermark="image"
            className="pointer-events-none absolute inset-0 z-0 flex items-center justify-center select-none overflow-hidden p-12"
            style={{ opacity: section.watermark.opacity ?? 0.15 }}
          >
            <img
              src={section.watermark.image}
              alt="Watermark"
              className="max-h-full max-w-full object-contain"
              style={{
                transform: `rotate(${typeof section.watermark.rotation === "number"
                  ? section.watermark.rotation
                  : section.watermark.rotation === "horizontal"
                    ? 0
                    : -45
                  }deg) scale(${section.watermark.scale === "auto" || !section.watermark.scale
                    ? 1
                    : Number(section.watermark.scale) / 100
                  })`,
              }}
            />
          </div>
        )}

        {/* PAGE NUMBER BADGE */}
        <div
          className="
          absolute
          -left-12
          top-2
          select-none
          text-10px
          text-muted-foreground
        "
        >
          {pageNumber}
        </div>

        {/* DOCUMENT HEADER */}
        {!isDraft && !isImportedPdfPage && (
          <div
            data-hf-container="header"
            data-page-id={pageId}
            onMouseDown={(e) => {
              e.stopPropagation();
            }}
            onClick={(e) => {
              if (isHeaderFooterActive && activeHFType === "header") return;
              e.stopPropagation();
              enterHeaderFooterMode("header", section?.id, pageId);
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              enterHeaderFooterMode("header", section?.id, pageId);
            }}
            className={`
          relative
          box-border
          text-10px
          text-muted-foreground
          transition-all
          ${!isHeaderFooterActive ? "select-none" : "select-text"}
          ${isHeaderFooterActive
                ? "border-b border-dashed border-brand bg-primary/20 ring-1 ring-navy-300/40 dark:border-primary dark:bg-navy-950/20"
                : "border-b border-transparent hover:border-muted hover:bg-primary/15 cursor-pointer dark:hover:border-muted"
              }
        `}
            style={{
              flexShrink: 0,
              fontFamily: EDITOR_TYPOGRAPHY.fontFamilyCss,
              paddingLeft: `${marginL}px`,
              paddingRight: `${marginR}px`,
              paddingTop: `${headerPaddingTop}px`,
              paddingBottom: `${headerPaddingBottom}px`,
              height: `${headerHeight}px`,
              minHeight: `${headerHeight}px`,
              maxHeight: isHeaderFooterActive ? undefined : `${headerHeight}px`,
              boxSizing: "border-box",
              overflow: isHeaderFooterActive ? "visible" : "hidden",
              zIndex: 10,
              userSelect: isHeaderFooterActive ? "text" : "none",
              WebkitUserSelect: isHeaderFooterActive ? "text" : "none",
            }}
          >
            {/* Editor-only Header Section Label */}
            {isHeaderFooterActive && (
              <div
                data-editor-ui="true"
                className="absolute -top-3 left-4 px-2 py-0.5 bg-brand text-primary-foreground text-9px font-bold uppercase tracking-wider rounded shadow-xs print:hidden select-none pointer-events-none z-20 flex items-center gap-1.5"
              >
                <span>{headerLabel}</span>
                {isLinked && (
                  <span className="opacity-80 font-normal text-8px">(Same as Previous)</span>
                )}
              </div>
            )}

            <div className="flex items-center justify-between w-full h-full">
              {Boolean(section?.showPageNumbers) && pageNumberPosition === "header" ? (
                <>
                  {pageNumberAlignment === "left" ? (
                    <>
                      <div className="font-semibold text-secondary-foreground dark:text-muted-foreground mr-3 shrink-0">
                        {renderPageNumberContent(pageNumber, totalPages, pageNumberFormat, pageNumberStyle || section?.pageNumberStyle)}
                      </div>
                      {isHeaderFooterActive ? (
                        <div
                          ref={headerContentRef}
                          data-page-id={pageId}
                          data-hf-type="header"
                          contentEditable
                          suppressContentEditableWarning
                          onFocus={() => setActiveHFType("header")}
                          onKeyDown={handleHFKeyDown}
                          onInput={(e) => {
                            isEditingHeaderRef.current = true;
                            handleHeaderUpdate(e.currentTarget.innerText, e.currentTarget.innerHTML);
                            setTimeout(() => { isEditingHeaderRef.current = false; }, 300);
                          }}
                          className="w-full min-h-5.5 outline-none text-10px cursor-text select-text"
                        />
                      ) : effectiveHeaderHtml ? (
                        <div className="w-full" dangerouslySetInnerHTML={{ __html: displayHeaderHtml }} />
                      ) : (
                        <span>{effectiveHeaderText}</span>
                      )}
                    </>
                  ) : pageNumberAlignment === "center" ? (
                    <>
                      {isHeaderFooterActive ? (
                        <div
                          ref={headerContentRef}
                          data-page-id={pageId}
                          data-hf-type="header"
                          contentEditable
                          suppressContentEditableWarning
                          onFocus={() => setActiveHFType("header")}
                          onKeyDown={handleHFKeyDown}
                          onInput={(e) => {
                            isEditingHeaderRef.current = true;
                            handleHeaderUpdate(e.currentTarget.innerText, e.currentTarget.innerHTML);
                            setTimeout(() => { isEditingHeaderRef.current = false; }, 300);
                          }}
                          className="w-full min-h-5.5 outline-none text-10px cursor-text select-text"
                        />
                      ) : effectiveHeaderHtml ? (
                        <div className="w-full" dangerouslySetInnerHTML={{ __html: displayHeaderHtml }} />
                      ) : (
                        <span>{effectiveHeaderText}</span>
                      )}
                      <div className="font-semibold text-secondary-foreground dark:text-muted-foreground absolute left-1/2 -translate-x-1/2">
                        {renderPageNumberContent(pageNumber, totalPages, pageNumberFormat, pageNumberStyle || section?.pageNumberStyle)}
                      </div>
                      <span />
                    </>
                  ) : (
                    <>
                      {isHeaderFooterActive ? (
                        <div
                          ref={headerContentRef}
                          data-page-id={pageId}
                          data-hf-type="header"
                          contentEditable
                          suppressContentEditableWarning
                          onFocus={() => setActiveHFType("header")}
                          onKeyDown={handleHFKeyDown}
                          onInput={(e) => {
                            isEditingHeaderRef.current = true;
                            handleHeaderUpdate(e.currentTarget.innerText, e.currentTarget.innerHTML);
                            setTimeout(() => { isEditingHeaderRef.current = false; }, 300);
                          }}
                          className="w-full min-h-5.5 outline-none text-10px cursor-text select-text"
                        />
                      ) : effectiveHeaderHtml ? (
                        <div className="w-full" dangerouslySetInnerHTML={{ __html: displayHeaderHtml }} />
                      ) : (
                        <span>{effectiveHeaderText}</span>
                      )}
                      <div className="font-semibold text-secondary-foreground dark:text-muted-foreground ml-3 shrink-0">
                        {renderPageNumberContent(pageNumber, totalPages, pageNumberFormat, pageNumberStyle || section?.pageNumberStyle)}
                      </div>
                    </>
                  )}
                </>
              ) : (
                isHeaderFooterActive ? (
                  <div
                    ref={headerContentRef}
                    data-page-id={pageId}
                    data-hf-type="header"
                    contentEditable
                    suppressContentEditableWarning
                    onFocus={() => setActiveHFType("header")}
                    onKeyDown={handleHFKeyDown}
                    onInput={(e) => {
                      isEditingHeaderRef.current = true;
                      handleHeaderUpdate(e.currentTarget.innerText, e.currentTarget.innerHTML);
                      setTimeout(() => { isEditingHeaderRef.current = false; }, 300);
                    }}
                    className="w-full min-h-5.5 outline-none text-10px cursor-text select-text"
                  />
                ) : effectiveHeaderHtml ? (
                  <div className="w-full" dangerouslySetInnerHTML={{ __html: displayHeaderHtml }} />
                ) : (
                  <span>{effectiveHeaderText}</span>
                )
              )}
            </div>
          </div>
        )}

        {/* EDITABLE DOCUMENT WRITING AREA (Dynamically calculated based on paper dimensions & margins) */}
        <div
          ref={(element) => {
            localEditorRef.current = element;

            if (active && element) {
              (
                editorRef as React.MutableRefObject<HTMLDivElement | null>
              ).current = element;
            }
          }}
          data-page-id={pageId}
          data-editor-page={pageId}
          data-show-markup={showMarkup ? "true" : "false"}
          contentEditable={editable && !isHeaderFooterActive}
          suppressContentEditableWarning
          onFocus={handleFocus}
          onInput={handleInput}
          onKeyDown={handleKeyDown}
          onMouseDown={handlePageMouseDown}
          onPaste={handlePagePaste}
          onPointerDown={(e) => {
            if (isHeaderFooterActive) return;
            const clickedTable = (e.target as HTMLElement).closest("table");
            if (clickedTable) {
              onSetActiveTable(clickedTable);
              onActivate();
            }
          }}
          style={{
            position: "relative",
            isolation: "isolate",
            flex: isWeb || isDraft || isEditingChartOnThisPage ? "1 0 auto" : "0 0 auto",
            zIndex: isHeaderFooterActive ? 0 : 12,
            minHeight: `${contentHeight}px`,
            height: "auto",
            fontFamily: EDITOR_TYPOGRAPHY.fontFamilyCss,
            fontSize: `${EDITOR_TYPOGRAPHY.bodyFontSizePx}px`,
            lineHeight: String(EDITOR_TYPOGRAPHY.bodyLineHeight),
            paddingTop: `${bodyPaddingTop}px`,
            paddingBottom: `${bodyPaddingBottom}px`,
            paddingLeft: `${marginL}px`,
            paddingRight: `${marginR}px`,
            opacity: isHeaderFooterActive ? (showDocumentText ? 0.35 : 0) : 1,
            pointerEvents: isHeaderFooterActive ? "none" : "auto",
            userSelect: isHeaderFooterActive ? "none" : "text",
            transition: "opacity 0.2s ease",
            ...(effectiveColumns.count > 1
              ? {
                columnCount: effectiveColumns.count,
                columnGap: `${effectiveColumns.gap ?? 32}px`,
                // "balance" spreads content evenly across all columns. With "auto" and an
                // indefinite height the browser dumps everything into the first column
                // (leaving the rest empty) and the block runs off the page.
                columnFill: "balance",
                WebkitColumnFill: "balance",
              }
              : {}),
          }}
          className={`
          overflow-visible
          box-border
          outline-none
          cursor-text
          text-sm
          leading-[1.35]
          text-black dark:text-white

          [&_p]:mt-0
          [&_p]:mb-2
          [&_p]:leading-[1.35]
          [&_span]:leading-[inherit]
          [&_div]:leading-[inherit]
          [&_>_*:first-child]:mt-0
          [&_p:first-child]:mt-0
          [&_p]:break-inside-avoid-column
          [&_p]:[overflow-wrap:anywhere]
          [&_li]:[overflow-wrap:anywhere]
          [&_pre]:whitespace-pre-wrap
          [&_pre]:[overflow-wrap:anywhere]
          [&_code]:[overflow-wrap:anywhere]
          [&_table]:break-inside-avoid-column
          [&_h1]:break-after-avoid
          [&_h2]:break-after-avoid
          [&_h3]:break-after-avoid

          [&_h1]:mb-3
          [&_h1]:mt-5
          [&_h1]:text-2xl
          [&_h1]:font-bold
          [&_h1]:leading-tight

          [&_h2]:mb-2.5
          [&_h2]:mt-4
          [&_h2]:text-xl
          [&_h2]:font-semibold
          [&_h2]:leading-[1.35]

          [&_h3]:mb-2
          [&_h3]:mt-3
          [&_h3]:text-lg
          [&_h3]:font-semibold
          [&_h3]:leading-[1.35]

          [&_ul]:my-2
          [&_ul]:list-disc
          [&_ul]:pl-6

          [&_ol]:my-2
          [&_ol]:list-decimal
          [&_ol]:pl-6

          [&_table]:my-3
          [&_table]:box-border
          [&_table]:border-collapse
          [&_table]:table-fixed
          [&_table]:max-w-full

          [&_td]:border
          [&_td]:border-border
          [&_td]:px-2.5
          [&_td]:py-1.5
          [&_td]:text-left
          [&_td]:align-top
          [&_td]:min-w-0
          [&_td]:box-border
          [&_td]:overflow-hidden
          [&_td]:break-words
          [&_td]:[overflow-wrap:anywhere]
          [&_td]:[word-break:break-word]
          [&_td]:whitespace-normal
          [&_td_p]:my-0
          [&_td_p]:min-w-0
          [&_td_p]:[overflow-wrap:anywhere]
          [&_td_p]:[word-break:break-word]

          [&_th]:border
          [&_th]:border-border
          [&_th]:px-2.5
          [&_th]:py-1.5
          [&_th]:text-left
          [&_th]:align-top
          [&_th]:font-semibold
          [&_th]:min-w-0
          [&_th]:box-border
          [&_th]:overflow-hidden
          [&_th]:break-words
          [&_th]:[overflow-wrap:anywhere]
          [&_th]:[word-break:break-word]
          [&_th_p]:my-0
          [&_th_p]:min-w-0
          [&_th_p]:[overflow-wrap:anywhere]
          [&_th_p]:[word-break:break-word]
        `}
        />

        {/* WORD-STYLE TABLE MOVE & RESIZE OVERLAY (Editor UI only, not in saved document) */}
        {editable && activeTable && localEditorRef.current && localEditorRef.current.contains(activeTable) && (
          <TableControlsOverlay
            table={activeTable}
            container={localEditorRef.current}
            zoom={zoom}
            onUpdate={() => {
              if (localEditorRef.current) {
                const updatedHtml = cleanChartMountsForHtml(localEditorRef.current.innerHTML);
                lastHtmlRef.current = updatedHtml;
                onChange(updatedHtml);
              }
            }}
            onActivateTable={onSetActiveTable}
            onDeactivateTable={() => onSetActiveTable(null)}
          />
        )}

        {/* DOCUMENT FOOTER */}
        {!isDraft && !isImportedPdfPage && (
          <div
            data-hf-container="footer"
            data-page-id={pageId}
            onMouseDown={(e) => {
              e.stopPropagation();
            }}
            onClick={(e) => {
              if (isHeaderFooterActive && activeHFType === "footer") return;
              e.stopPropagation();
              enterHeaderFooterMode("footer", section?.id, pageId);
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              enterHeaderFooterMode("footer", section?.id, pageId);
            }}
            className={`
          relative
          box-border
          text-10px
          text-muted-foreground
          transition-all
          ${!isHeaderFooterActive ? "select-none" : "select-text"}
          ${isHeaderFooterActive
                ? "border-t border-dashed border-brand bg-primary/20 ring-1 ring-navy-300/40 dark:border-primary dark:bg-navy-950/20"
                : "border-t border-transparent hover:border-muted hover:bg-primary/15 cursor-pointer dark:hover:border-muted"
              }
        `}
            style={{
              flexShrink: 0,
              marginTop: "auto",
              fontFamily: EDITOR_TYPOGRAPHY.fontFamilyCss,
              paddingLeft: `${marginL}px`,
              paddingRight: `${marginR}px`,
              paddingTop: `${footerPaddingTop}px`,
              paddingBottom: `${footerPaddingBottom}px`,
              height: `${footerHeight}px`,
              minHeight: `${footerHeight}px`,
              maxHeight: isHeaderFooterActive ? undefined : `${footerHeight}px`,
              boxSizing: "border-box",
              overflow: isHeaderFooterActive ? "visible" : "hidden",
              zIndex: 10,
              userSelect: isHeaderFooterActive ? "text" : "none",
              WebkitUserSelect: isHeaderFooterActive ? "text" : "none",
            }}
          >
            {/* Editor-only Footer Section Label */}
            {isHeaderFooterActive && (
              <div
                data-editor-ui="true"
                className="absolute -top-3 left-4 px-2 py-0.5 bg-brand text-primary-foreground text-9px font-bold uppercase tracking-wider rounded shadow-xs print:hidden select-none pointer-events-none z-20 flex items-center gap-1.5"
              >
                <span>{footerLabel}</span>
                {isLinked && (
                  <span className="opacity-80 font-normal text-8px">(Same as Previous)</span>
                )}
              </div>
            )}

            <div className="flex items-center justify-between w-full h-full">
              {Boolean(section?.showPageNumbers) && pageNumberPosition === "footer" ? (
                <>
                  {pageNumberAlignment === "left" ? (
                    <>
                      <div className="font-medium text-secondary-foreground dark:text-muted-foreground mr-3 shrink-0">
                        {renderPageNumberContent(pageNumber, totalPages, pageNumberFormat, pageNumberStyle || section?.pageNumberStyle)}
                      </div>
                      {isHeaderFooterActive ? (
                        <div
                          ref={footerContentRef}
                          data-page-id={pageId}
                          data-hf-type="footer"
                          contentEditable
                          suppressContentEditableWarning
                          onFocus={() => setActiveHFType("footer")}
                          onKeyDown={handleHFKeyDown}
                          onInput={(e) => {
                            isEditingFooterRef.current = true;
                            handleFooterUpdate(e.currentTarget.innerText, e.currentTarget.innerHTML);
                            setTimeout(() => { isEditingFooterRef.current = false; }, 300);
                          }}
                          className="w-full min-h-5.5 outline-none text-10px cursor-text select-text"
                        />
                      ) : effectiveFooterHtml ? (
                        <div className="w-full" dangerouslySetInnerHTML={{ __html: displayFooterHtml }} />
                      ) : (
                        <span>{effectiveFooterText}</span>
                      )}
                    </>
                  ) : pageNumberAlignment === "center" ? (
                    <>
                      {isHeaderFooterActive ? (
                        <div
                          ref={footerContentRef}
                          data-page-id={pageId}
                          data-hf-type="footer"
                          contentEditable
                          suppressContentEditableWarning
                          onFocus={() => setActiveHFType("footer")}
                          onKeyDown={handleHFKeyDown}
                          onInput={(e) => {
                            isEditingFooterRef.current = true;
                            handleFooterUpdate(e.currentTarget.innerText, e.currentTarget.innerHTML);
                            setTimeout(() => { isEditingFooterRef.current = false; }, 300);
                          }}
                          className="w-full min-h-5.5 outline-none text-10px cursor-text select-text"
                        />
                      ) : effectiveFooterHtml ? (
                        <div className="w-full" dangerouslySetInnerHTML={{ __html: displayFooterHtml }} />
                      ) : (
                        <span>{effectiveFooterText}</span>
                      )}
                      <div className="font-medium text-secondary-foreground dark:text-muted-foreground absolute left-1/2 -translate-x-1/2">
                        {renderPageNumberContent(pageNumber, totalPages, pageNumberFormat, pageNumberStyle || section?.pageNumberStyle)}
                      </div>
                      <span />
                    </>
                  ) : (
                    <>
                      {isHeaderFooterActive ? (
                        <div
                          ref={footerContentRef}
                          data-page-id={pageId}
                          data-hf-type="footer"
                          contentEditable
                          suppressContentEditableWarning
                          onFocus={() => setActiveHFType("footer")}
                          onKeyDown={handleHFKeyDown}
                          onInput={(e) => {
                            isEditingFooterRef.current = true;
                            handleFooterUpdate(e.currentTarget.innerText, e.currentTarget.innerHTML);
                            setTimeout(() => { isEditingFooterRef.current = false; }, 300);
                          }}
                          className="w-full min-h-5.5 outline-none text-10px cursor-text select-text"
                        />
                      ) : effectiveFooterHtml ? (
                        <div className="w-full" dangerouslySetInnerHTML={{ __html: displayFooterHtml }} />
                      ) : (
                        <span>{effectiveFooterText}</span>
                      )}
                      <div className="font-medium text-secondary-foreground dark:text-muted-foreground ml-3 shrink-0">
                        {renderPageNumberContent(pageNumber, totalPages, pageNumberFormat, pageNumberStyle || section?.pageNumberStyle)}
                      </div>
                    </>
                  )}
                </>
              ) : (
                isHeaderFooterActive ? (
                  <div
                    ref={footerContentRef}
                    data-page-id={pageId}
                    data-hf-type="footer"
                    contentEditable
                    suppressContentEditableWarning
                    onFocus={() => setActiveHFType("footer")}
                    onKeyDown={handleHFKeyDown}
                    onInput={(e) => {
                      isEditingFooterRef.current = true;
                      handleFooterUpdate(e.currentTarget.innerText, e.currentTarget.innerHTML);
                      setTimeout(() => { isEditingFooterRef.current = false; }, 300);
                    }}
                    className="w-full min-h-5.5 outline-none text-10px cursor-text select-text"
                  />
                ) : effectiveFooterHtml ? (
                  <div className="w-full" dangerouslySetInnerHTML={{ __html: displayFooterHtml }} />
                ) : (
                  <span>{effectiveFooterText}</span>
                )
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

function toRoman(num: number): string {
  if (num <= 0) return String(num);
  const lookup: [number, string][] = [
    [1000, "m"],
    [900, "cm"],
    [500, "d"],
    [400, "cd"],
    [100, "c"],
    [90, "xc"],
    [50, "l"],
    [40, "xl"],
    [10, "x"],
    [9, "ix"],
    [5, "v"],
    [4, "iv"],
    [1, "i"],
  ];
  let result = "";
  let val = num;
  for (const [k, v] of lookup) {
    while (val >= k) {
      result += v;
      val -= k;
    }
  }
  return result;
}

function toAlpha(num: number): string {
  if (num <= 0) return String(num);
  let res = "";
  let n = num;
  while (n > 0) {
    const rem = (n - 1) % 26;
    res = String.fromCharCode(97 + rem) + res;
    n = Math.floor((n - 1) / 26);
  }
  return res;
}

function formatPageNumber(n: number, format?: "1" | "i" | "I" | "a" | "A"): string {
  if (format === "i") {
    return toRoman(n).toLowerCase();
  }
  if (format === "I") {
    return toRoman(n).toUpperCase();
  }
  if (format === "a") {
    return toAlpha(n).toLowerCase();
  }
  if (format === "A") {
    return toAlpha(n).toUpperCase();
  }
  return String(n);
}

function renderPageNumberContent(
  pageNumber: number,
  totalPages: number,
  format?: "1" | "i" | "I" | "a" | "A",
  style?: string,
): React.ReactNode {
  const formattedNum = formatPageNumber(pageNumber, format);
  const formattedTotal = formatPageNumber(totalPages, format);

  switch (style) {
    case "plain":
    case "plain-1":
    case "plain-2":
    case "plain-3":
      return <span>{formattedNum}</span>;

    case "page-x":
      return <span>Page {formattedNum}</span>;

    case "page-x-of-y":
      return (
        <span>
          Page {formattedNum} of {formattedTotal}
        </span>
      );

    case "x-of-y":
      return (
        <span>
          {formattedNum} of {formattedTotal}
        </span>
      );

    case "accent-bar":
      return (
        <span className="inline-flex items-center border-b-2 border-sky-500 pb-0.5 font-bold tracking-wider text-10px text-foreground dark:text-muted">
          PAGE {formattedNum}
        </span>
      );

    case "circle":
      return (
        <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-sky-600 text-primary-foreground text-10px font-bold shadow-xs">
          {formattedNum}
        </span>
      );

    case "modern":
      return (
        <span className="inline-flex items-center gap-1.5">
          <span className="text-9px font-bold tracking-widest text-muted-foreground dark:text-muted-foreground uppercase">
            CONFIDENTIAL
          </span>
          <span className="text-muted-foreground dark:text-secondary-foreground font-normal">|</span>
          <span className="font-semibold text-foreground dark:text-muted">
            {formattedNum}
          </span>
        </span>
      );

    case "bold-numbers":
      return (
        <span>
          Page <strong className="font-bold text-foreground dark:text-primary-foreground">{formattedNum}</strong> of{" "}
          <strong className="font-bold text-foreground dark:text-primary-foreground">{formattedTotal}</strong>
        </span>
      );

    case "brackets":
      return <span>[ {formattedNum} ]</span>;

    default:
      return <span>{formattedNum}</span>;
  }
}
