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
import { updateHeadingNumbers } from "../../modules/styles/utils/headingNumbering";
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
import { useTrackChanges } from "../../modules/trackChanges";
import DocumentRuler from "./DocumentRuler";
import { useSettings } from "../../modules/settings/hooks";
import { parseUploadedFile } from "../../utils/fileImportUtil";

function isDocumentFile(file: File): boolean {
  if (!file) return false;
  const ext = file.name.toLowerCase().split(".").pop() || "";
  const docExtensions = ["docx", "doc", "pdf", "html", "htm", "txt", "text", "rtf", "md", "markdown", "json"];
  const type = (file.type || "").toLowerCase();
  return (
    docExtensions.includes(ext) ||
    type.includes("wordprocessingml") ||
    type.includes("msword") ||
    type.includes("pdf") ||
    type.startsWith("text/")
  );
}

export default function Workspace() {
  const {
    model,
    activePage,
    setActivePage,
    setPageHtml,
    addPage,
    removePage,
    updateSection,
    insertUploadedDocument,
  } = useDocumentModel();

  const {
    isHeaderFooterActive,
    exitHeaderFooterMode,
  } = useHeaderFooter();

  useEffect(() => {
    const handleGlobalEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isHeaderFooterActive) {
        exitHeaderFooterMode();
      }
    };
    window.addEventListener("keydown", handleGlobalEscape);
    return () => window.removeEventListener("keydown", handleGlobalEscape);
  }, [isHeaderFooterActive, exitHeaderFooterMode]);

  const {
    zoom,
    isEditable,
    setIsEditable,
    editorRef,
    aiPanelOpen,
    setAiPanelOpen,
    viewMode,
  } = useEditor();

  const { settings } = useSettings();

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

    const handleGlobalTableHover = (e: MouseEvent) => {
      if (e.target instanceof Element) {
        if (e.target.closest("[data-editor-ui]") || e.target.closest("[data-table-control]")) {
          return;
        }
        const hoveredTable = e.target.closest("table") as HTMLTableElement | null;
        if (hoveredTable && hoveredTable.closest('[contenteditable="true"]')) {
          setActiveTable(hoveredTable);
        }
      }
    };

    document.addEventListener("selectionchange", handleGlobalTableSelection);
    document.addEventListener("pointerdown", handleGlobalTableSelection);
    document.addEventListener("click", handleGlobalTableSelection);
    document.addEventListener("mouseover", handleGlobalTableHover);

    return () => {
      document.removeEventListener("selectionchange", handleGlobalTableSelection);
      document.removeEventListener("pointerdown", handleGlobalTableSelection);
      document.removeEventListener("click", handleGlobalTableSelection);
      document.removeEventListener("mouseover", handleGlobalTableHover);
    };
  }, [activePage, setActivePage]);

  // Close table context menu if table is detached from DOM
  useEffect(() => {
    if (tableContextMenu.open && tableContextMenu.table && !tableContextMenu.table.isConnected) {
      setTableContextMenu((prev: TableContextMenuState) => ({ ...prev, open: false }));
    }
  }, [tableContextMenu.open, tableContextMenu.table]);

  // Native contextmenu detection specifically for table cells (td, th)
  useEffect(() => {
    const handleContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;

      // Determine clicked element using closest("td, th")
      const cell = target.closest("td, th") as HTMLTableCellElement | null;
      const table = cell?.closest("table") as HTMLTableElement | null;

      if (cell && table) {
        // 1. Prevent browser's default context menu
        e.preventDefault();

        // 2. Update active table and active page
        setActiveTable(table);
        const pageSection = table.closest("section[data-page-id]");
        const pageId = pageSection?.getAttribute("data-page-id") || table.closest<HTMLElement>('[contenteditable="true"]')?.getAttribute("data-page-id");
        if (pageId && activePage !== pageId) {
          setActivePage(pageId);
        }

        // 3. Preserve text selection range if inside cell
        let savedRange: Range | null = null;
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0) {
          const r = sel.getRangeAt(0);
          if (cell.contains(r.commonAncestorContainer)) {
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

      // If clicked outside a table cell, close any open table context menu and leave default behavior
      setTableContextMenu((prev: TableContextMenuState) => (prev.open ? { ...prev, open: false } : prev));
    };

    document.addEventListener("contextmenu", handleContextMenu);
    return () => {
      document.removeEventListener("contextmenu", handleContextMenu);
    };
  }, [activePage, setActivePage]);

  const activePageObj =
    model.pages.find((p) => p.id === activePage) ?? model.pages[0];
  const activeSection =
    model.sections.find((s) => s.id === activePageObj?.sectionId) ??
    model.sections[0];

  const isLandscape = activeSection?.orientation === "landscape";
  const baseWidth = activeSection?.paperSize?.width ?? 816;
  const baseHeight = activeSection?.paperSize?.height ?? 1056;
  const activePageWidth = isLandscape ? baseHeight : baseWidth;
  const activeMarginLeft = activeSection?.marginConfig?.left ?? 96;
  const activeMarginRight = activeSection?.marginConfig?.right ?? 96;

  const handleDocumentDrop = async (file: File) => {
    try {
      const { title, html, pages, pageLayout, pageLayouts } = await parseUploadedFile(file);
      const pagesToImport = pages && pages.length > 0 ? pages : [html || "<p><br/></p>"];
      const docTitle = title || file.name.replace(/\.[^/.]+$/, "");
      insertUploadedDocument(docTitle, pagesToImport, pageLayout, pageLayouts);
      setIsEditable(true);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      console.error("Error importing dropped document:", err);
      alert(err instanceof Error ? err.message : "The document could not be imported.");
    }
  };

  // Global window drag-and-drop listener so dropping files from a folder anywhere onto the editor works cleanly
  useEffect(() => {
    const handleWindowDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes("Files")) {
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }
    };
    const handleWindowDrop = (e: DragEvent) => {
      const files = e.dataTransfer?.files;
      if (files && files.length > 0) {
        const file = files[0];
        if (isDocumentFile(file)) {
          e.preventDefault();
          e.stopPropagation();
          handleDocumentDrop(file);
        }
      }
    };
    window.addEventListener("dragover", handleWindowDragOver);
    window.addEventListener("drop", handleWindowDrop);
    return () => {
      window.removeEventListener("dragover", handleWindowDragOver);
      window.removeEventListener("drop", handleWindowDrop);
    };
  }, []);

  return (
    <main
      onDragOver={(e) => {
        if (
          e.dataTransfer.types.includes("Files") ||
          e.dataTransfer.types.includes("text/uri-list") ||
          e.dataTransfer.types.includes("text/plain") ||
          e.dataTransfer.types.includes("text/html")
        ) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
        }
      }}
      onDrop={(e) => {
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
                      name: file.name.replace(/\.[^/.]+$/, "").replace(/[-_]/g, " "),
                      mode: "withTitle",
                    },
                  })
                );
              }
            };
            reader.readAsDataURL(file);
            return;
          }
          if (isDocumentFile(file)) {
            e.preventDefault();
            e.stopPropagation();
            handleDocumentDrop(file);
            return;
          }
        }
      }}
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
    pageWidth={activePageWidth || 794}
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
        onClick={(e) => {
          if (isHeaderFooterActive && !(e.target as HTMLElement).closest('[data-hf-container]')) {
            exitHeaderFooterMode();
          }
        }}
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

            let effectivePageBorders: PageBorderConfig | undefined = undefined;
            if (page.pageBorders !== undefined) {
              effectivePageBorders = page.pageBorders;
            } else if (section?.pageBorders) {
              const applyTo = section.pageBorders.applyTo;
              if (applyTo === "firstPage") {
                if (isFirstPageOfSection) {
                  effectivePageBorders = section.pageBorders;
                }
              } else if (applyTo === "exceptFirstPage") {
                if (!isFirstPageOfSection) {
                  effectivePageBorders = section.pageBorders;
                }
              } else {
                effectivePageBorders = section.pageBorders;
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
                activeTable={activeTable}
                onSetActiveTable={setActiveTable}
                onActivate={() => {
                  if (activePage !== page.id) {
                    setActivePage(page.id);
                  }
                }}
                onChange={(html) => setPageHtml(page.id, html)}
                onAddPage={addPage}
                onRemovePage={removePage}
                onSetPageHtml={setPageHtml}
                onSetActivePage={setActivePage}
                onDropDocument={handleDocumentDrop}
                zoom={zoom}
                viewMode={viewMode}
              />
            );
          });
        })()}
      </div>

      {/* DOCUMENT CHART, SMARTART, ICON & SHAPE HYDRATION */}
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

