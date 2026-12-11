/**
 * --------------------------------------------------------
 * Module: Document
 * Feature: Document Page / Main Document Management Panel
 * Description:
 * Primary presentation container for document management, displaying
 * document search, all documents list, active document selector,
 * and collapsible accordions for breaks, navigation, and document utilities.
 * --------------------------------------------------------
 */

import { useState, useMemo, useRef, useEffect } from "react";
import {
  Search,
  Plus,
  ChevronRight,
  FileText,
  List,
  CornerDownLeft,
  Sparkles,
  X,
  AlertTriangle,
  ExternalLink,
  AlertCircle,
} from "lucide-react";
import { useEditor } from "@/features/editor/context/EditorContext";
import { useDocumentModel } from "@/features/editor/store/documentModel";
import { cn } from "@/lib/utils";

interface DocListItem {
  id: string;
  title: string;
  pagesCount: number;
  savedTime?: string;
  isUnsaved?: boolean;
  isActive: boolean;
}

export default function DocumentPage() {
  const { editorRef, insertPageBreak, insertLineBreak, insertColumnBreak, setIsEditable } = useEditor();
  const {
    model,
    savedDocuments,
    loadDocument,
    closeDocument,
    hasUnsavedChanges,
    createNewDocument,
  } = useDocumentModel();

  const [searchQuery, setSearchQuery] = useState("");
  const [docToClose, setDocToClose] = useState<DocListItem | null>(null);
  const [closeError, setCloseError] = useState<string | null>(null);
  const [showLimitAlert, setShowLimitAlert] = useState(false);

  // Accordion state
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    breaks: false,
    navigation: false,
    utilities: false,
  });

  const toggleSection = (section: string) => {
    setOpenSections((prev) => {
      const willOpen = !prev[section];
      return {
        breaks: section === "breaks" ? willOpen : false,
        navigation: section === "navigation" ? willOpen : false,
        utilities: section === "utilities" ? willOpen : false,
      };
    });
  };

  const allDocs = useMemo<DocListItem[]>(() => {
    const list: DocListItem[] = [];
    const seen = new Set<string>();

    // 1. Maintain the exact order from savedDocuments
    savedDocuments.forEach((doc) => {
      const isCurrent = doc.id === model.id;
      const currentDoc = isCurrent ? model : doc;
      seen.add(doc.id);
      list.push({
        id: currentDoc.id,
        title: currentDoc.title || "Untitled Document",
        pagesCount: currentDoc.pages?.length || 1,
        savedTime: currentDoc.savedAt
          ? new Date(currentDoc.savedAt).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
            hour12: true,
          })
          : undefined,
        isUnsaved: !currentDoc.savedAt,
        isActive: isCurrent,
      });
    });

    // 2. If the active model was not yet in savedDocuments, append it
    if (!seen.has(model.id)) {
      list.push({
        id: model.id,
        title: model.title || "Untitled Document",
        pagesCount: model.pages?.length || 1,
        savedTime: model.savedAt
          ? new Date(model.savedAt).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
            hour12: true,
          })
          : undefined,
        isUnsaved: !model.savedAt,
        isActive: true,
      });
    }

    return list.slice(0, 10);
  }, [model, savedDocuments]);

  const filteredDocs = useMemo(() => {
    if (!searchQuery.trim()) return allDocs;
    return allDocs.filter((d) =>
      d.title.toLowerCase().includes(searchQuery.toLowerCase())
    );
  }, [allDocs, searchQuery]);

  const executeCreateDoc = () => {
    createNewDocument();
    setIsEditable(true);
    setTimeout(() => {
      const editable = document.querySelector('[contenteditable="true"]') as HTMLElement | null;
      if (editable) {
        editable.focus();
        try {
          const sel = window.getSelection();
          if (sel) {
            const range = document.createRange();
            const target = editable.querySelector("p") || editable.firstChild || editable;
            if (document.contains(target)) {
              range.selectNodeContents(target);
              range.collapse(true);
              sel.removeAllRanges();
              sel.addRange(range);
            }
          }
        } catch {
          // ignore
        }
      }
    }, 60);
  };

  const handleCreateDoc = () => {
    if (allDocs.length >= 10) {
      setShowLimitAlert(true);
      return;
    }
    executeCreateDoc();
  };

  const handleConfirmCreateDoc = () => {
    setShowLimitAlert(false);
    executeCreateDoc();
  };

  const handleSelectDoc = (doc: { id: string }) => {
    loadDocument(doc.id);
    setIsEditable(true);
    setTimeout(() => {
      const editable = document.querySelector('[contenteditable="true"]') as HTMLElement | null;
      if (editable) {
        editable.focus();
      }
    }, 60);
  };

  const handleCloseDoc = (e: React.MouseEvent, doc: DocListItem) => {
    e.stopPropagation();
    if (!hasUnsavedChanges(doc.id)) {
      closeDocument(doc.id, { saveChanges: false });
      return;
    }
    setCloseError(null);
    setDocToClose(doc);
  };

  const handleSaveAndClose = () => {
    if (!docToClose) return;
    const closed = closeDocument(docToClose.id, { saveChanges: true });
    if (closed) {
      setDocToClose(null);
      setCloseError(null);
    } else {
      setCloseError("Unable to save changes. Please try again.");
    }
  };

  const handleDontSaveAndClose = () => {
    if (!docToClose) return;
    const closed = closeDocument(docToClose.id, { saveChanges: false });
    if (closed) {
      setDocToClose(null);
      setCloseError(null);
    }
  };

  const handleCancelClose = () => {
    setDocToClose(null);
    setCloseError(null);
  };

  useEffect(() => {
    if (!docToClose) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setDocToClose(null);
        setCloseError(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [docToClose]);

  // Find & Replace State with Microsoft Word-Style Navigation & Replace
  const [navTab, setNavTab] = useState<"find" | "replace">("replace");
  const [findText, setFindText] = useState("");
  const [replaceText, setReplaceText] = useState("");
  const [searchStatus, setSearchStatus] = useState<string>("");
  const [isFindReplaceDialogOpen, setIsFindReplaceDialogOpen] = useState(false);
  const matchIndexRef = useRef<number>(0);
  const lastSearchRef = useRef<string>("");
  const findModalInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const openFindReplace = (tab: "find" | "replace") => {
      setOpenSections({
        breaks: false,
        navigation: true,
        utilities: false,
      });
      setNavTab(tab);
      setSearchStatus("");
      setIsFindReplaceDialogOpen(true);
      requestAnimationFrame(() => {
        findModalInputRef.current?.focus();
        findModalInputRef.current?.select();
      });
    };

    const win = window as Window & { __pfPendingFindReplaceTab?: "find" | "replace" | null };
    if (win.__pfPendingFindReplaceTab) {
      const pending = win.__pfPendingFindReplaceTab;
      win.__pfPendingFindReplaceTab = null;
      openFindReplace(pending);
    }

    const handleOpenFindReplace = (ev: Event) => {
      const tab = (ev as CustomEvent<{ tab?: "find" | "replace" }>).detail?.tab;
      if (tab === "find" || tab === "replace") {
        win.__pfPendingFindReplaceTab = null;
        openFindReplace(tab);
      }
    };

    window.addEventListener("editor:open-find-replace", handleOpenFindReplace);
    return () => {
      window.removeEventListener("editor:open-find-replace", handleOpenFindReplace);
    };
  }, []);

  useEffect(() => {
    if (!isFindReplaceDialogOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        clearFindHighlights();
        lastSearchRef.current = "";
        matchIndexRef.current = 0;
        setSearchStatus("");
        setIsFindReplaceDialogOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isFindReplaceDialogOpen]);

  const clearFindHighlights = () => {
    const oldMarks = document.querySelectorAll<HTMLElement>('mark[data-find-highlight="true"]');
    oldMarks.forEach((mark) => {
      const parent = mark.parentNode;
      if (!parent) return;
      while (mark.firstChild) {
        parent.insertBefore(mark.firstChild, mark);
      }
      mark.remove();
      parent.normalize();
    });
  };

  useEffect(() => {
    return () => {
      clearFindHighlights();
    };
  }, []);

  const handleFindNext = () => {
    const query = findText.trim();
    if (!query) {
      clearFindHighlights();
      lastSearchRef.current = "";
      setSearchStatus("");
      return;
    }

    // Identify all editable page containers in the workspace
    const containers = Array.from(
      document.querySelectorAll<HTMLElement>('[contenteditable="true"][data-page-id]')
    );
    if (containers.length === 0 && editorRef.current) {
      containers.push(editorRef.current);
    }

    // Re-highlight when a new search string is entered or no marks exist
    const existingMarks = document.querySelectorAll<HTMLElement>('mark[data-find-highlight="true"]');
    if (query !== lastSearchRef.current || existingMarks.length === 0) {
      clearFindHighlights();
      lastSearchRef.current = query;
      matchIndexRef.current = 0;

      const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const regex = new RegExp(escaped, "gi");

      containers.forEach((container) => {
        const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
        const textNodes: Text[] = [];
        let n: Node | null;
        while ((n = walker.nextNode())) {
          if (n.parentElement && !n.parentElement.closest('[data-find-highlight="true"]')) {
            textNodes.push(n as Text);
          }
        }

        textNodes.forEach((node) => {
          const val = node.nodeValue;
          if (!val) return;

          regex.lastIndex = 0;
          if (!regex.test(val)) return;
          regex.lastIndex = 0;

          const frag = document.createDocumentFragment();
          let lastIndex = 0;
          let match: RegExpExecArray | null;

          while ((match = regex.exec(val)) !== null) {
            const start = match.index;
            const end = regex.lastIndex;

            if (start > lastIndex) {
              frag.appendChild(document.createTextNode(val.substring(lastIndex, start)));
            }

            // Create standard yellow highlight mark
            const mark = document.createElement("mark");
            mark.setAttribute("data-find-highlight", "true");
            mark.style.backgroundColor = "#fef08a";
            mark.style.color = "black";
            mark.style.padding = "0 1px";
            mark.style.borderRadius = "2px";
            mark.textContent = val.substring(start, end);
            frag.appendChild(mark);

            lastIndex = end;
          }

          if (lastIndex < val.length) {
            frag.appendChild(document.createTextNode(val.substring(lastIndex)));
          }

          node.parentNode?.replaceChild(frag, node);
        });
      });
    }

    // Query all yellow highlighted occurrences
    const marks = Array.from(
      document.querySelectorAll<HTMLElement>('mark[data-find-highlight="true"]')
    );

    if (marks.length === 0) {
      setSearchStatus(`No matches found for "${query}".`);
      return;
    }

    // Reset all highlights to soft yellow, emphasize active match
    marks.forEach((m) => {
      m.style.backgroundColor = "#fef08a";
      m.style.outline = "none";
    });

    const activeIndex = matchIndexRef.current % marks.length;
    const activeMark = marks[activeIndex];
    activeMark.style.backgroundColor = "#facc15";
    activeMark.style.outline = "2px solid #ca8a04";
    activeMark.scrollIntoView({ behavior: "smooth", block: "center" });

    setSearchStatus(`Match ${activeIndex + 1} of ${marks.length}`);
    matchIndexRef.current = (activeIndex + 1) % marks.length;
  };

  const handleReplace = () => {
    const query = findText.trim();
    if (!query) return;

    let marks = Array.from(
      document.querySelectorAll<HTMLElement>('mark[data-find-highlight="true"]')
    );

    // If not searched yet or marks cleared, find first match
    if (query !== lastSearchRef.current || marks.length === 0) {
      handleFindNext();
      marks = Array.from(
        document.querySelectorAll<HTMLElement>('mark[data-find-highlight="true"]')
      );
      if (marks.length === 0) {
        setSearchStatus(`No matches found to replace.`);
        return;
      }
    }

    const activeIdx = Math.max(0, (matchIndexRef.current - 1 + marks.length) % marks.length);
    const targetMark = marks[activeIdx] || marks[0];
    const pageContainer = targetMark.closest<HTMLElement>('[contenteditable="true"]');
    const textNode = document.createTextNode(replaceText);
    targetMark.parentNode?.replaceChild(textNode, targetMark);

    if (pageContainer) {
      pageContainer.normalize();
      pageContainer.dispatchEvent(new Event("input", { bubbles: true }));
    }

    // Reset lastSearch to re-index DOM and jump to next match
    lastSearchRef.current = "";
    handleFindNext();
  };

  const handleReplaceAll = () => {
    const query = findText.trim();
    if (!query) return;

    clearFindHighlights();
    lastSearchRef.current = "";
    matchIndexRef.current = 0;

    const containers = Array.from(
      document.querySelectorAll<HTMLElement>('[contenteditable="true"][data-page-id]')
    );
    if (containers.length === 0 && editorRef.current) {
      containers.push(editorRef.current);
    }

    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(escaped, "gi");
    let totalReplacements = 0;

    containers.forEach((container) => {
      const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
      const textNodes: Text[] = [];
      let n: Node | null;
      while ((n = walker.nextNode())) {
        textNodes.push(n as Text);
      }

      let containerReplaced = 0;
      textNodes.forEach((node) => {
        const val = node.nodeValue;
        if (!val) return;

        regex.lastIndex = 0;
        if (!regex.test(val)) return;

        const count = (val.match(regex) || []).length;
        containerReplaced += count;
        regex.lastIndex = 0;
        const newVal = val.replace(regex, replaceText);
        node.nodeValue = newVal;
      });

      if (containerReplaced > 0) {
        totalReplacements += containerReplaced;
        container.normalize();
        container.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });

    if (totalReplacements === 0) {
      setSearchStatus(`Finished searching. 0 replacements made.`);
    } else {
      setSearchStatus(
        `All done. Made ${totalReplacements} replacement${totalReplacements === 1 ? "" : "s"}.`
      );
    }
  };

  const handleCancel = () => {
    clearFindHighlights();
    lastSearchRef.current = "";
    matchIndexRef.current = 0;
    setSearchStatus("");
    setIsFindReplaceDialogOpen(false);
  };

  // Document Statistics calculation
  const stats = useMemo(() => {
    let words = 0;
    let characters = 0;
    let charactersNoSpaces = 0;
    let paragraphs = 0;
    let tables = 0;
    let images = 0;

    if (typeof window === "undefined" || typeof DOMParser === "undefined") {
      return {
        words: 0,
        characters: 0,
        charactersNoSpaces: 0,
        paragraphs: 0,
        pages: model.pages?.length || 1,
        tables: 0,
        images: 0,
        sections: model.sections?.length || 1,
      };
    }

    const parser = new DOMParser();
    const pages = model.pages && model.pages.length > 0 ? model.pages : [{ id: "page_1" }];

    pages.forEach((page) => {
      const html = model.pageHtml?.[page.id];
      if (!html || !html.trim()) return;

      const doc = parser.parseFromString(html, "text/html");

      // 1. Remove editor UI markers, page breaks, and overlays from stats
      doc.querySelectorAll(
        "[data-editor-ui], [data-table-control], .page-break, .column-break, script, style"
      ).forEach((el) => el.remove());

      tables += doc.querySelectorAll("table").length;
      images += doc.querySelectorAll("img").length;

      // 2. Query all text-bearing block elements
      const allCandidateBlocks = Array.from(
        doc.querySelectorAll("p, h1, h2, h3, h4, h5, h6, li, blockquote, td, th")
      );

      // Keep only leaf block elements so nested blocks (e.g. td > p) are never double counted
      const leafBlocks = allCandidateBlocks.filter((block) => {
        return block.querySelector("p, h1, h2, h3, h4, h5, h6, li, blockquote, td, th") === null;
      });

      const blocks = leafBlocks.length > 0 ? leafBlocks : [doc.body];

      blocks.forEach((block) => {
        // Clone block to safely remove trailing placeholder <br> elements inserted by contentEditable
        const clone = block.cloneNode(true) as HTMLElement;
        while (clone.lastChild && clone.lastChild.nodeName === "BR") {
          clone.removeChild(clone.lastChild);
        }

        // Clean out zero-width characters and normalize non-breaking spaces
        const rawText = (clone.textContent || "")
          .replace(/[\u200B\u200C\uFEFF\u00AD]/g, "").replace(/\u200D/g, "")
          .replace(/\u00A0/g, " ");

        // Trim leading and trailing whitespace to determine if block has genuine content
        const trimmed = rawText.trim();
        if (!trimmed) {
          // Empty paragraph or whitespace-only block: does not count towards words, characters, or paragraphs
          return;
        }

        paragraphs++;

        // Words: count words delimited by whitespace
        const blockWords = trimmed.split(/\s+/).filter(Boolean);
        words += blockWords.length;

        // Characters (no spaces): count of non-whitespace characters
        const noSpacesCount = trimmed.replace(/\s+/g, "").length;
        charactersNoSpaces += noSpacesCount;

        // Characters (with spaces): length of content without phantom placeholder newlines
        const cleanContent = rawText.replace(/^[\r\n]+|[\r\n]+$/g, "");
        characters += cleanContent.length;
      });
    });

    return {
      words,
      characters,
      charactersNoSpaces,
      paragraphs,
      pages: model.pages?.length || 1,
      tables,
      images,
      sections: model.sections?.length || 1,
    };
  }, [model.pageHtml, model.pages, model.sections]);

  return (
    <div className="flex h-full w-full flex-col select-none overflow-hidden bg-background text-foreground">
      {/* 1. TOP HEADER: DOCUMENT MANAGER & NEW BUTTON */}
      <div className="border-b border-secondary/80 p-3.5 space-y-3 dark:border-muted/80">
        <div className="flex items-center justify-between">
          <h3 className="text-10px font-bold text-muted-foreground uppercase tracking-wider dark:text-white">
            Document Manager
          </h3>
          <button
            type="button"
            onClick={handleCreateDoc}
            className="flex h-7 items-center gap-1 rounded-md bg-button-primary px-2.5 text-xs font-semibold text-button-primary-foreground shadow-xs transition-colors hover:bg-button-primary-hover active:bg-button-primary-active cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            New
          </button>
        </div>

        {/* Search Input */}
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search documents..."
            className="h-8 w-full rounded-md border border-secondary bg-muted/60 pl-8 pr-3 text-xs outline-none transition-colors placeholder:text-muted-foreground focus:border-brand dark:border-muted dark:bg-[#07131E] dark:text-white"
          />
        </div>
      </div>

      {/* 2. SCROLLABLE SIDEBAR BODY */}
      <div className="document-page-scroll flex-1 overflow-y-auto p-3 space-y-4">
        {/* ALL DOCUMENTS */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-10px font-bold text-muted-foreground uppercase tracking-wider dark:text-white">
              All Documents
            </h3>
            <span className="rounded-full bg-secondary/70 px-1.5 py-0.5 text-10px font-semibold text-secondary-foreground dark:bg-muted dark:text-white">
              {filteredDocs.length}
            </span>
          </div>

          {/* Document Cards List */}
          <div className="space-y-1.5">
            {filteredDocs.length === 0 ? (
              <div className="rounded-xl border border-dashed border-secondary p-4 text-center text-xs text-muted-foreground dark:text-white">
                No documents found
              </div>
            ) : (
              filteredDocs.map((doc) => {
                const isActive = doc.isActive;
                return (
                  <div
                    key={doc.id}
                    onClick={() => handleSelectDoc(doc)}
                    className={cn(
                      "group flex cursor-pointer items-center justify-between rounded-xl border p-2.5 transition-all",
                      isActive
                        ? "border-brand bg-brand/10 text-brand"
                        : "border-secondary bg-card hover:border-border dark:border-muted/80 dark:bg-[#091524] dark:hover:text-white"
                    )}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <div
                        className={cn(
                          "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors",
                          isActive
                            ? "bg-brand/20 text-brand"
                            : "bg-muted text-muted-foreground dark:bg-muted/80 dark:text-white"
                        )}
                      >
                        <FileText className="h-4 w-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div
                          className={cn(
                            "truncate text-xs font-semibold leading-tight",
                            isActive
                              ? "text-brand"
                              : "text-foreground dark:text-white"
                          )}
                        >
                          {doc.title}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-10px font-medium text-muted-foreground">
                          <span>
                            {doc.pagesCount}{" "}
                            {doc.pagesCount === 1 ? "page" : "pages"}
                          </span>
                          <span>·</span>
                          {doc.savedTime ? (
                            <span className="text-success-500 font-medium">
                              Saved {doc.savedTime}
                            </span>
                          ) : (
                            <span className="text-warning-500 font-medium">
                              Unsaved
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Close Button */}
                    <button
                      type="button"
                      onClick={(e) => handleCloseDoc(e, doc)}
                      title="Close Document"
                      aria-label="Close Document"
                      className="ml-2 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted/60 text-muted-foreground hover:bg-destructive/10 hover:text-destructive dark:bg-muted/40 dark:text-muted-foreground dark:hover:text-white dark:hover:text-destructive transition-colors"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* 3. COLLAPSIBLE ACCORDIONS */}
        <div className="space-y-2 border-t border-secondary/80 pt-3 dark:border-muted/80">
          {/* BREAKS ACCORDION */}
          <div className="border-b border-muted pb-1 dark:border-muted/60">
            <button
              type="button"
              onClick={() => toggleSection("breaks")}
              className="flex w-full items-center gap-1.5 py-1 text-left text-11px font-bold uppercase tracking-wider text-secondary-foreground transition-colors hover:text-foreground focus:outline-none dark:text-white dark:hover:text-white"
            >
              <ChevronRight
                className={cn(
                  "h-3.5 w-3.5 text-muted-foreground transition-transform duration-200",
                  openSections.breaks && "rotate-90"
                )}
              />
              Breaks
            </button>
            {openSections.breaks && (
              <div className="mt-2 space-y-1.5 pl-5">
                {/* Column Break: advances cursor to next column on same page, or next page if last column */}
                <button
                  type="button"
                  onClick={() => {
                    insertColumnBreak();
                    setOpenSections((prev) => ({ ...prev, breaks: false }));
                  }}
                  className="flex w-full items-center gap-2.5 rounded-lg border border-secondary bg-muted/70 p-2 text-left text-xs font-semibold text-secondary-foreground hover:bg-primary/10 dark:border-muted dark:bg-[#111D29] dark:text-muted-foreground dark:hover:text-white"
                >
                  <List className="h-4 w-4 text-muted-foreground" />
                  Column Break
                </button>
                {/* Line Break: soft break (<br>) within current paragraph block */}
                <button
                  type="button"
                  onClick={() => {
                    insertLineBreak();
                    setOpenSections((prev) => ({ ...prev, breaks: false }));
                  }}
                  className="flex w-full items-center gap-2.5 rounded-lg border border-secondary bg-muted/70 p-2 text-left text-xs font-semibold text-secondary-foreground hover:bg-primary/10 dark:border-muted dark:bg-[#111D29] dark:text-muted-foreground dark:hover:text-white"
                >
                  <CornerDownLeft className="h-4 w-4 text-muted-foreground" />
                  Line Break
                </button>
                {/* Page Break: splits content at cursor and creates next page */}
                <button
                  type="button"
                  onClick={() => {
                    insertPageBreak();
                    setOpenSections((prev) => ({ ...prev, breaks: false }));
                  }}
                  className="flex w-full items-center gap-2.5 rounded-lg border border-secondary bg-muted/70 p-2 text-left text-xs font-semibold text-secondary-foreground hover:bg-primary/10 dark:border-muted dark:bg-[#111D29] dark:text-muted-foreground dark:hover:text-white"
                >
                  <FileText className="h-4 w-4 text-muted-foreground" />
                  Page Break
                </button>
              </div>
            )}
          </div>

          {/* NAVIGATION ACCORDION */}
          <div className="border-b border-muted pb-1 dark:border-muted/60">
            <button
              type="button"
              onClick={() => toggleSection("navigation")}
              className="flex w-full items-center gap-1.5 py-1 text-left text-11px font-bold uppercase tracking-wider text-secondary-foreground transition-colors hover:text-foreground focus:outline-none dark:text-white dark:hover:text-white"
            >
              <ChevronRight
                className={cn(
                  "h-3.5 w-3.5 text-muted-foreground transition-transform duration-200",
                  openSections.navigation && "rotate-90"
                )}
              />
              Navigation
            </button>
            {openSections.navigation && (
              <div className="mt-2 space-y-2.5 pl-5">
                {/* Find & Replace Card */}
                <div className="@container rounded-lg border border-secondary bg-card p-2.5 space-y-2.5 dark:border-muted dark:bg-[#0E1A29] shadow-2xs">
                  {/* Card Header & Mode Switcher */}
                  <div className="flex items-center justify-between border-b border-muted pb-1.5 dark:border-muted">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setNavTab("find");
                          setSearchStatus("");
                        }}
                        className={cn(
                          "px-2.5 py-1 text-xs font-semibold rounded-t transition-colors cursor-pointer",
                          navTab === "find"
                            ? "border-b-2 border-brand text-brand bg-primary/50 dark:bg-navy-950/40 dark:text-white"
                            : "text-muted-foreground hover:text-foreground dark:text-white dark:hover:text-white"
                        )}
                      >
                        Find
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setNavTab("replace");
                          setSearchStatus("");
                        }}
                        className={cn(
                          "px-2.5 py-1 text-xs font-semibold rounded-t transition-colors cursor-pointer",
                          navTab === "replace"
                            ? "border-b-2 border-brand text-brand bg-primary/50 dark:bg-navy-950/40 dark:text-primary"
                            : "text-muted-foreground hover:text-foreground dark:text-white dark:hover:text-white"
                        )}
                      >
                        Replace
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => setIsFindReplaceDialogOpen(true)}
                      title="Open Microsoft Word Find and Replace Dialog"
                      className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-secondary-foreground dark:hover:bg-muted dark:hover:text-white"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {/* Input Fields */}
                  <div className="space-y-2">
                    <div>
                      <label className="block text-10px font-medium text-muted-foreground dark:text-white">
                        Find what:
                      </label>
                      <input
                        type="text"
                        value={findText}
                        onChange={(e) => {
                          setFindText(e.target.value);
                          if (!e.target.value.trim()) {
                            clearFindHighlights();
                            lastSearchRef.current = "";
                            setSearchStatus("");
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleFindNext();
                          }
                        }}
                        placeholder="Find text..."
                        className="h-7 w-full rounded border border-secondary bg-muted px-2 text-xs outline-none focus:border-primary focus:bg-card dark:border-secondary-foreground dark:bg-[#07131E] dark:text-white"
                      />
                    </div>

                    {navTab === "replace" && (
                      <div>
                        <label className="block text-10px font-medium text-muted-foreground dark:text-white">
                          Replace with:
                        </label>
                        <input
                          type="text"
                          value={replaceText}
                          onChange={(e) => setReplaceText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleReplace();
                            }
                          }}
                          placeholder="Replace with..."
                          className="h-7 w-full rounded border border-secondary bg-muted px-2 text-xs outline-none focus:border-primary focus:bg-card dark:border-secondary-foreground dark:bg-[#07131E] dark:text-white"
                        />
                      </div>
                    )}
                  </div>

                  {/* Search / Replace Feedback Message */}
                  {searchStatus && (
                    <div className="text-11px text-primary dark:text-primary italic px-0.5">
                      {searchStatus}
                    </div>
                  )}

                  {/* Action Buttons matching Microsoft Word */}
                  {navTab === "replace" ? (
                    <div className="grid grid-cols-2 @[310px]:grid-cols-4 gap-1.5 pt-1.5 border-t border-muted dark:border-muted">
                      <button
                        type="button"
                        onClick={handleReplace}
                        disabled={!findText.trim()}
                        className={cn(
                          "h-7.5 w-full min-w-0 flex items-center justify-center rounded-[4px] border px-1.5 text-center text-[11px] font-medium transition-colors select-none whitespace-nowrap",
                          !findText.trim()
                            ? "border-secondary bg-muted/40 text-muted-foreground/60 cursor-not-allowed dark:border-secondary-foreground dark:bg-muted/30 dark:text-muted-foreground/40 shadow-none"
                            : "border-primary/80 bg-card text-foreground shadow-2xs hover:bg-muted hover:border-primary active:bg-muted dark:border-primary dark:bg-muted dark:text-white dark:hover:text-white"
                        )}
                      >
                        Replace
                      </button>
                      <button
                        type="button"
                        onClick={handleReplaceAll}
                        disabled={!findText.trim()}
                        className={cn(
                          "h-7.5 w-full min-w-0 flex items-center justify-center rounded-[4px] border px-1.5 text-center text-[11px] font-medium transition-colors select-none whitespace-nowrap",
                          !findText.trim()
                            ? "border-secondary bg-muted/40 text-muted-foreground/60 cursor-not-allowed dark:border-secondary-foreground dark:bg-muted/30 dark:text-muted-foreground/40 shadow-none"
                            : "border-primary/80 bg-card text-foreground shadow-2xs hover:bg-muted hover:border-primary active:bg-muted dark:border-primary dark:bg-muted dark:text-white dark:hover:text-white"
                        )}
                      >
                        Replace All
                      </button>
                      <button
                        type="button"
                        onClick={handleFindNext}
                        disabled={!findText.trim()}
                        className={cn(
                          "h-7.5 w-full min-w-0 flex items-center justify-center rounded-[4px] border px-1.5 text-center text-[11px] font-medium transition-colors select-none whitespace-nowrap",
                          !findText.trim()
                            ? "border-secondary bg-muted/40 text-muted-foreground/60 cursor-not-allowed dark:border-secondary-foreground dark:bg-muted/30 dark:text-muted-foreground/40 shadow-none"
                            : "border-primary/80 bg-card text-foreground shadow-2xs hover:bg-muted hover:border-primary active:bg-muted dark:border-primary dark:bg-muted dark:text-white dark:hover:text-white"
                        )}
                      >
                        Find Next
                      </button>
                      <button
                        type="button"
                        onClick={handleCancel}
                        className="h-7.5 w-full min-w-0 flex items-center justify-center rounded-[4px] border border-primary/80 bg-card px-1.5 text-center text-[11px] font-medium text-foreground shadow-2xs hover:bg-muted hover:border-primary active:bg-muted dark:border-primary dark:bg-muted dark:text-white dark:hover:text-white"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-1.5 pt-1.5 border-t border-muted dark:border-muted">
                      <button
                        type="button"
                        onClick={handleFindNext}
                        disabled={!findText.trim()}
                        className={cn(
                          "h-7.5 w-full min-w-0 flex items-center justify-center rounded-[4px] border px-1.5 text-center text-[11px] font-medium transition-colors select-none whitespace-nowrap",
                          !findText.trim()
                            ? "border-secondary bg-muted/40 text-muted-foreground/60 cursor-not-allowed dark:border-secondary-foreground dark:bg-muted/30 dark:text-muted-foreground/40 shadow-none"
                            : "border-primary/80 bg-card text-foreground shadow-2xs hover:bg-muted hover:border-primary active:bg-muted dark:border-primary dark:bg-muted dark:text-white dark:hover:text-white"
                        )}
                      >
                        Find Next
                      </button>
                      <button
                        type="button"
                        onClick={handleCancel}
                        className="h-7.5 w-full min-w-0 flex items-center justify-center rounded-[4px] border border-primary/80 bg-card px-1.5 text-center text-[11px] font-medium text-foreground shadow-2xs hover:bg-muted hover:border-primary active:bg-muted dark:border-primary dark:bg-muted dark:text-white dark:hover:text-white"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* DOCUMENT UTILITIES ACCORDION */}
          <div className="border-b border-muted pb-1 dark:border-muted/60">
            <button
              type="button"
              onClick={() => toggleSection("utilities")}
              className="flex w-full items-center gap-1.5 py-1 text-left text-11px font-bold uppercase tracking-wider text-secondary-foreground transition-colors hover:text-foreground focus:outline-none dark:text-white dark:hover:text-white"
            >
              <ChevronRight
                className={cn(
                  "h-3.5 w-3.5 text-muted-foreground transition-transform duration-200",
                  openSections.utilities && "rotate-90"
                )}
              />
              Document Utilities
            </button>
            {openSections.utilities && (
              <div className="mt-2 space-y-2.5 pl-5">
                {/* Statistics Card */}
                <div className="rounded-lg border border-secondary bg-card p-2.5 space-y-2 text-xs dark:border-muted dark:bg-[#0E1A29]">
                  <div className="flex items-center gap-1.5 text-10px font-bold uppercase tracking-wider text-muted-foreground dark:text-white">
                    <Sparkles className="h-3.5 w-3.5 text-primary" />
                    Word & Document Statistics
                  </div>
                  <div className="grid grid-cols-2 gap-2 border-b border-muted pb-2 text-11px dark:border-muted">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground dark:text-white">Words:</span>
                      <span className="font-bold text-foreground dark:text-white">
                        {stats.words}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground dark:text-white">Characters:</span>
                      <span className="font-bold text-foreground dark:text-white">
                        {stats.characters}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground dark:text-white">Paragraphs:</span>
                      <span className="font-bold text-foreground dark:text-white">
                        {stats.paragraphs}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground dark:text-white">Sections:</span>
                      <span className="font-bold text-foreground dark:text-white">
                        {stats.sections}
                      </span>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-1 text-11px">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground dark:text-white">Total Pages:</span>
                      <span className="font-bold text-foreground dark:text-white">
                        {stats.pages}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ============================================================
          CLOSE DOCUMENT CONFIRMATION MODAL (SAVE / DON'T SAVE / CANCEL)
      ============================================================ */}
      {docToClose && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="close-doc-dialog-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/50 p-4 backdrop-blur-xs animate-in fade-in"
        >
          <div className="w-full max-w-md rounded-2xl border border-secondary bg-white p-5 shadow-2xl dark:border-muted dark:bg-[#0c1929]">
            <div className="flex items-center gap-3 mb-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-warning-500/15 text-warning-600 dark:bg-warning-500/20 dark:text-warning-400">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h3
                  id="close-doc-dialog-title"
                  className="text-sm font-bold text-foreground dark:text-white"
                >
                  Save changes to "{docToClose.title}"?
                </h3>
                <p className="text-xs text-muted-foreground dark:text-slate-300">
                  Unsaved changes confirmation
                </p>
              </div>
            </div>

            <div className="mb-4 rounded-xl border border-gray-200 bg-gray-50 p-3.5 text-xs leading-relaxed text-black dark:border-gray-700 dark:bg-gray-800 dark:text-white">
              <span>
                Do you want to save your changes to <strong>"{docToClose.title}"</strong> before closing? If you choose Don't Save, your unsaved changes will be discarded.
              </span>
              {closeError && (
                <p className="mt-2 font-semibold text-destructive">{closeError}</p>
              )}
            </div>

            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={handleSaveAndClose}
                className="flex items-center gap-1.5 rounded-xl bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-deep transition-colors shadow-sm"
              >
                Save
              </button>
              <button
                type="button"
                onClick={handleDontSaveAndClose}
                className="flex items-center gap-1.5 rounded-xl border border-secondary bg-white px-4 py-2 text-xs font-semibold text-foreground hover:bg-muted transition-colors dark:border-muted dark:bg-[#132742] dark:text-white dark:hover:bg-[#1C3659]"
              >
                Don't Save
              </button>
              <button
                type="button"
                onClick={handleCancelClose}
                className="flex items-center gap-1.5 rounded-xl border border-secondary bg-white px-4 py-2 text-xs font-semibold text-muted-foreground hover:bg-muted hover:text-foreground transition-colors dark:border-muted dark:bg-[#132742] dark:text-slate-300 dark:hover:bg-[#1C3659] dark:hover:text-white"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================
          DOCUMENT LIMIT REACHED MODAL (MAX 10 DOCUMENTS)
      ============================================================ */}
      {showLimitAlert && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="limit-dialog-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/50 p-4 backdrop-blur-xs animate-in fade-in"
        >
          <div className="w-full max-w-md rounded-2xl border border-destructive/20 bg-white p-5 shadow-2xl dark:border-destructive/60 dark:bg-[#0c1929]">
            <div className="flex items-center gap-3 mb-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-destructive/10 text-destructive dark:text-white dark:text-destructive">
                <AlertCircle className="h-5 w-5" />
              </div>
              <div>
                <h3 id="upload-error-dialog-title" className="text-sm font-bold text-foreground dark:text-white">
                  Document Limit Reached
                </h3>
                <p className="text-xs text-muted-foreground dark:text-white">
                  Maximum 10 documents allowed
                </p>
              </div>
            </div>

            <div className="mb-4 rounded-xl border border-gray-200 bg-gray-50 p-3.5 text-xs leading-relaxed text-black dark:border-gray-700 dark:bg-gray-800 dark:text-white">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="h-4 w-4 shrink-0 text-warning-600 dark:text-warning-400 mt-0.5" />
                <span>You have reached the maximum limit of 10 documents. To insert a new document, the oldest document will be removed. If you want to keep any existing document, please save it in the File Manager before continuing.
                </span>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowLimitAlert(false)}
                className="flex items-center gap-1.5 rounded-xl bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-deep transition-colors shadow-sm dark:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmCreateDoc}
                className="flex items-center gap-1.5 rounded-xl bg-brand px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-brand-deep transition-colors shadow-sm dark:text-white"
              >
                <span>Continue</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Floating Microsoft Word-Style Find & Replace Dialog */}
      {isFindReplaceDialogOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Find and Replace"
          className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/40 backdrop-blur-3xs"
        >
          <div className="w-125 rounded-lg border border-border bg-card shadow-2xl dark:border-secondary-foreground dark:bg-[#111D29] overflow-hidden animate-in fade-in zoom-in-95 duration-100">
            {/* Window Title Bar */}
            <div className="flex items-center justify-between border-b border-secondary bg-muted px-3.5 py-1.5 dark:border-muted dark:bg-[#07131E]">
              <span className="text-xs font-semibold text-foreground dark:text-white">
                Find and Replace
              </span>
              <button
                type="button"
                onClick={handleCancel}
                className="rounded p-0.5 text-muted-foreground hover:bg-secondary hover:text-secondary-foreground dark:hover:text-white dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Dialog Tabs */}
            <div className="flex border-b border-secondary bg-muted px-3.5 pt-1.5 dark:border-muted dark:bg-[#0d1824]">
              <button
                type="button"
                onClick={() => {
                  setNavTab("find");
                  setSearchStatus("");
                }}
                className={cn(
                  "px-4 py-1.5 text-xs font-medium border-t-2 transition-colors cursor-pointer select-none",
                  navTab === "find"
                    ? "border-t-primary bg-card text-primary/90 border-x border-b-0 border-secondary -mb-px dark:border-secondary-foreground dark:bg-[#111D29] dark:text-primary"
                    : "border-t-transparent text-secondary-foreground hover:text-foreground dark:text-white dark:hover:text-white"
                )}
              >
                Find
              </button>
              <button
                type="button"
                onClick={() => {
                  setNavTab("replace");
                  setSearchStatus("");
                }}
                className={cn(
                  "px-4 py-1.5 text-xs font-medium border-t-2 transition-colors cursor-pointer select-none",
                  navTab === "replace"
                    ? "border-t-primary bg-card text-primary/90 border-x border-b-0 border-secondary -mb-px dark:border-secondary-foreground dark:bg-[#111D29] dark:text-primary"
                    : "border-t-transparent text-secondary-foreground hover:text-foreground dark:text-white dark:hover:text-white"
                )}
              >
                Replace
              </button>
            </div>

            {/* Dialog Body */}
            <div className="p-4 space-y-3 bg-card dark:bg-[#111D29]">
              <div className="flex items-center gap-3">
                <label className="w-24 text-xs font-normal text-secondary-foreground dark:text-white">
                  Find what:
                </label>
                <input
                  ref={findModalInputRef}
                  type="text"
                  autoFocus
                  value={findText}
                  onChange={(e) => {
                    setFindText(e.target.value);
                    if (!e.target.value.trim()) {
                      clearFindHighlights();
                      lastSearchRef.current = "";
                      setSearchStatus("");
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleFindNext();
                    }
                  }}
                  className="flex-1 h-7 rounded border border-border bg-card px-2.5 text-xs outline-none focus:border-primary dark:border-secondary-foreground dark:bg-secondary dark:text-white"
                />
              </div>

              {navTab === "replace" && (
                <div className="flex items-center gap-3">
                  <label className="w-24 text-xs font-normal text-secondary-foreground dark:text-white">
                    Replace with:
                  </label>
                  <input
                    type="text"
                    value={replaceText}
                    onChange={(e) => setReplaceText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleReplace();
                      }
                    }}
                    className="flex-1 h-7 rounded border border-border bg-card px-2.5 text-xs outline-none focus:border-primary dark:border-secondary-foreground dark:bg-secondary dark:text-white"
                  />
                </div>
              )}

              {searchStatus && (
                <div className="text-xs text-primary dark:text-primary pl-27 italic">
                  {searchStatus}
                </div>
              )}
            </div>

            {/* Dialog Bottom Button Bar matching user screenshot exactly */}
            <div className="flex items-center justify-end gap-2 border-t border-secondary bg-muted px-4 py-2.5 dark:border-muted dark:bg-[#07131E]">
              {navTab === "replace" ? (
                <>
                  <button
                    type="button"
                    onClick={handleReplace}
                    disabled={!findText.trim()}
                    className={cn(
                      "min-w-19 rounded-xs border px-3 py-1 text-center text-xs transition-colors select-none",
                      !findText.trim()
                        ? "border-border bg-card text-muted-foreground dark:border-secondary-foreground dark:bg-muted dark:text-muted-foreground cursor-not-allowed"
                        : "border-border bg-card text-foreground hover:bg-muted hover:border-[#94a3b8] active:bg-secondary dark:border-secondary-foreground dark: dark:text-white dark:hover:text-white"
                    )}
                  >
                    Replace
                  </button>
                  <button
                    type="button"
                    onClick={handleReplaceAll}
                    disabled={!findText.trim()}
                    className={cn(
                      "min-w-21.5 rounded-xs border px-3 py-1 text-center text-xs transition-colors select-none",
                      !findText.trim()
                        ? "border-border bg-card text-muted-foreground dark:border-secondary-foreground dark:text-white dark:text-white"
                        : "border-border bg-card text-foreground hover:bg-muted hover:border-[#94a3b8] active:bg-secondary dark:border-secondary-foreground dark:bg-muted dark:text-muted-foreground dark:hover:text-white"
                    )}
                  >
                    Replace All
                  </button>
                  <button
                    type="button"
                    onClick={handleFindNext}
                    disabled={!findText.trim()}
                    className={cn(
                      "min-w-19 rounded-xs border px-3 py-1 text-center text-xs transition-colors select-none",
                      !findText.trim()
                        ? "border-border bg-card text-muted-foreground dark:border-secondary-foreground dark:text-white dark:text-white"
                        : "border-border bg-card text-foreground hover:bg-muted hover:border-[#94a3b8] active:bg-secondary dark:border-secondary-foreground dark:bg-muted dark:text-white dark:hover:text-white"
                    )}
                  >
                    Find Next
                  </button>
                  <button
                    type="button"
                    onClick={handleCancel}
                    className="min-w-19 rounded-xs border border-brand bg-card px-3 py-1 text-center text-xs font-normal text-foreground shadow-2xs hover:bg-muted active:bg-secondary dark:border-primary dark:text-white "
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={handleFindNext}
                    disabled={!findText.trim()}
                    className={cn(
                      "min-w-20 rounded-xs border px-3 py-1 text-center text-xs transition-colors select-none",
                      !findText.trim()
                        ? "border-border bg-card text-muted-foreground dark:border-secondary-foreground dark:text-white dark:text-white"
                        : "border-border bg-card text-foreground hover:bg-muted hover:border-[#94a3b8] active:bg-secondary dark:border-secondary-foreground dark:bg-muted dark:text-white dark:hover:text-white"
                    )}
                  >
                    Find Next
                  </button>
                  <button
                    type="button"
                    onClick={handleCancel}
                    className="min-w-20 rounded-xs border border-brand bg-card px-3 py-1 text-center text-xs font-normal text-foreground shadow-2xs hover:bg-muted active:bg-secondary dark:border-primary dark:text-white dark:text-white"
                  >
                    Cancel
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