// --------------------------------------------------------------------------
// Helper: Focus Page & Place Cursor
// --------------------------------------------------------------------------
function focusPage(pageId: string, position: "start" | "end" = "start") {
  const section = document.querySelector(`section[data-page-id="${pageId}"]`);
  if (!section) return;

  const editable = section.querySelector('[contenteditable="true"]') as HTMLDivElement | null;
  if (!editable) return;

  editable.focus();

  try {
    const sel = window.getSelection();
    if (!sel) return;

    const range = document.createRange();

    if (position === "start") {
      const target = editable.firstElementChild || editable.firstChild || editable;
      range.selectNodeContents(target);
      range.collapse(true);
    } else {
      const target = editable.lastElementChild || editable.lastChild || editable;
      range.selectNodeContents(target);
      range.collapse(false);
    }

    sel.removeAllRanges();
    sel.addRange(range);
  } catch {
    // ignore
  }

  section.scrollIntoView({ behavior: "smooth", block: "center" });
}

// --------------------------------------------------------------------------
// Helper: Focus Table Cell & Place Caret
// --------------------------------------------------------------------------
function focusTableCell(cell: HTMLElement) {
  try {
    const sel = window.getSelection();
    if (!sel) return;
    const editable = cell.closest('[contenteditable="true"]') as HTMLElement | null;
    if (editable) {
      editable.focus({ preventScroll: true });
    } else {
      cell.focus({ preventScroll: true });
    }
    const p = cell.querySelector("p") || cell;
    const range = document.createRange();
    range.selectNodeContents(p);
    range.collapse(true);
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
    if (node.previousSibling) return false;
    node = node.parentNode;
  }
  return true;
}

/**
 * Strips rendered React portal contents from .editor-chart-mount and .editor-smartart-mount
 * so that live interactive DOM is never baked into static page HTML.
 */
export function cleanChartMountsForHtml(html: string): string {
  if (!html) return html;

  // Clean any temporary browser execCommand font tags so intermediate sizing (such as 36pt font size 7) is never persisted
  if (html.includes("<font")) {
    html = html
      .replace(/<font\b[^>]*size=["']?7["']?[^>]*>(.*?)<\/font>/gis, "$1")
      .replace(/<font\b[^>]*>(.*?)<\/font>/gis, "$1");
  }

  if (
    !html.includes("editor-chart-mount") &&
    !html.includes("editor-smartart-mount") &&
    !html.includes("editor-picture-mount") &&
    !html.includes("editor-icon-mount") &&
    !html.includes("editor-shape-mount")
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
  startPath: number[];
  endPath: number[];
  startOffset: number;
  endOffset: number;
}

function getNodePath(container: Node, target: Node): number[] | null {
  const path: number[] = [];
  let node: Node | null = target;
  while (node && node !== container) {
    const parent: Node | null = node.parentNode;
    if (!parent) return null;
    const index = Array.prototype.indexOf.call(parent.childNodes, node) as number;
    if (index < 0) return null;
    path.unshift(index);
    node = parent;
  }
  return node === container ? path : null;
}

function getNodeAtPath(container: Node, path: number[]): Node | null {
  let node: Node = container;
  for (const index of path) {
    if (!node.childNodes.length) return null;
    node = node.childNodes[Math.min(index, node.childNodes.length - 1)];
  }
  return node;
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

  const startPath = getNodePath(container, range.startContainer);
  const endPath = getNodePath(container, range.endContainer);
  if (!startPath || !endPath) return null;

  return {
    start,
    end,
    startPath,
    endPath,
    startOffset: range.startOffset,
    endOffset: range.endOffset,
  };
}

function restoreSelection(container: HTMLElement, saved: SavedSelection | null): void {
  if (!saved) return;
  const sel = window.getSelection();
  if (!sel) return;

  const startNode = getNodeAtPath(container, saved.startPath);
  const endNode = getNodeAtPath(container, saved.endPath);
  if (startNode && endNode) {
    try {
      const range = document.createRange();
      const startLimit = startNode.nodeType === Node.TEXT_NODE
        ? (startNode.textContent?.length || 0)
        : startNode.childNodes.length;
      const endLimit = endNode.nodeType === Node.TEXT_NODE
        ? (endNode.textContent?.length || 0)
        : endNode.childNodes.length;
      range.setStart(startNode, Math.min(saved.startOffset, startLimit));
      range.setEnd(endNode, Math.min(saved.endOffset, endLimit));
      sel.removeAllRanges();
      sel.addRange(range);
      return;
    } catch {
      // Fall back to the text offsets if the page structure changed.
    }
  }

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
        found.startNode = node;
        found.startOffset = savedStart - charIndex;
      }
      if (!found.endNode && savedEnd >= charIndex && savedEnd <= nextCharIndex) {
        found.endNode = node;
        found.endOffset = savedEnd - charIndex;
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
      range.selectNodeContents(container);
      range.collapse(false);
    }
    sel.removeAllRanges();
    sel.addRange(range);
  } catch {
    // ignore
  }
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
  activeTable: HTMLTableElement | null;
  onSetActiveTable: (table: HTMLTableElement | null) => void;
  onActivate: () => void;
  onChange: (html: string) => void;
  onAddPage: (afterPageId?: string, initialHtml?: string) => string;
  onRemovePage: (pageId: string) => void;
  onSetPageHtml: (pageId: string, html: string) => void;
  onSetActivePage: (id: string | null) => void;
  onDropDocument?: (file: File) => void;
  zoom: number;
  viewMode?: ViewMode;
}

function getTableColumnIndex(cell: HTMLTableCellElement): number {
  const row = cell.parentElement as HTMLTableRowElement | null;
  if (!row) return cell.cellIndex;
  let idx = 0;
  for (const c of Array.from(row.cells)) {
    if (c === cell) return idx;
    idx += c.colSpan || 1;
  }
  return idx;
}

function setColumnWidthAcrossRows(table: HTMLTableElement, targetColIdx: number, newWidth: number) {
  Array.from(table.rows).forEach((r) => {
    let col = 0;
    for (const c of Array.from(r.cells)) {
      const span = c.colSpan || 1;
      if (col === targetColIdx && span === 1) {
        c.style.width = `${newWidth}px`;
        c.style.maxWidth = `${newWidth}px`;
        c.style.minWidth = "0px";
        c.style.boxSizing = "border-box";
        break;
      }
      col += span;
    }
  });
  const colgroup = table.querySelector("colgroup");
  if (colgroup) {
    const cols = Array.from(colgroup.querySelectorAll("col"));
    if (cols[targetColIdx]) {
      cols[targetColIdx].style.width = `${newWidth}px`;
    }
  }
}

function autoExpandTableColumnOnInput(
  cell: HTMLTableCellElement,
  table: HTMLTableElement,
  container: HTMLElement
) {
  const layoutMode = table.getAttribute("data-table-layout");
  // Microsoft Word table layout behavior:
  // - "fixed": Column widths are locked. Text wraps inside cells, expanding row height.
  // - "window": Table fits 100% page margin width. Text wraps inside cells.
  // - Explicit pixel width (from user resizing): Columns remain at resized size, text wraps.
  // Only "contents" mode allows typing to expand column widths up to page margins.
  if (layoutMode === "fixed" || layoutMode === "window") {
    return;
  }
  if (table.style.width && !table.style.width.includes("%") && table.style.width !== "auto") {
    return;
  }

  const compStyle = window.getComputedStyle(container);
  const padLeft = parseFloat(compStyle.paddingLeft) || 0;
  const padRight = parseFloat(compStyle.paddingRight) || 0;
  const availableContentWidth = Math.max(100, Math.round((container.clientWidth || 816) - padLeft - padRight));

  const currentMarginLeft = parseFloat(table.style.marginLeft) || 0;
  const currentTableW = table.getBoundingClientRect().width;
  const currentCellW = cell.getBoundingClientRect().width;

  const text = (cell.textContent || "").replace(/\s+/g, " ");
  if (!text.trim()) return;

  const measurer = document.createElement("span");
  measurer.style.visibility = "hidden";
  measurer.style.position = "absolute";
  measurer.style.whiteSpace = "nowrap";
  measurer.style.font = window.getComputedStyle(cell).font;
  measurer.textContent = text;
  document.body.appendChild(measurer);
  const textWidth = measurer.getBoundingClientRect().width;
  document.body.removeChild(measurer);

  const cellStyle = window.getComputedStyle(cell);
  const cPadLeft = parseFloat(cellStyle.paddingLeft) || 0;
  const cPadRight = parseFloat(cellStyle.paddingRight) || 0;
  const cBorderL = parseFloat(cellStyle.borderLeftWidth) || 0;
  const cBorderR = parseFloat(cellStyle.borderRightWidth) || 0;
  const neededCellW = Math.ceil(textWidth + cPadLeft + cPadRight + cBorderL + cBorderR + 10);

  if (neededCellW > currentCellW) {
    const diff = neededCellW - currentCellW;
    const maxAllowedDiff = Math.max(0, availableContentWidth - currentTableW - currentMarginLeft);
    const actualDiff = Math.min(diff, maxAllowedDiff);

    if (actualDiff > 0) {
      const newCellW = Math.round(currentCellW + actualDiff);
      const newTableW = Math.round(currentTableW + actualDiff);
      const colIndex = getTableColumnIndex(cell);

      setColumnWidthAcrossRows(table, colIndex, newCellW);
      table.style.width = `${newTableW}px`;
      table.style.maxWidth = `${availableContentWidth}px`;
      table.style.tableLayout = "fixed";
      window.dispatchEvent(new CustomEvent("table:updated"));
    }
  }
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
  activeTable,
  onSetActiveTable,
  onActivate,
  onChange,
  onAddPage,
  onRemovePage,
  onSetPageHtml,
  onSetActivePage,
  onDropDocument,
  zoom,
  viewMode,
}: DocumentPageProps) {
  const localEditorRef = useRef<HTMLDivElement | null>(null);
  const lastHtmlRef = useRef<string | null>(null);
  const consecutiveEnterRef = useRef<boolean>(false);

  const { activeChartId, isSpreadsheetOpen } = useChartContext();
  const isEditingChartOnThisPage = Boolean(
    isSpreadsheetOpen && activeChartId && html.includes(activeChartId)
  );

  const { undo, redo, recordSnapshot, initHistory, insertPageBreak, insertLineBreak, insertColumnBreak } = useEditor();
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
  const isMirroredMarginPage = section?.marginPreset === "mirrored";
  const isRightHandPage = pageNumber % 2 === 1;
  const gutter = section?.gutter ?? 0;
  const marginT = section?.marginConfig?.top ?? 96;
  const marginB = section?.marginConfig?.bottom ?? 96;
  const marginL = (section?.marginConfig?.left ?? 96) + (gutter && (!isMirroredMarginPage || isRightHandPage) ? gutter : 0);
  const marginR = (section?.marginConfig?.right ?? 96) + (gutter && isMirroredMarginPage && !isRightHandPage ? gutter : 0);
  const bodyPaddingTop = 0;
  const bodyPaddingBottom = 0;

  const { model: docModel, updateSection: docUpdateSection } = useDocumentModel();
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

  // Link to previous section resolution for Header and Footer independently
  const resolveEffectiveHeaderSection = useCallback((sec: SectionModel | undefined): SectionModel | undefined => {
    if (!sec) return docModel.sections[0];
    let curr = sec;
    while (curr.headerLinkToPrevious ?? curr.linkToPrevious) {
      const idx = docModel.sections.findIndex((s) => s.id === curr.id);
      if (idx > 0) {
        curr = docModel.sections[idx - 1];
      } else {
        break;
      }
    }
    return curr;
  }, [docModel.sections]);

  const resolveEffectiveFooterSection = useCallback((sec: SectionModel | undefined): SectionModel | undefined => {
    if (!sec) return docModel.sections[0];
    let curr = sec;
    while (curr.footerLinkToPrevious ?? curr.linkToPrevious) {
      const idx = docModel.sections.findIndex((s) => s.id === curr.id);
      if (idx > 0) {
        curr = docModel.sections[idx - 1];
      } else {
        break;
      }
    }
    return curr;
  }, [docModel.sections]);

  const effectiveHeaderSection = resolveEffectiveHeaderSection(section);
  const effectiveFooterSection = resolveEffectiveFooterSection(section);

  const isHeaderLinked = Boolean((section?.headerLinkToPrevious ?? section?.linkToPrevious) && sectionIndex > 0);
  const isFooterLinked = Boolean((section?.footerLinkToPrevious ?? section?.linkToPrevious) && sectionIndex > 0);

  // Section pages for first-page check
  const sectionPages = docModel.pages.filter((p) => p.sectionId === section?.id);
  const isFirstPageOfSection = (sectionPages[0]?.id === pageId) || pageIndex === 0;
  const isEvenPage = pageNumber % 2 === 0;

  // Header resolution
  let headerKind: "first" | "even" | "odd" | "normal" = "normal";
  let headerLabel = `HEADER - SECTION ${secNumber}`;
  let effectiveHeaderText = effectiveHeaderSection?.header || "";
  let effectiveHeaderHtml = effectiveHeaderSection?.headerHtml || "";

  if (effectiveHeaderSection?.differentFirstPage && isFirstPageOfSection) {
    headerKind = "first";
    headerLabel = `FIRST PAGE HEADER - SECTION ${secNumber}`;
    effectiveHeaderText = effectiveHeaderSection.firstHeader ?? "";
    effectiveHeaderHtml = effectiveHeaderSection.firstHeaderHtml ?? (effectiveHeaderSection.firstHeader ? `<p>${effectiveHeaderSection.firstHeader}</p>` : "");
  } else if (effectiveHeaderSection?.differentOddEven && isEvenPage) {
    headerKind = "even";
    headerLabel = `EVEN PAGE HEADER - SECTION ${secNumber}`;
    effectiveHeaderText = effectiveHeaderSection.evenHeader ?? "";
    effectiveHeaderHtml = effectiveHeaderSection.evenHeaderHtml ?? (effectiveHeaderSection.evenHeader ? `<p>${effectiveHeaderSection.evenHeader}</p>` : "");
  } else if (effectiveHeaderSection?.differentOddEven && !isEvenPage) {
    headerKind = "odd";
    headerLabel = `ODD PAGE HEADER - SECTION ${secNumber}`;
    effectiveHeaderText = effectiveHeaderSection.header || "";
    effectiveHeaderHtml = effectiveHeaderSection.headerHtml || "";
  }

  // Footer resolution
  const defaultFooter = "";
  let footerKind: "first" | "even" | "odd" | "normal" = "normal";
  let footerLabel = `FOOTER - SECTION ${secNumber}`;
  let effectiveFooterText = effectiveFooterSection?.footer ?? defaultFooter;
  let effectiveFooterHtml = effectiveFooterSection?.footerHtml || "";

  if (effectiveFooterSection?.differentFirstPage && isFirstPageOfSection) {
    footerKind = "first";
    footerLabel = `FIRST PAGE FOOTER - SECTION ${secNumber}`;
    effectiveFooterText = effectiveFooterSection.firstFooter ?? "";
    effectiveFooterHtml = effectiveFooterSection.firstFooterHtml ?? (effectiveFooterSection.firstFooter ? `<p>${effectiveFooterSection.firstFooter}</p>` : "");
  } else if (effectiveFooterSection?.differentOddEven && isEvenPage) {
    footerKind = "even";
    footerLabel = `EVEN PAGE FOOTER - SECTION ${secNumber}`;
    effectiveFooterText = effectiveFooterSection.evenFooter ?? "";
    effectiveFooterHtml = effectiveFooterSection.evenFooterHtml ?? (effectiveFooterSection.evenFooter ? `<p>${effectiveFooterSection.evenFooter}</p>` : "");
  } else if (effectiveFooterSection?.differentOddEven && !isEvenPage) {
    footerKind = "odd";
    footerLabel = `ODD PAGE FOOTER - SECTION ${secNumber}`;
    effectiveFooterText = effectiveFooterSection.footer ?? defaultFooter;
    effectiveFooterHtml = effectiveFooterSection.footerHtml || "";
  }

  const headerContentRef = useRef<HTMLDivElement | null>(null);
  const footerContentRef = useRef<HTMLDivElement | null>(null);
  const isEditingHeaderRef = useRef(false);
  const isEditingFooterRef = useRef(false);

  useEffect(() => {
    if (headerContentRef.current && !isEditingHeaderRef.current) {
      const currentHtml = headerContentRef.current.innerHTML;
      const targetHtml = effectiveHeaderHtml || (effectiveHeaderText ? `<p>${effectiveHeaderText}</p>` : "<p><br></p>");
      if (currentHtml !== targetHtml) {
        headerContentRef.current.innerHTML = targetHtml;
      }
    }
  }, [effectiveHeaderHtml, effectiveHeaderText, isHeaderFooterActive]);

  useEffect(() => {
    if (footerContentRef.current && !isEditingFooterRef.current) {
      const currentHtml = footerContentRef.current.innerHTML;
      const targetHtml = effectiveFooterHtml || (effectiveFooterText ? `<p>${effectiveFooterText}</p>` : "<p><br></p>");
      if (currentHtml !== targetHtml) {
        footerContentRef.current.innerHTML = targetHtml;
      }
    }
  }, [effectiveFooterHtml, effectiveFooterText, isHeaderFooterActive]);

  const handleHeaderUpdate = useCallback(
    (newText: string, newHtml: string) => {
      if (!section) return;
      const targetSec = resolveEffectiveHeaderSection(section) || section;
      const targetSecId = targetSec.id;

      if (headerKind === "first") {
        docUpdateSection(targetSecId, { firstHeader: newText, firstHeaderHtml: newHtml });
      } else if (headerKind === "even") {
        docUpdateSection(targetSecId, { evenHeader: newText, evenHeaderHtml: newHtml });
      } else {
        docUpdateSection(targetSecId, { header: newText, headerHtml: newHtml });
      }
    },
    [section, resolveEffectiveHeaderSection, headerKind, docUpdateSection]
  );

  const handleFooterUpdate = useCallback(
    (newText: string, newHtml: string) => {
      if (!section) return;
      const targetSec = resolveEffectiveFooterSection(section) || section;
      const targetSecId = targetSec.id;

      if (footerKind === "first") {
        docUpdateSection(targetSecId, { firstFooter: newText, firstFooterHtml: newHtml });
      } else if (footerKind === "even") {
        docUpdateSection(targetSecId, { evenFooter: newText, evenFooterHtml: newHtml });
      } else {
        docUpdateSection(targetSecId, { footer: newText, footerHtml: newHtml });
      }
    },
    [section, resolveEffectiveFooterSection, footerKind, docUpdateSection]
  );

  const handleHFKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      exitHeaderFooterMode();
    } else if ((e.ctrlKey || e.metaKey) && (e.code === "KeyA" || e.key === "a" || e.key === "A")) {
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
  }, [exitHeaderFooterMode]);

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
      return;
    }

    // If active element is inside this editor, avoid destroying the user's cursor
    const hasFocus = element === document.activeElement || element.contains(document.activeElement);
    if (hasFocus) {
      if (normalize(lastHtmlRef.current) === normalize(html)) {
        return;
      }
    }

    if (normalize(element.innerHTML) !== normalize(html)) {
      const savedSelection = hasFocus ? saveSelection(element) : null;
      element.innerHTML = cleanChartMountsForHtml(html) || "<p><br></p>";
      lastHtmlRef.current = html;
      updateHeadingNumbers(element);
      if (savedSelection) {
        restoreSelection(element, savedSelection);
      }
      return;
    }

    // If html hasn't changed from our own last saved html, do not replace innerHTML
    if (normalize(lastHtmlRef.current) === normalize(html)) {
      return;
    }

    // If current element innerHTML already matches new html, do not replace innerHTML
    if (normalize(element.innerHTML) === normalize(html)) {
      lastHtmlRef.current = html;
      return;
    }

    // External change occurred - always attempt to preserve selection
    const savedSel = saveSelection(element);
    element.innerHTML = html || "<p><br></p>";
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

    const onNativeBeforeInput = (e: Event) => {
      handleBeforeInput(e as InputEvent, pageId);
    };

    const onNativeKeyDown = (e: KeyboardEvent) => {
      handleTcKeyDown(e, pageId);
    };

    const onNativeInput = (e: Event) => {
      handleTcInput(e, pageId);
      updateHeadingNumbers(el);
    };

    const onNativeClick = (e: MouseEvent) => {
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

  // ------------------------------------------------------------------------
  // True Content-Overflow Pagination Engine
  // Checks if the actual content inside this page exceeds its usable writing area.
  // If content fits -> DOES ABSOLUTELY NOTHING.
  // If content overflows -> moves ONLY the overflowing children to next page.
  // ------------------------------------------------------------------------
  const checkAndPaginateOverflow = useCallback(() => {
    if (isEditingChartOnThisPage) return;

    const container = localEditorRef.current;
    if (!container) return;

    const children = Array.from(container.children) as HTMLElement[];
    if (children.length <= 1) return;

    // Check if an explicit page break marker is present with content after it
    const breakIdx = children.findIndex(
      (child) =>
        child.classList.contains("page-break") ||
        child.getAttribute("data-page-break") === "true" ||
        child.querySelector?.(".page-break, [data-page-break='true']") !== null
    );

    let splitIdx = -1;

    if (breakIdx !== -1 && breakIdx < children.length - 1) {
      // Forced Page Break: split immediately at the element right after the page break
      splitIdx = breakIdx + 1;
    } else {
      // Normal Height-based Overflow Check:
      // Only paginate if container content genuinely exceeds its usable height
      if (container.scrollHeight <= container.clientHeight + 2) {
        return;
      }

      const containerRect = container.getBoundingClientRect();
      if (containerRect.height === 0) return;

      const scale = zoom / 100;
      // Available writing boundary: container bottom minus bottom margin tolerance (scaled with zoom)
      const maxBottom = containerRect.bottom - Math.max(16, bodyPaddingBottom) * scale;

      const columnCount = section?.columns?.count ?? 1;
      const isMultiColumn = columnCount > 1;

      // Find the first child whose boundary exceeds the writing area
      for (let i = 0; i < children.length; i++) {
        const childRect = children[i].getBoundingClientRect();

        if (isMultiColumn) {
          // Multi-column layout overflow check:
          // 1. Child spilled past the right edge of container into an overflow column
          const isPastRightBoundary =
            childRect.right > containerRect.right - marginR * scale + 10 ||
            childRect.left >= containerRect.right - marginR * scale;

          // 2. Child is in the last column and exceeds bottom boundary
          const approxColWidth =
            (containerRect.width - (marginL + marginR) * scale - (columnCount - 1) * (section?.columns?.gap ?? 32) * scale) /
            columnCount;
          const lastColLeftThreshold = containerRect.right - marginR * scale - approxColWidth - 15;
          const isInLastColumn = childRect.left >= lastColLeftThreshold;
          const isPastBottomInLastCol = isInLastColumn && childRect.bottom > maxBottom;

          if (isPastRightBoundary || isPastBottomInLastCol) {
            splitIdx = i;
            break;
          }
        } else {
          // Single column layout
          if (childRect.bottom > maxBottom) {
            splitIdx = i;
            break;
          }
        }
      }
    }

    // If all children fit within available writing space, do nothing!
    if (splitIdx <= 0) {
      return;
    }

    // Keep at least the first child on the page
    const safeSplitIdx = Math.max(1, splitIdx);
    if (safeSplitIdx >= children.length) {
      return;
    }

    const overflowNodes = children.slice(safeSplitIdx);
    if (overflowNodes.length === 0) return;

    const sel = window.getSelection();
    const isCaretInOverflow = Boolean(
      sel &&
      sel.rangeCount > 0 &&
      overflowNodes.some((node) => node.contains(sel.anchorNode))
    );

    // Build HTML for overflowing content
    const tempDiv = document.createElement("div");
    overflowNodes.forEach((node) => tempDiv.appendChild(node.cloneNode(true)));
    const overflowHtml = cleanChartMountsForHtml(tempDiv.innerHTML.trim());

    // Remove overflowing content from current page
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

    // Distribute overflowing content to next page
    const currentIdx = allPages.findIndex((p) => p.id === pageId);
    const nextPage = allPages[currentIdx + 1];

    if (!nextPage) {
      // Current page is the LAST page and genuinely overflowed:
      // Create EXACTLY ONE new page using existing addPage function
      const newPageId = onAddPage(pageId, overflowHtml);
      if (isCaretInOverflow) {
        setTimeout(() => {
          onSetActivePage(newPageId);
          focusPage(newPageId, "start");
        }, 50);
      }
    } else {
      const existingNextHtml = pageHtmlMap[nextPage.id] || "";
      const isNextBlank =
        !existingNextHtml ||
        existingNextHtml.trim() === "<p><br/></p>" ||
        existingNextHtml.trim() === "<p><br></p>" ||
        existingNextHtml.trim() === "<p></p>";

      if (isNextBlank) {
        onSetPageHtml(nextPage.id, overflowHtml);
        if (isCaretInOverflow) {
          setTimeout(() => {
            onSetActivePage(nextPage.id);
            focusPage(nextPage.id, "start");
          }, 50);
        }
      } else if (breakIdx !== -1) {
        // Explicit forced page break: insert new page to avoid overwriting or merging into existing next page
        const newPageId = onAddPage(pageId, overflowHtml);
        if (isCaretInOverflow) {
          setTimeout(() => {
            onSetActivePage(newPageId);
            focusPage(newPageId, "start");
          }, 50);
        }
      } else {
        // Natural height overflow: prepend overflowing content to next page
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
  }, [allPages, bodyPaddingBottom, marginL, marginR, onAddPage, onChange, onSetPageHtml, onSetActivePage, pageHtmlMap, pageId, section, zoom]);

  // If a forced page break has trailing nodes on this page, or content overflows, trigger pagination
  useEffect(() => {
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
    } else if (element.scrollHeight > element.clientHeight + 4) {
      checkAndPaginateOverflow();
    }
  }, [html, checkAndPaginateOverflow]);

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
    // Undo / Redo: Move down or up single letter
    // ------------------------------------------------------------------
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === "z" || e.key === "Z")) {
      e.preventDefault();
      undo();
      return;
    }

    if (
      ((e.ctrlKey || e.metaKey) && (e.key === "y" || e.key === "Y")) ||
      ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "z" || e.key === "Z"))
    ) {
      e.preventDefault();
      redo();
      return;
    }

    // ------------------------------------------------------------------
    // Select the complete document body, including content on other pages.
    // Exclude header and footer text unless focused inside header/footer.
    // ------------------------------------------------------------------
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === "a" || e.key === "A")) {
      const activeEl = document.activeElement as HTMLElement | null;
      const sel = window.getSelection();
      const activeNode = sel?.anchorNode;
      const activeNodeEl = activeNode?.nodeType === Node.ELEMENT_NODE
        ? (activeNode as HTMLElement)
        : activeNode?.parentElement;

      // If user is currently editing inside a header or footer box, preserve isolated native selection inside header/footer
      if (activeNodeEl?.closest("[data-hf-container]") || activeNodeEl?.hasAttribute("data-hf-type") || activeEl?.closest("[data-hf-container]")) {
        return;
      }

      e.preventDefault();
      e.stopPropagation();

      const pageEditors = Array.from(
        document.querySelectorAll<HTMLElement>("[data-editor-page][contenteditable='true']")
      ).filter((pageEditor) => !pageEditor.hasAttribute("data-hf-type") && !pageEditor.closest("[data-hf-container]"));

      if (sel && pageEditors.length > 0) {
        const range = document.createRange();
        const firstEl = pageEditors[0];
        const lastEl = pageEditors[pageEditors.length - 1];

        let firstNode: Node = firstEl.firstChild || firstEl;
        while (firstNode.firstChild) firstNode = firstNode.firstChild;

        let lastNode: Node = lastEl.lastChild || lastEl;
        while (lastNode.lastChild) lastNode = lastNode.lastChild;

        const lastOffset =
          lastNode.nodeType === Node.TEXT_NODE
            ? (lastNode.textContent?.length || 0)
            : lastNode.childNodes.length;

        range.setStart(firstNode, 0);
        range.setEnd(lastNode, lastOffset);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      return;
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

      // Normal Enter: Browser creates a new paragraph on current page
      // Check for content overflow after the DOM has updated
      setTimeout(() => {
        checkAndPaginateOverflow();
      }, 100);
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
                newRow.style.height = "auto";
                Array.from(newRow.cells).forEach((c) => {
                  c.innerHTML = "<p style='margin:0;padding:0;line-height:1.25;'><br></p>";
                  c.style.height = "auto";
                  c.style.padding = "4px 8px";
                  c.style.lineHeight = "1.25";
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
    // 4. Backspace at start of page (Page N > 1)
    // ------------------------------------------------------------------
    if (e.key === "Backspace") {
      handleBackspaceKey(e);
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

    // Non-empty page with cursor at beginning: navigate to end of previous page
    e.preventDefault();
    const prevPageId = allPages[pageIndex - 1].id;
    onSetActivePage(prevPageId);
    focusPage(prevPageId, "end");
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

    // Word-style AutoFit table expansion: typing in a table cell smoothly expands column and table
    const sel = window.getSelection();
    const anchor = sel?.anchorNode;
    const targetEl = anchor ? (anchor.nodeType === Node.ELEMENT_NODE ? (anchor as HTMLElement) : anchor.parentElement) : null;
    const cell = targetEl?.closest("td, th") as HTMLTableCellElement | null;
    const tbl = cell?.closest("table") as HTMLTableElement | null;
    if (cell && tbl && element.contains(tbl)) {
      autoExpandTableColumnOnInput(cell, tbl, element);
    }

    onChange(currentHtml);
    recordSnapshot(pageId, currentHtml, getCaretCharacterOffsetWithin(element));

    if (element.querySelector(".page-break, [data-page-break='true']")) {
      setTimeout(() => {
        checkAndPaginateOverflow();
      }, 50);
    }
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
      // User clicked directly on an existing text block or child element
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
        range.selectNodeContents(targetChild);
        const rect = targetChild.getBoundingClientRect();
        range.collapse(e.clientX < rect.left + rect.width / 2);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      return;
    }

    if (!container.contains(document.activeElement)) {
      container.focus();
    }
  };

  const isLandscape = section?.orientation === "landscape";
  const baseWidth = section?.paperSize?.width ?? 816;
  const baseHeight = section?.paperSize?.height ?? 1056;
  const isWeb = viewMode === "web";
  const isDraft = viewMode === "draft";
  const isRead = viewMode === "read";

  const pageWidth = isLandscape ? baseHeight : baseWidth;
  const pageHeight = isLandscape ? baseWidth : baseHeight;
  const scaledPageWidth = Math.round((pageWidth * zoom) / 100);
  const scaledPageHeight = Math.round((pageHeight * zoom) / 100);


  const headerHeight = isImportedPdfPage || isDraft ? 0 : marginT;
  const headerPaddingTop = isDraft
    ? 0
    : Math.max(4, section?.headerTopDistance ?? 48);
  const headerPaddingBottom = isDraft ? 0 : 4;

  const footerHeight = isImportedPdfPage || isDraft ? 0 : marginB;
  const footerPaddingTop = isDraft ? 0 : 4;
  const footerPaddingBottom = isDraft
    ? 0
    : Math.max(4, section?.footerBottomDistance ?? 48);

  const contentHeight = isImportedPdfPage
    ? pageHeight
    : Math.max(100, pageHeight - headerHeight - footerHeight);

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

      if (isDocumentFile(file)) {
        e.preventDefault();
        e.stopPropagation();
        onDropDocument?.(file);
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
            e.dataTransfer.dropEffect = "copy";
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
          ${isEditingChartOnThisPage || isHeaderFooterActive ? "overflow-visible" : "overflow-hidden"}
          shrink-0
          cursor-text
          box-border
          border
          ${isWeb || isDraft
            ? "shadow-xs border-[#E2E8F0] dark:border-[#294564]"
            : "shadow-[0_4px_24px_rgba(0,0,0,0.06)] border-[#E2E8F0] dark:border-[#294564] dark:shadow-[0_4px_24px_rgba(0,0,0,0.4)]"
          }
        `}
        style={{
          width: `${pageWidth}px`,
          minWidth: `${pageWidth}px`,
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
            className="pointer-events-none absolute inset-0 z-0 flex items-center justify-center select-none overflow-hidden"
            style={{ opacity: section.watermark.opacity ?? 0.12 }}
          >
            <span
              className="font-bold uppercase tracking-wider text-foreground dark:text-muted"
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
                color: section.watermark.color || "currentColor",
              }}
            >
              {section.watermark.text}
            </span>
          </div>
        )}
        {!isDraft && section?.watermark?.image && (
          <div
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
                ? "border-b border-dashed border-sky-500 bg-sky-50/20 ring-1 ring-sky-300/30 dark:border-sky-400 dark:bg-sky-950/20"
                : "border-b border-transparent hover:border-slate-300 dark:hover:border-slate-600 hover:bg-slate-50/30 cursor-pointer"
              }
        `}
            style={{
              paddingLeft: `${marginL}px`,
              paddingRight: `${marginR}px`,
              paddingTop: `${headerPaddingTop}px`,
              paddingBottom: `${headerPaddingBottom}px`,
              minHeight: `${headerHeight}px`,
              height: isHeaderFooterActive ? "auto" : `${headerHeight}px`,
              boxSizing: "border-box",
              overflow: isHeaderFooterActive ? "visible" : "hidden",
              zIndex: 10,
              userSelect: isHeaderFooterActive ? "text" : "none",
              WebkitUserSelect: isHeaderFooterActive ? "text" : "none",
              display: "flex",
              flexDirection: "column",
              justifyContent: "flex-start",
            }}
          >
            {/* Editor-only Header Section Label */}
            {isHeaderFooterActive && (
              <div
                data-editor-ui="true"
                data-hf-label="header"
                className="absolute -top-3 left-4 px-2 py-0.5 bg-sky-600 text-white text-9px font-bold uppercase tracking-wider rounded shadow-xs print:hidden select-none pointer-events-none z-20 flex items-center gap-1.5"
              >
                <span>{headerLabel}</span>
                {isHeaderLinked && (
                  <span className="opacity-80 font-normal text-8px">(Same as Previous)</span>
                )}
              </div>
            )}

            <div className="flex items-center justify-between w-full h-full min-h-5.5">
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
                <div
                  className="w-full min-h-5.5"
                  dangerouslySetInnerHTML={{
                    __html: replaceDynamicPageFields(effectiveHeaderHtml, pageNumber, totalPages, pageNumberFormat)
                  }}
                />
              ) : (
                <div className="w-full min-h-5.5 text-10px">{effectiveHeaderText || "\u00A0"}</div>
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
          onDragOver={(e) => {
            if (
              e.dataTransfer.types.includes("Files") ||
              e.dataTransfer.types.includes("text/uri-list") ||
              e.dataTransfer.types.includes("text/plain") ||
              e.dataTransfer.types.includes("text/html")
            ) {
              e.preventDefault();
              e.dataTransfer.dropEffect = "copy";
            }
          }}
          onDrop={handlePageDrop}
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
            minHeight: `${contentHeight}px`,
            height: isEditingChartOnThisPage ? "auto" : `${contentHeight}px`,
            maxHeight: isEditingChartOnThisPage ? undefined : `${contentHeight}px`,
            paddingTop: `${bodyPaddingTop}px`,
            paddingBottom: `${bodyPaddingBottom}px`,
            paddingLeft: `${marginL}px`,
            paddingRight: `${marginR}px`,
            opacity: isHeaderFooterActive ? (showDocumentText ? 0.35 : 0) : 1,
            pointerEvents: isHeaderFooterActive ? "none" : "auto",
            userSelect: isHeaderFooterActive ? "none" : "text",
            transition: "opacity 0.2s ease",
            caretColor: "black",
            color: "black",
            ...(section?.columns && section.columns.count > 1
              ? {
                columnCount: section.columns.count,
                columnGap: `${section.columns.gap ?? 32}px`,
                // columnFill: "auto" ensures sequential top-to-bottom column filling and enables CSS break-after: column
                columnFill: "auto",
                WebkitColumnFill: "auto",
              }
              : {}),
          }}
          className={`
          ${isEditingChartOnThisPage ? "overflow-visible" : "overflow-hidden"}
          box-border
          outline-none
          cursor-text
          text-sm
          leading-7
          text-black

          [&_p]:my-2
          [&_>_*:first-child]:mt-0
          [&_p:first-child]:mt-0
          [&_p]:break-inside-avoid-column
          [&_table]:break-inside-avoid-column
          [&_h1]:break-after-avoid
          [&_h2]:break-after-avoid
          [&_h3]:break-after-avoid

          [&_h1]:mb-4
          [&_h1]:mt-6
          [&_h1]:text-2xl
          [&_h1]:font-bold

          [&_h2]:mb-3
          [&_h2]:mt-5
          [&_h2]:text-xl
          [&_h2]:font-semibold

          [&_h3]:mb-2
          [&_h3]:mt-4
          [&_h3]:text-lg
          [&_h3]:font-semibold

          [&_ul]:my-3
          [&_ul]:list-disc
          [&_ul]:pl-6

          [&_ol]:my-3
          [&_ol]:list-decimal
          [&_ol]:pl-6

          [&_font]:text-inherit
          [&_font[size]]:text-inherit
          [&_font[size='7']]:text-inherit

          [&_table]:my-3
          [&_table]:box-border
          [&_table]:border-collapse
          [&_table]:table-fixed
          [&_table]:max-w-full
          [&_table]:overflow-visible
          [&_table]:leading-snug

          [&_td]:border
          [&_td]:border-border
          [&_td]:px-2
          [&_td]:py-1
          [&_td]:text-left
          [&_td]:align-top
          [&_td]:min-w-0
          [&_td]:box-border
          [&_td]:overflow-visible
          [&_td]:[overflow-wrap:anywhere]
          [&_td]:[word-break:break-word]
          [&_td]:whitespace-normal
          [&_td]:leading-snug

          [&_th]:border
          [&_th]:border-border
          [&_th]:px-2
          [&_th]:py-1
          [&_th]:text-left
          [&_th]:align-top
          [&_th]:font-semibold
          [&_th]:min-w-0
          [&_th]:box-border
          [&_th]:overflow-visible
          [&_th]:[overflow-wrap:anywhere]
          [&_th]:[word-break:break-word]
          [&_th]:whitespace-normal
          [&_th]:leading-snug

          [&_table_p]:my-0
          [&_table_p]:min-w-0
          [&_table_p]:max-w-full
          [&_table_p]:box-border
          [&_table_p]:overflow-visible
          [&_table_p]:[overflow-wrap:anywhere]
          [&_table_p]:[word-break:break-word]
          [&_table_p]:leading-snug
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
          absolute
          bottom-0
          left-0
          right-0
          box-border
          text-10px
          text-muted-foreground
          transition-all
          ${!isHeaderFooterActive ? "select-none" : "select-text"}
          ${isHeaderFooterActive
                ? "border-t border-dashed border-sky-500 bg-sky-50/20 ring-1 ring-sky-300/30 dark:border-sky-400 dark:bg-sky-950/20"
                : "border-t border-transparent hover:border-slate-300 dark:hover:border-slate-600 hover:bg-slate-50/30 cursor-pointer"
              }
        `}
            style={{
              paddingLeft: `${marginL}px`,
              paddingRight: `${marginR}px`,
              paddingTop: `${footerPaddingTop}px`,
              paddingBottom: `${footerPaddingBottom}px`,
              minHeight: `${footerHeight}px`,
              height: isHeaderFooterActive ? "auto" : `${footerHeight}px`,
              boxSizing: "border-box",
              overflow: isHeaderFooterActive ? "visible" : "hidden",
              zIndex: 10,
              userSelect: isHeaderFooterActive ? "text" : "none",
              WebkitUserSelect: isHeaderFooterActive ? "text" : "none",
              display: "flex",
              flexDirection: "column",
              justifyContent: "flex-end",
            }}
          >
            {/* Editor-only Footer Section Label */}
            {isHeaderFooterActive && (
              <div
                data-editor-ui="true"
                data-hf-label="footer"
                className="absolute -top-3 left-4 px-2 py-0.5 bg-sky-600 text-white text-9px font-bold uppercase tracking-wider rounded shadow-xs print:hidden select-none pointer-events-none z-20 flex items-center gap-1.5"
              >
                <span>{footerLabel}</span>
                {isFooterLinked && (
                  <span className="opacity-80 font-normal text-8px">(Same as Previous)</span>
                )}
              </div>
            )}

            <div className="flex items-center justify-between w-full h-full min-h-5.5">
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
                <div
                  className="w-full min-h-5.5"
                  dangerouslySetInnerHTML={{
                    __html: replaceDynamicPageFields(effectiveFooterHtml, pageNumber, totalPages, pageNumberFormat)
                  }}
                />
              ) : (
                <div className="w-full min-h-5.5 text-10px">{effectiveFooterText || "\u00A0"}</div>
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

function _renderPageNumberContent(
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

export function replaceDynamicPageFields(
  html: string,
  pageNumber: number,
  totalPages: number,
  format?: "1" | "i" | "I" | "a" | "A"
): string {
  if (!html) return html;
  const formattedNum = formatPageNumber(pageNumber, format);
  const formattedTotal = formatPageNumber(totalPages, format);

  let result = html;
  result = result.replace(
    /(<span\b[^>]*\bdata-field=["']page-number["'][^>]*>)([\s\S]*?)(<\/span>)/gi,
    `$1${formattedNum}$3`
  );
  result = result.replace(
    /(<span\b[^>]*\bdata-field=["']total-pages["'][^>]*>)([\s\S]*?)(<\/span>)/gi,
    `$1${formattedTotal}$3`
  );
  return result;
}
