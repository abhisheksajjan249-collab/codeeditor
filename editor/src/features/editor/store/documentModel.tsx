/*
This file is the **central document-state management system** for the editor. It uses React Context to store and manage the complete document model, including pages, sections, HTML content, document title, active page, and document history.

### Main responsibilities

* **Document structure:** Defines `DocumentModel`, `PageModel`, and `SectionModel` for representing the document, pages, headers, footers, and sections. 
* **Initial document:** Creates a default document with one page, one section, default header/footer, and empty HTML content. 
* **Page management:** Provides functions to add and remove pages while maintaining their HTML content and section relationships.  
* **Section management:** Allows sections to be created and their properties such as headers, footers, and page-number settings to be updated. 
* **Content management:** `setPageHtml()` updates the editable HTML content of individual pages. 
* **Save / Save As:** Stores documents and snapshots in browser `localStorage` and maintains up to 50 history entries.  
* **Restore:** Searches saved snapshots and restores the latest version of a document. 
* **Context provider:** `DocumentModelProvider` makes all document state and operations available to components throughout the editor. 
* **Custom hook:** `useDocumentModel()` provides a safe way for components such as `Workspace` to access the document model. 

### In simple words

**`DocumentModel.tsx` = the brain/storage layer of your document editor.**

It controls:

`Document → Sections → Pages → HTML Content → Save → History → Restore`

It is **not mainly a UI file**. It provides the data and functions that your UI components use to display and modify the document.



*/


import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

import type { StyleOverrides, StyleOverride } from "../modules/styles/types/styles.types";
import type { ImportedPageLayout } from "../utils/fileImportUtil";

/* ============================================================
   Types
============================================================ */

export interface SectionModel {
  id: string;
  header: string;
  footer: string;
  differentFirstPage: boolean;
  differentOddEven: boolean;
  firstHeader: string;
  firstFooter: string;
  evenHeader: string;
  evenFooter: string;
  showPageNumbers: boolean;
  pageNumberPosition?: "header" | "footer" | "margin-left" | "margin-right";
  pageNumberAlignment?: "left" | "center" | "right";
  pageNumberFormat?: "1" | "i" | "I" | "a" | "A";
  pageNumberStartAt?: number;
  pageNumberStyle?: string;
  orientation?: "portrait" | "landscape";
  marginPreset?: "normal" | "narrow" | "moderate" | "wide" | "mirrored" | "custom";
  importedLayout?: boolean;
  marginConfig?: { top: number; bottom: number; left: number; right: number };
  gutter?: number;
  paperSize?: { name: string; width: number; height: number };
  columns?: { type: "one" | "two" | "three" | "left" | "right" | "custom"; count: number; gap?: number };
  watermark?: {
    text?: string;
    image?: string;
    opacity?: number;
    color?: string;
    font?: string;
    fontSize?: number | "auto";
    rotation?: "diagonal" | "horizontal" | number;
    layout?: string;
    scale?: number | string;
  };
  pageColor?: string;
  pageBorders?: PageBorderConfig;
  // Reference-compatible rich HTML header/footer fields
  headerHtml?: string;
  footerHtml?: string;
  firstHeaderHtml?: string;
  firstFooterHtml?: string;
  evenHeaderHtml?: string;
  evenFooterHtml?: string;

  // Extended page number & section linking config
  pageNumberConfig?: {
    format: "arabic" | "roman-lower" | "roman-upper" | "alpha-lower" | "alpha-upper";
    startAt?: number;
    includeChapterNumber?: boolean;
    showPageX?: boolean;
    showPageXofY?: boolean;
  };
  pageNumberStart?: number;
  linkToPrevious?: boolean;
  headerLinkToPrevious?: boolean;
  footerLinkToPrevious?: boolean;
  showPageNumberOnFirstPage?: boolean;
  headerTopDistance?: number;
  footerBottomDistance?: number;

  // Reference-compatible extended layout configs
  paperSizeConfig?: { name: string; width: number; height: number };
  columnsConfig?: { type: "one" | "two" | "three" | "left" | "right" | "custom"; count: number; gap?: number };
  pageBordersConfig?: PageBorderConfig;
}

export interface PageBorderDistance {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface PageBorderConfig {
  setting?: "none" | "box" | "shadow" | "3d" | "custom";
  lineStyle?: "solid" | "dashed" | "dotted" | "double" | "dash-dot" | "thick-solid";
  style?: "none" | "box" | "shadow" | "dashed" | "dotted" | "double" | "3d" | "solid" | "dash-dot" | "thick-solid" | string;
  color?: string;
  width?: number;
  top?: boolean;
  bottom?: boolean;
  left?: boolean;
  right?: boolean;
  distance?: PageBorderDistance;
  applyTo?: "document" | "section" | "page" | "firstPage" | "exceptFirstPage" | "whole";
  art?: string;
}

export interface PageModel {
  id: string;
  sectionId: string;
  pageBorders?: PageBorderConfig;
  manualBreak?: boolean;
}

export interface DocumentModel {
  id: string;
  title: string;
  pages: PageModel[];
  sections: SectionModel[];
  pageHtml: Record<string, string>;
  savedAt?: number;
  styleOverrides: StyleOverrides;
  watermarkConfig?: {
    type: "none" | "text" | "image";
    text?: string;
    imageSrc?: string;
    opacity?: number;
    rotation?: number;
    scale?: number;
    color?: string;
    fontFamily?: string;
  };
  pageColor?: string;
  metadata?: {
    title: string;
    subject?: string;
    author: string;
    keywords?: string;
    category?: string;
    createdDate?: number;
    modifiedDate?: number;
    company?: string;
    manager?: string;
  };
}

export interface HistoryEntry {
  id: string;
  title: string;
  savedAt: number;
}

/* ============================================================
   Helpers
============================================================ */

let uidSeq = 0;

const uid = () =>
  Date.now().toString(36) +
  "_" +
  (++uidSeq).toString(36) +
  "_" +
  Math.random().toString(36).substring(2, 6);

const STORAGE_KEY = "editor_document_v2";
const SAVED_DOCS_KEY = "editor_saved_documents_v2";
const HISTORY_KEY = "editor_document_history_v2";

const DEFAULT_HTML = `
<p></p>
`;

const createDefaultSection = (
  id = "section_1"
): SectionModel => ({
  id,
  header: "",
  footer: "",
  differentFirstPage: false,
  differentOddEven: false,
  firstHeader: "",
  firstFooter: "",
  evenHeader: "",
  evenFooter: "",
  showPageNumbers: false,
  pageNumberPosition: undefined,
  pageNumberAlignment: "right",
  pageNumberFormat: "1",
  marginPreset: "normal",
  marginConfig: { top: 96, bottom: 96, left: 96, right: 96 },
  paperSize: { name: "Letter", width: 816, height: 1056 },
  columns: { type: "one", count: 1 },
});

function normalizeBorderConfig(b?: PageBorderConfig): PageBorderConfig | undefined {
  if (!b) return undefined;
  const setting =
    b.setting ||
    (b.style === "none"
      ? "none"
      : b.style === "shadow"
        ? "shadow"
        : b.style === "3d"
          ? "3d"
          : b.top === false || b.bottom === false || b.left === false || b.right === false
            ? "custom"
            : "box");

  const lineStyle =
    b.lineStyle ||
    (b.style === "dashed"
      ? "dashed"
      : b.style === "dotted"
        ? "dotted"
        : b.style === "double"
          ? "double"
          : b.style === "dash-dot"
            ? "dash-dot"
            : b.style === "thick-solid"
              ? "thick-solid"
              : "solid");

  const distance: PageBorderDistance = {
    top: typeof b.distance?.top === "number" ? b.distance.top : 24,
    bottom: typeof b.distance?.bottom === "number" ? b.distance.bottom : 24,
    left: typeof b.distance?.left === "number" ? b.distance.left : 24,
    right: typeof b.distance?.right === "number" ? b.distance.right : 24,
  };

  return {
    ...b,
    setting,
    lineStyle,
    style:
      b.style ||
      (setting === "none"
        ? "none"
        : setting === "shadow"
          ? "shadow"
          : setting === "3d"
            ? "3d"
            : lineStyle),
    color: b.color || "#000000",
    width: b.width ?? 2,
    top: setting !== "none" ? (b.top ?? true) : false,
    bottom: setting !== "none" ? (b.bottom ?? true) : false,
    left: setting !== "none" ? (b.left ?? true) : false,
    right: setting !== "none" ? (b.right ?? true) : false,
    distance,
    applyTo: b.applyTo || "document",
  };
}

function normalizeDoc(doc: DocumentModel): DocumentModel {
  if (!doc) return createEmptyDocument();
  const sections = (
    Array.isArray(doc.sections) && doc.sections.length > 0
      ? doc.sections
      : [createDefaultSection()]
  ).map((sec) => {
    const rawBorders = sec.pageBordersConfig ?? sec.pageBorders;
    const rawColumns = sec.columnsConfig ?? sec.columns;
    const rawPaper = sec.paperSizeConfig ?? sec.paperSize ?? { name: "Letter", width: 816, height: 1056 };
    const normalizedBorders = rawBorders ? normalizeBorderConfig(rawBorders) : undefined;
    return {
      ...sec,
      columns: rawColumns,
      columnsConfig: rawColumns,
      paperSize: rawPaper,
      paperSizeConfig: rawPaper,
      pageBorders: normalizedBorders,
      pageBordersConfig: normalizedBorders,
    };
  });
  const pages = (
    Array.isArray(doc.pages) && doc.pages.length > 0
      ? doc.pages
      : [{ id: "page_" + uid(), sectionId: sections[0]?.id || "section_1" }]
  ).map((p) => ({
    ...p,
    pageBorders: p.pageBorders ? normalizeBorderConfig(p.pageBorders) : undefined,
  }));
  const pageHtml =
    doc.pageHtml && typeof doc.pageHtml === "object" ? { ...doc.pageHtml } : {};
  pages.forEach((p) => {
    if (pageHtml[p.id] === undefined) {
      pageHtml[p.id] = DEFAULT_HTML;
    }
  });
  return {
    ...doc,
    title: doc.title || "Untitled Document",
    pages,
    sections,
    pageHtml,
    styleOverrides: doc.styleOverrides || {},
  };
}

export const MAX_DOCUMENTS = 10;

/**
 * Derives a reliable creation timestamp (in milliseconds) for a document.
 * Checks in order:
 * 1. metadata.createdDate
 * 2. Timestamp encoded in ID (format: doc_<base36_timestamp>_...)
 * 3. savedAt
 * 4. Inverse of list position as fallback
 */
export function getDocumentCreationTime(doc: DocumentModel, fallbackIndex: number = 0): number {
  let baseTime = 0;
  if (doc?.metadata?.createdDate && typeof doc.metadata.createdDate === "number" && !isNaN(doc.metadata.createdDate)) {
    baseTime = doc.metadata.createdDate;
  } else if (doc?.id && typeof doc.id === "string") {
    const raw = doc.id.startsWith("doc_") ? doc.id.slice(4) : doc.id;
    const timePart = raw.split("_")[0];
    const parsed = parseInt(timePart, 36);
    if (!isNaN(parsed) && parsed > 0) {
      baseTime = parsed;
    }
  } else if (doc?.savedAt && typeof doc.savedAt === "number" && !isNaN(doc.savedAt)) {
    baseTime = doc.savedAt;
  }
  // Tie-breaker: documents with a larger fallbackIndex (further down in list) were inserted earlier, so they are older
  return baseTime > 0 ? baseTime - fallbackIndex * 0.001 : -fallbackIndex;
}

/**
 * Identifies the single oldest document from a document list.
 */
export function findOldestDocument(docs: DocumentModel[]): DocumentModel | null {
  if (!docs || docs.length === 0) return null;
  let oldest = docs[0];
  let oldestTime = getDocumentCreationTime(oldest, 0);

  for (let i = 1; i < docs.length; i++) {
    const doc = docs[i];
    const time = getDocumentCreationTime(doc, i);
    if (time < oldestTime) {
      oldest = doc;
      oldestTime = time;
    }
  }
  return oldest;
}

/**
 * Synchronizes any live content in the active DOM contenteditable page elements
 * into the DocumentModel so uncommitted edits are never lost on document switches or creation.
 */
function syncActiveDomToDoc(doc: DocumentModel): DocumentModel {
  if (typeof document === "undefined") return doc;
  const pageNodes = document.querySelectorAll<HTMLElement>(
    '[data-editor-page], [contenteditable][data-page-id]:not([data-hf-type]):not([data-hf-container])'
  );

  const nextHtml = { ...doc.pageHtml };
  let changed = false;

  if (pageNodes && pageNodes.length > 0) {
    pageNodes.forEach((node) => {
      if (node.hasAttribute("data-hf-type") || node.closest("[data-hf-container]")) {
        return;
      }
      const pageId =
        node.getAttribute("data-editor-page") ||
        node.getAttribute("data-page-id");
      if (pageId && node.innerHTML !== undefined) {
        if (nextHtml[pageId] !== node.innerHTML) {
          nextHtml[pageId] = node.innerHTML;
          changed = true;
        }
      }
    });
  }

  // Also sync live header & footer edits from active contenteditable if present
  let nextSections = doc.sections;
  const activeHeader = document.querySelector<HTMLElement>(
    '[data-hf-type="header"][contenteditable="true"]'
  );
  const activeFooter = document.querySelector<HTMLElement>(
    '[data-hf-type="footer"][contenteditable="true"]'
  );

  if (activeHeader || activeFooter) {
    const pageId = activeHeader?.getAttribute("data-page-id") || activeFooter?.getAttribute("data-page-id");
    const pageIndex = doc.pages.findIndex((p) => p.id === pageId);
    const page = pageIndex >= 0 ? doc.pages[pageIndex] : doc.pages[0];
    const secId = page?.sectionId || doc.sections[0]?.id;
    if (secId) {
      const targetSec = doc.sections.find((s) => s.id === secId) || doc.sections[0];
      const sectionPages = doc.pages.filter((p) => p.sectionId === secId);
      const isFirstPage = (sectionPages[0]?.id === page?.id) || pageIndex === 0;
      const isEvenPage = (pageIndex + 1) % 2 === 0;

      let rootIdx = doc.sections.findIndex((s) => s.id === secId);
      if (rootIdx < 0) rootIdx = 0;
      while (rootIdx > 0 && doc.sections[rootIdx].linkToPrevious) {
        rootIdx--;
      }
      const linkedIndices = new Set<number>([rootIdx]);
      for (let i = rootIdx + 1; i < doc.sections.length; i++) {
        if (doc.sections[i].linkToPrevious) linkedIndices.add(i);
        else break;
      }

      nextSections = doc.sections.map((sec, idx) => {
        if (!linkedIndices.has(idx)) return sec;

        const updated: SectionModel = { ...sec };
        if (activeHeader) {
          const hText = activeHeader.innerText;
          const hHtml = activeHeader.innerHTML;
          if (targetSec.differentFirstPage && isFirstPage) {
            updated.firstHeader = hText;
            updated.firstHeaderHtml = hHtml;
          } else if (targetSec.differentOddEven && isEvenPage) {
            updated.evenHeader = hText;
            updated.evenHeaderHtml = hHtml;
          } else {
            updated.header = hText;
            updated.headerHtml = hHtml;
          }
        }

        if (activeFooter) {
          const fText = activeFooter.innerText;
          const fHtml = activeFooter.innerHTML;
          if (targetSec.differentFirstPage && isFirstPage) {
            updated.firstFooter = fText;
            updated.firstFooterHtml = fHtml;
          } else if (targetSec.differentOddEven && isEvenPage) {
            updated.evenFooter = fText;
            updated.evenFooterHtml = fHtml;
          } else {
            updated.footer = fText;
            updated.footerHtml = fHtml;
          }
        }

        return updated;
      });
      changed = true;
    }
  }

  return changed ? { ...doc, pageHtml: nextHtml, sections: nextSections } : doc;
}

function createEmptyDocument(): DocumentModel {
  const section = createDefaultSection();

  const page: PageModel = {
    id: "page_" + uid(),
    sectionId: section.id,
  };

  const now = Date.now();
  return {
    id: "doc_" + uid(),
    title: "Untitled Document",
    pages: [page],
    sections: [section],
    pageHtml: {
      [page.id]: DEFAULT_HTML,
    },
    styleOverrides: {},
    metadata: {
      title: "Untitled Document",
      author: "User",
      createdDate: now,
      modifiedDate: now,
    },
  };
}

function getStoredSavedDocuments(): DocumentModel[] {
  try {
    const raw = localStorage.getItem(SAVED_DOCS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const seen = new Set<string>();
        const unique: DocumentModel[] = [];
        for (const doc of parsed) {
          if (doc && doc.id && !seen.has(doc.id)) {
            seen.add(doc.id);
            unique.push(normalizeDoc(doc));
          }
        }
        return unique.slice(0, MAX_DOCUMENTS);
      }
    }
  } catch {
    // ignore
  }
  return [];
}

function getInitialDocument(): DocumentModel {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DocumentModel;
      if (parsed && Array.isArray(parsed.pages) && parsed.pages.length > 0) {
        return normalizeDoc(parsed);
      }
    }
  } catch {
    // ignore
  }
  const savedDocs = getStoredSavedDocuments();
  if (savedDocs.length > 0) {
    return normalizeDoc(savedDocs[0]);
  }
  const fresh = createEmptyDocument();
  try {
    localStorage.setItem(SAVED_DOCS_KEY, JSON.stringify([fresh]));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(fresh));
  } catch {
    // ignore
  }
  return fresh;
}

function getInitialHistory(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore
  }
  return [];
}

function storeOptionalDocumentSnapshot(doc: DocumentModel): void {
  try {
    const pageContentSize = Object.values(doc.pageHtml).reduce((total, html) => total + html.length, 0);
    if (pageContentSize > 750_000) return;

    const serialized = JSON.stringify(doc);
    // Saved documents and the active document already contain this content.
    // Avoid tripling large imports in localStorage just for an optional snapshot.
    if (serialized.length > 750_000) return;
    localStorage.setItem(`editor_snapshot.${doc.id}.${doc.savedAt}`, serialized);
  } catch {
    // Snapshots are a best-effort recovery aid; they must not block saving.
  }
}

function clearOldSnapshots(): void {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key && key.startsWith("editor_snapshot.")) {
        localStorage.removeItem(key);
      }
    }
  } catch {
    // ignore
  }
}

function persistActiveDocument(doc: DocumentModel): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(doc));
  } catch {
    clearOldSnapshots();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(doc));
    } catch {
      try {
        localStorage.removeItem(SAVED_DOCS_KEY);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(doc));
      } catch (err) {
        console.warn("Storage quota exceeded: unable to cache active document to localStorage.", err);
      }
    }
  }
}

function persistSavedDocuments(docs: DocumentModel[]): void {
  let list = [...docs];
  while (list.length > 0) {
    try {
      localStorage.setItem(SAVED_DOCS_KEY, JSON.stringify(list));
      return;
    } catch {
      clearOldSnapshots();
      if (list.length > 1) {
        list.pop();
      } else {
        break;
      }
    }
  }
}

function stripTransientMountsForCompare(html: string): string {
  if (
    !html ||
    (!html.includes("editor-chart-mount") &&
      !html.includes("editor-smartart-mount") &&
      !html.includes("editor-picture-mount") &&
      !html.includes("editor-icon-mount") &&
      !html.includes("editor-shape-mount"))
  ) {
    return html;
  }
  if (typeof DOMParser === "undefined") return html;
  try {
    const parser = new DOMParser();
    const parsed = parser.parseFromString(`<body>${html}</body>`, "text/html");
    const mounts = parsed.querySelectorAll(
      ".editor-chart-mount, .editor-smartart-mount, .editor-picture-mount, .editor-icon-mount, .editor-shape-mount"
    );
    if (mounts.length === 0) return html;
    mounts.forEach((m) => {
      m.innerHTML = "";
    });
    return parsed.body.innerHTML;
  } catch {
    return html;
  }
}

function normalizePageHtmlForCompare(html: string): string {
  const cleaned = stripTransientMountsForCompare(html || "")
    .replace(/<br\s*\/?>/gi, "<br>")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned || cleaned === "<p></p>" || cleaned === "<p><br></p>") {
    return "";
  }
  return cleaned;
}

function getDocContentFingerprint(doc: DocumentModel): string {
  const normalizedPagesHtml: Record<string, string> = {};
  (doc.pages || []).forEach((p) => {
    normalizedPagesHtml[p.id] = normalizePageHtmlForCompare(doc.pageHtml?.[p.id] || "");
  });
  return JSON.stringify({
    title: doc.title || "Untitled Document",
    pages: doc.pages || [],
    sections: doc.sections || [],
    pageHtml: normalizedPagesHtml,
    styleOverrides: doc.styleOverrides || {},
    watermarkConfig: doc.watermarkConfig || null,
    pageColor: doc.pageColor || null,
  });
}

function persistDocumentStorage(activeDoc: DocumentModel, savedDocs: DocumentModel[]): void {
  persistActiveDocument(activeDoc);
  persistSavedDocuments(savedDocs);
}

/* ============================================================
   Context
============================================================ */

interface DocumentContextType {
  model: DocumentModel;
  setModel: React.Dispatch<React.SetStateAction<DocumentModel>>;
  activePage: string | null;
  history: HistoryEntry[];
  savedDocuments: DocumentModel[];
  setActivePage: (id: string | null) => void;
  setPageHtml: (
    pageId: string,
    html: string
  ) => void;
  updateStyleOverride: (
    styleId: string,
    update: Partial<StyleOverride>
  ) => void;
  revertStyleOverride: (
    styleId: string
  ) => void;
  updateTitle: (
    title: string
  ) => void;
  addPage: (
    afterPageId?: string,
    initialHtml?: string,
    options?: { focus?: boolean; manualBreak?: boolean }
  ) => string;
  pendingFocusPageId: string | null;
  clearPendingFocusPageId: () => void;
  removePage: (
    pageId: string
  ) => void;
  addSection: (
    afterPageId?: string
  ) => void;
  updateSection: (
    sectionId: string,
    patch: Partial<SectionModel>
  ) => void;
  updateAllSections: (
    patch: Partial<SectionModel>
  ) => void;
  updatePage: (
    pageId: string,
    patch: Partial<PageModel>
  ) => void;
  applySectionPatchToPage: (
    pageId: string,
    patch: Partial<SectionModel>
  ) => void;
  applyPageBorders: (
    borderConfig: PageBorderConfig,
    applyTo: "document" | "section" | "page" | "firstPage" | "exceptFirstPage",
    targetPageId?: string,
    targetSectionId?: string
  ) => void;
  save: (customTitle?: string) => void;
  saveAs: (
    title: string
  ) => void;
  restore: (
    documentId: string
  ) => void;
  loadDocument: (
    documentId: string
  ) => void;
  deleteDocument: (
    documentId: string
  ) => void;
  closeDocument: (
    documentId: string,
    options?: { saveChanges?: boolean }
  ) => boolean;
  hasUnsavedChanges: (
    documentId?: string
  ) => boolean;
  createNewDocument: (title?: string) => void;
  insertDocument: (title?: string) => void;
  insertUploadedDocument: (
    title: string,
    pagesHtml: string[],
    pageLayout?: ImportedPageLayout,
    pageLayouts?: ImportedPageLayout[],
    pageBreaks?: boolean[],
  ) => DocumentModel;
  resetDocument: () => void;
  refreshHistory: () => void;
  importDocumentPages: (
    title: string,
    pagesHtml: string[],
    options?: {
      insertPosition?: "append" | "afterActive" | "replace";
      autoEnablePageNumbers?: boolean;
      pageLayout?: ImportedPageLayout;
      pageLayouts?: ImportedPageLayout[];
      pageBreaks?: boolean[];
    }
  ) => void;
}

const DocumentContext =
  createContext<DocumentContextType | null>(
    null
  );

/* ============================================================
   Provider
============================================================ */

export function DocumentModelProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [model, setModel] = useState<DocumentModel>(getInitialDocument);
  const [activePage, setActivePage] = useState<string | null>(
    () => model.pages[0]?.id ?? null
  );
  const [pendingFocusPageId, setPendingFocusPageId] = useState<string | null>(null);
  const clearPendingFocusPageId = useCallback(() => {
    setPendingFocusPageId(null);
  }, []);
  const [history, setHistory] = useState<HistoryEntry[]>(getInitialHistory);
  const [savedDocuments, setSavedDocuments] = useState<DocumentModel[]>(getStoredSavedDocuments);
  const modelRef = useRef<DocumentModel>(model);
  const savedDocumentsRef = useRef<DocumentModel[]>(savedDocuments);
  const cleanFingerprintsRef = useRef<Record<string, string>>({});
  const initializedFingerprintsRef = useRef(false);

  useEffect(() => {
    modelRef.current = model;
  }, [model]);

  useEffect(() => {
    savedDocumentsRef.current = savedDocuments;
  }, [savedDocuments]);

  useEffect(() => {
    if (initializedFingerprintsRef.current) return;
    initializedFingerprintsRef.current = true;
    const initList = [modelRef.current, ...savedDocumentsRef.current];
    for (const doc of initList) {
      if (!doc?.id || cleanFingerprintsRef.current[doc.id] !== undefined) continue;
      if (doc.savedAt) {
        cleanFingerprintsRef.current[doc.id] = getDocContentFingerprint(doc);
      }
    }
  }, []);

  /* ============================================================
     Style Overrides
  ============================================================ */

  const updateStyleOverride = useCallback(
    (
      styleId: string,
      update: Partial<StyleOverride>,
    ) => {
      setModel((prev) => ({
        ...prev,
        styleOverrides: {
          ...(prev.styleOverrides ?? {}),
          [styleId]: {
            ...(prev.styleOverrides?.[styleId] ?? {}),
            ...update,
          },
        },
      }));
    },
    [],
  );

  const revertStyleOverride = useCallback(
    (styleId: string) => {
      setModel((prev) => {
        const nextOverrides = {
          ...(prev.styleOverrides ?? {}),
        };

        delete nextOverrides[styleId];

        return {
          ...prev,
          styleOverrides: nextOverrides,
        };
      });
    },
    [],
  );

  /* ============================================================
     Refresh History & Saved Docs
  ============================================================ */

  const refreshHistory = useCallback(() => {
    setHistory(getInitialHistory());
    setSavedDocuments(getStoredSavedDocuments());
  }, []);

  /* ============================================================
     Update Page HTML
  ============================================================ */

  const setPageHtml = useCallback(
    (pageId: string, html: string) => {
      setModel((prev) => {
        if (prev.pageHtml[pageId] === html) {
          return prev;
        }

        return {
          ...prev,
          pageHtml: {
            ...prev.pageHtml,
            [pageId]: html,
          },
        };
      });
    },
    []
  );

  /* ============================================================
     Update Title
  ============================================================ */

  const updateTitle = useCallback((title: string) => {
    setModel((prev) => ({
      ...prev,
      title,
    }));
  }, []);

  /* ============================================================
     Add Page
  ============================================================ */

  const addPage = useCallback(
    (afterPageId?: string, initialHtml?: string, options?: { focus?: boolean; manualBreak?: boolean }) => {
      const newPageId = "page_" + uid();

      setModel((prev) => {
        const index = afterPageId
          ? prev.pages.findIndex((p) => p.id === afterPageId)
          : prev.pages.length - 1;

        const insertIndex =
          index >= 0 ? index : prev.pages.length - 1;

        const sectionId =
          prev.pages[insertIndex]?.sectionId ??
          prev.sections[0]?.id ??
          "section_1";

        const isManualBlankOrBreak = options?.manualBreak === true;

        const newPage: PageModel = {
          id: newPageId,
          sectionId,
          ...(isManualBlankOrBreak ? { manualBreak: true } : {}),
        };

        return {
          ...prev,
          pages: [
            ...prev.pages.slice(0, insertIndex + 1),
            newPage,
            ...prev.pages.slice(insertIndex + 1),
          ],
          pageHtml: {
            ...prev.pageHtml,
            [newPageId]: initialHtml !== undefined ? initialHtml : DEFAULT_HTML,
          },
        };
      });

      setActivePage(newPageId);
      if (options?.focus) {
        setPendingFocusPageId(newPageId);
      }
      return newPageId;
    },
    []
  );

  /* ============================================================
     Remove Page
  ============================================================ */

  const removePage = useCallback(
    (pageId: string) => {
      setModel((prev) => {
        if (prev.pages.length <= 1) {
          return prev;
        }

        const nextPages = prev.pages.filter(
          (page) => page.id !== pageId
        );

        const nextHtml = {
          ...prev.pageHtml,
        };

        delete nextHtml[pageId];

        return {
          ...prev,
          pages: nextPages,
          pageHtml: nextHtml,
        };
      });

      setActivePage((prev) => (prev === pageId ? null : prev));
    },
    []
  );

  /* ============================================================
     Add Section
  ============================================================ */

  const addSection = useCallback(
    (afterPageId?: string) => {
      const sectionId = "section_" + uid();
      const pageId = "page_" + uid();

      setModel((prev) => {
        const index = afterPageId
          ? prev.pages.findIndex(
            (page) => page.id === afterPageId
          )
          : prev.pages.length - 1;

        const insertIndex =
          index >= 0 ? index : prev.pages.length - 1;

        const prevPage = prev.pages[insertIndex];
        const prevSection =
          prev.sections.find((s) => s.id === prevPage?.sectionId) ??
          prev.sections[0];

        const inheritedPaper = prevSection?.paperSizeConfig ?? prevSection?.paperSize;
        const inheritedCols = prevSection?.columnsConfig ?? prevSection?.columns;
        const inheritedBorders = prevSection?.pageBordersConfig ?? prevSection?.pageBorders;
        const section: SectionModel = {
          ...createDefaultSection(sectionId),
          header: prevSection?.header ?? "",
          headerHtml: prevSection?.headerHtml,
          footer: prevSection?.footer ?? "",
          footerHtml: prevSection?.footerHtml,
          firstHeader: prevSection?.firstHeader,
          firstHeaderHtml: prevSection?.firstHeaderHtml,
          firstFooter: prevSection?.firstFooter,
          firstFooterHtml: prevSection?.firstFooterHtml,
          evenHeader: prevSection?.evenHeader,
          evenHeaderHtml: prevSection?.evenHeaderHtml,
          evenFooter: prevSection?.evenFooter,
          evenFooterHtml: prevSection?.evenFooterHtml,
          differentFirstPage: prevSection?.differentFirstPage ?? false,
          differentOddEven: prevSection?.differentOddEven ?? false,
          linkToPrevious: true,
          headerTopDistance: prevSection?.headerTopDistance ?? 48,
          footerBottomDistance: prevSection?.footerBottomDistance ?? 48,
          orientation: prevSection?.orientation,
          marginPreset: prevSection?.marginPreset,
          marginConfig: prevSection?.marginConfig ? { ...prevSection.marginConfig } : undefined,
          gutter: prevSection?.gutter,
          paperSize: inheritedPaper ? { ...inheritedPaper } : undefined,
          paperSizeConfig: inheritedPaper ? { ...inheritedPaper } : undefined,
          columns: inheritedCols ? { ...inheritedCols } : undefined,
          columnsConfig: inheritedCols ? { ...inheritedCols } : undefined,
          watermark: prevSection?.watermark ? { ...prevSection.watermark } : undefined,
          pageColor: prevSection?.pageColor,
          pageBorders: inheritedBorders ? { ...inheritedBorders } : undefined,
          pageBordersConfig: inheritedBorders ? { ...inheritedBorders } : undefined,
          pageNumberFormat: prevSection?.pageNumberFormat,
          pageNumberPosition: prevSection?.pageNumberPosition,
          pageNumberAlignment: prevSection?.pageNumberAlignment,
          pageNumberStyle: prevSection?.pageNumberStyle,
          pageNumberConfig: prevSection?.pageNumberConfig ? { ...prevSection.pageNumberConfig } : undefined,
          showPageNumbers: prevSection?.showPageNumbers ?? false,
        };

        const page: PageModel = {
          id: pageId,
          sectionId,
          manualBreak: true,
        };

        const nextPages = [
          ...prev.pages.slice(0, insertIndex + 1),
          page,
          ...prev.pages.slice(insertIndex + 1),
        ];
        const allSecs = [...prev.sections, section];
        const secMap = new Map(allSecs.map((s) => [s.id, s]));
        const seenIds = new Set<string>();
        const orderedSections: SectionModel[] = [];
        for (const p of nextPages) {
          const s = secMap.get(p.sectionId);
          if (s && !seenIds.has(s.id)) {
            seenIds.add(s.id);
            orderedSections.push(s);
          }
        }
        for (const s of allSecs) {
          if (!seenIds.has(s.id)) {
            seenIds.add(s.id);
            orderedSections.push(s);
          }
        }

        return {
          ...prev,
          sections: orderedSections,
          pages: nextPages,
          pageHtml: {
            ...prev.pageHtml,
            [pageId]: DEFAULT_HTML,
          },
        };
      });

      setActivePage(pageId);
    },
    []
  );

  /* ============================================================
     Update Section
  ============================================================ */

  const syncConfigPairPatch = (sec: SectionModel, patch: Partial<SectionModel>): SectionModel => {
    const merged: SectionModel = { ...sec, ...patch };
    const resolvedPaper = patch.paperSizeConfig ?? patch.paperSize;
    if (resolvedPaper !== undefined) {
      merged.paperSize = resolvedPaper;
      merged.paperSizeConfig = resolvedPaper;
    }
    const resolvedCols = patch.columnsConfig ?? patch.columns;
    if (resolvedCols !== undefined) {
      merged.columns = resolvedCols;
      merged.columnsConfig = resolvedCols;
    }
    const resolvedBorders = patch.pageBordersConfig ?? patch.pageBorders;
    if (resolvedBorders !== undefined) {
      merged.pageBorders = resolvedBorders;
      merged.pageBordersConfig = resolvedBorders;
    }
    return merged;
  };

  const updateSection = useCallback(
    (
      sectionId: string,
      patch: Partial<SectionModel>
    ) => {
      setModel((prev) => {
        const targetIndex = prev.sections.findIndex((s) => s.id === sectionId);
        if (targetIndex === -1) return prev;

        const hasHFChanges =
          patch.header !== undefined ||
          patch.headerHtml !== undefined ||
          patch.footer !== undefined ||
          patch.footerHtml !== undefined ||
          patch.firstHeader !== undefined ||
          patch.firstHeaderHtml !== undefined ||
          patch.firstFooter !== undefined ||
          patch.firstFooterHtml !== undefined ||
          patch.evenHeader !== undefined ||
          patch.evenHeaderHtml !== undefined ||
          patch.evenFooter !== undefined ||
          patch.evenFooterHtml !== undefined;

        if (!hasHFChanges) {
          return {
            ...prev,
            sections: prev.sections.map((section) =>
              section.id === sectionId ? syncConfigPairPatch(section, patch) : section
            ),
          };
        }

        // When updating header/footer:
        // Find the root section in this linked group
        let rootIdx = targetIndex;
        while (rootIdx > 0 && prev.sections[rootIdx].linkToPrevious) {
          rootIdx--;
        }

        // Find all sections in this linked cluster
        const linkedIndices = new Set<number>();
        linkedIndices.add(rootIdx);
        for (let i = rootIdx + 1; i < prev.sections.length; i++) {
          if (prev.sections[i].linkToPrevious) {
            linkedIndices.add(i);
          } else {
            break;
          }
        }

        return {
          ...prev,
          sections: prev.sections.map((sec, idx) =>
            linkedIndices.has(idx) ? syncConfigPairPatch(sec, patch) : sec
          ),
        };
      });
    },
    []
  );

  const updateAllSections = useCallback(
    (patch: Partial<SectionModel>) => {
      setModel((prev) => ({
        ...prev,
        sections: prev.sections.map((section) => syncConfigPairPatch(section, patch)),
      }));
    },
    []
  );

  const updatePage = useCallback((pageId: string, patch: Partial<PageModel>) => {
    setModel((prev) => ({
      ...prev,
      pages: prev.pages.map((p) =>
        p.id === pageId ? { ...p, ...patch } : p
      ),
    }));
  }, []);

  /* ============================================================
     Apply Section Patch to a Single Page (Isolating Page Section)
  ============================================================ */

  const applySectionPatchToPage = useCallback(
    (pageId: string, patch: Partial<SectionModel>) => {
      setModel((prev) => {
        const pageIndex = prev.pages.findIndex((p) => p.id === pageId);
        if (pageIndex === -1) return prev;

        const targetPage = prev.pages[pageIndex];
        const currentSection =
          prev.sections.find((s) => s.id === targetPage.sectionId) ??
          prev.sections[0];

        const pagesInThisSection = prev.pages.filter(
          (p) => p.sectionId === targetPage.sectionId
        );

        // Case 1: Target page is already the ONLY page in its section
        if (pagesInThisSection.length <= 1) {
          return {
            ...prev,
            sections: prev.sections.map((sec) =>
              sec.id === targetPage.sectionId ? syncConfigPairPatch(sec, patch) : sec
            ),
          };
        }

        // Case 2: Target page shares section with other pages
        // Create an isolated section specifically for targetPage
        const newSectionId = "section_" + uid();
        const newSection: SectionModel = syncConfigPairPatch(
          {
            ...currentSection,
            id: newSectionId,
            linkToPrevious: currentSection?.linkToPrevious ?? true,
          },
          patch
        );

        const pagesBefore = prev.pages.slice(0, pageIndex);
        const pagesAfter = prev.pages.slice(pageIndex + 1);

        const hasBeforeInSameSection = pagesBefore.some(
          (p) => p.sectionId === targetPage.sectionId
        );
        const hasAfterInSameSection = pagesAfter.some(
          (p) => p.sectionId === targetPage.sectionId
        );

        let postSection: SectionModel | null = null;
        let postSectionId: string | null = null;

        if (hasAfterInSameSection) {
          if (hasBeforeInSameSection) {
            // Target was in the middle of this section:
            // pagesBefore keeps currentSection, target gets newSection, pagesAfter gets postSection
            postSectionId = "section_" + uid();
            postSection = {
              ...currentSection,
              id: postSectionId,
              linkToPrevious: true,
            };
          }
        }

        const newPages = prev.pages.map((p, idx) => {
          if (idx === pageIndex) {
            return { ...p, sectionId: newSectionId };
          }
          if (idx > pageIndex && postSectionId && p.sectionId === targetPage.sectionId) {
            return { ...p, sectionId: postSectionId };
          }
          return p;
        });

        // Keep model.sections ordered by first appearance in newPages so export/navigation see sections in page order
        const combinedSections = [...prev.sections, newSection];
        if (postSection) {
          combinedSections.push(postSection);
        }
        const sectionById = new Map(combinedSections.map((s) => [s.id, s]));
        const seenSectionIds = new Set<string>();
        const orderedSections: SectionModel[] = [];
        for (const p of newPages) {
          const s = sectionById.get(p.sectionId);
          if (s && !seenSectionIds.has(s.id)) {
            seenSectionIds.add(s.id);
            orderedSections.push(s);
          }
        }
        for (const s of combinedSections) {
          if (!seenSectionIds.has(s.id)) {
            seenSectionIds.add(s.id);
            orderedSections.push(s);
          }
        }

        return {
          ...prev,
          pages: newPages,
          sections: orderedSections,
        };
      });
    },
    []
  );

  const applyPageBorders = useCallback(
    (
      borderConfig: PageBorderConfig,
      applyTo: "document" | "section" | "page" | "firstPage" | "exceptFirstPage",
      targetPageId?: string,
      targetSectionId?: string
    ) => {
      setModel((prev) => {
        const pageId = targetPageId || activePage || prev.pages[0]?.id;
        const targetPage = prev.pages.find((p) => p.id === pageId);
        const sectionId =
          targetSectionId || targetPage?.sectionId || prev.sections[0]?.id;

        if (applyTo === "document") {
          return {
            ...prev,
            sections: prev.sections.map((sec) => ({
              ...sec,
              pageBorders: { ...borderConfig, applyTo: "document" },
            })),
            pages: prev.pages.map((p) => {
              if (p.pageBorders) {
                const rest = { ...p };
                delete rest.pageBorders;
                return rest;
              }
              return p;
            }),
          };
        }

        if (
          applyTo === "section" ||
          applyTo === "firstPage" ||
          applyTo === "exceptFirstPage"
        ) {
          return {
            ...prev,
            sections: prev.sections.map((sec) =>
              sec.id === sectionId
                ? { ...sec, pageBorders: { ...borderConfig, applyTo } }
                : sec
            ),
            pages: prev.pages.map((p) => {
              if (p.sectionId === sectionId && p.pageBorders) {
                const rest = { ...p };
                delete rest.pageBorders;
                return rest;
              }
              return p;
            }),
          };
        }

        if (applyTo === "page") {
          return {
            ...prev,
            pages: prev.pages.map((p) =>
              p.id === pageId
                ? { ...p, pageBorders: { ...borderConfig, applyTo: "page" } }
                : p
            ),
          };
        }

        return prev;
      });
    },
    [activePage]
  );

  /* ============================================================
     Save
  ============================================================ */

  const save = useCallback(
    (customTitle?: string) => {
      setModel((currentModel) => {
        const synced = syncActiveDomToDoc(currentModel);
        const titleToSave =
          customTitle !== undefined && customTitle.trim() !== ""
            ? customTitle.trim()
            : synced.title || "Untitled Document";

        const now = Date.now();
        const saved: DocumentModel = {
          ...synced,
          title: titleToSave,
          savedAt: now,
          metadata: {
            ...(synced.metadata || {}),
            title: titleToSave,
            author: synced.metadata?.author || "User",
            createdDate: synced.metadata?.createdDate || now,
            modifiedDate: now,
          },
        };

        try {
          // 1. Snapshot
          storeOptionalDocumentSnapshot(saved);
          cleanFingerprintsRef.current[saved.id] = getDocContentFingerprint(saved);

          // 2. Update saved documents list without duplicates
          const existingSaved = getStoredSavedDocuments();
          const docIndex = existingSaved.findIndex((d) => d.id === saved.id);
          let nextSaved: DocumentModel[];
          if (docIndex >= 0) {
            nextSaved = [
              ...existingSaved.slice(0, docIndex),
              saved,
              ...existingSaved.slice(docIndex + 1),
            ];
          } else {
            nextSaved = [saved, ...existingSaved];
          }
          nextSaved = nextSaved.slice(0, MAX_DOCUMENTS);

          // 3. Persist active document and saved documents safely
          persistDocumentStorage(saved, nextSaved);
          setSavedDocuments(nextSaved);

          // 4. Update history without duplicate IDs
          const historyItems = getInitialHistory().filter((h) => h.id !== saved.id);
          historyItems.unshift({
            id: saved.id,
            title: saved.title,
            savedAt: saved.savedAt!,
          });

          const latest = historyItems.slice(0, 50);
          localStorage.setItem(
            HISTORY_KEY,
            JSON.stringify(latest)
          );
          setHistory(latest);
        } catch {
          // ignore
        }

        return saved;
      });
    },
    []
  );

  /* ============================================================
     Save As
  ============================================================ */

  const saveAs = useCallback(
    (title: string) => {
      setModel((currentModel) => {
        const synced = syncActiveDomToDoc(currentModel);
        const titleToSave = title.trim() || "Untitled Document";
        const now = Date.now();

        const saved: DocumentModel = {
          ...synced,
          title: titleToSave,
          savedAt: now,
          metadata: {
            ...(synced.metadata || {}),
            title: titleToSave,
            author: synced.metadata?.author || "User",
            createdDate: synced.metadata?.createdDate || now,
            modifiedDate: now,
          },
        };

        try {
          storeOptionalDocumentSnapshot(saved);
          cleanFingerprintsRef.current[saved.id] = getDocContentFingerprint(saved);

          const existingSaved = getStoredSavedDocuments();
          const docIndex = existingSaved.findIndex((d) => d.id === currentModel.id);
          let nextSaved: DocumentModel[];
          if (docIndex >= 0) {
            // Update current document in place - prevents creating an extra duplicate document in Document Section
            nextSaved = [
              ...existingSaved.slice(0, docIndex),
              saved,
              ...existingSaved.slice(docIndex + 1),
            ];
          } else {
            // If not found in existingSaved, filter out any unsaved entry with matching id before adding
            const filtered = existingSaved.filter((d) => d.id !== currentModel.id);
            nextSaved = [saved, ...filtered];
            if (nextSaved.length > MAX_DOCUMENTS) {
              const oldestDoc = findOldestDocument(nextSaved.filter((d) => d.id !== saved.id));
              if (oldestDoc) {
                nextSaved = nextSaved.filter((d) => d.id !== oldestDoc.id);
              }
            }
          }
          nextSaved = nextSaved.slice(0, MAX_DOCUMENTS);

          persistDocumentStorage(saved, nextSaved);
          setSavedDocuments(nextSaved);

          const historyItems = getInitialHistory().filter((h) => h.id !== saved.id);
          historyItems.unshift({
            id: saved.id,
            title: saved.title,
            savedAt: saved.savedAt!,
          });

          const latest = historyItems.slice(0, 50);
          localStorage.setItem(
            HISTORY_KEY,
            JSON.stringify(latest)
          );
          setHistory(latest);
        } catch {
          // ignore
        }

        return saved;
      });
    },
    []
  );

  /* ============================================================
     Load Document
  ============================================================ */

  const loadDocument = useCallback((documentId: string) => {
    setModel((currentModel) => {
      try {
        const syncedCurrent = syncActiveDomToDoc(currentModel);
        const savedList = getStoredSavedDocuments();

        // 1. Always preserve current active model in list before switching
        const existingIdx = savedList.findIndex((d) => d.id === syncedCurrent.id);
        let nextSaved: DocumentModel[];
        if (existingIdx >= 0) {
          nextSaved = [...savedList];
          nextSaved[existingIdx] = syncedCurrent;
        } else {
          nextSaved = [syncedCurrent, ...savedList];
        }

        // 2. Find target document to load
        let target = nextSaved.find((d) => d.id === documentId);
        if (!target) {
          // Fallback to snapshots
          for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (!key || !key.startsWith(`editor_snapshot.${documentId}.`)) continue;
            const raw = localStorage.getItem(key);
            if (!raw) continue;
            target = JSON.parse(raw) as DocumentModel;
            nextSaved = [...nextSaved, target];
            break;
          }
        }

        if (target) {
          const normalizedTarget = normalizeDoc(target);
          if (cleanFingerprintsRef.current[normalizedTarget.id] === undefined && normalizedTarget.savedAt) {
            cleanFingerprintsRef.current[normalizedTarget.id] = getDocContentFingerprint(normalizedTarget);
          }
          persistDocumentStorage(normalizedTarget, nextSaved);
          setSavedDocuments(nextSaved);
          setActivePage(normalizedTarget.pages[0]?.id ?? null);
          return normalizedTarget;
        }

        persistSavedDocuments(nextSaved);
        setSavedDocuments(nextSaved);
      } catch {
        // ignore
      }
      return currentModel;
    });
  }, []);

  /* ============================================================
     Restore Document
  ============================================================ */

  const restore = useCallback((documentId: string) => {
    loadDocument(documentId);
  }, [loadDocument]);

  /* ============================================================
     Create New Document (Temporary / Unsaved) - Max 10 Documents
  ============================================================ */

  const createNewDocument = useCallback((customTitle?: string) => {
    const fresh = createEmptyDocument();
    fresh.title =
      customTitle && customTitle.trim() ? customTitle.trim() : "Untitled Document";
    if (fresh.metadata) {
      fresh.metadata.title = fresh.title;
    }

    setModel((currentModel) => {
      try {
        const syncedCurrent = syncActiveDomToDoc(currentModel);
        const savedList = getStoredSavedDocuments();

        // 1. Preserve current document in list with latest content
        const existingIdx = savedList.findIndex((d) => d.id === syncedCurrent.id);
        let baseList: DocumentModel[];
        if (existingIdx >= 0) {
          baseList = [...savedList];
          baseList[existingIdx] = syncedCurrent;
        } else {
          baseList = [syncedCurrent, ...savedList];
        }

        // Deduplicate baseList and exclude any doc matching fresh.id
        const seenIds = new Set<string>();
        const uniqueBaseList: DocumentModel[] = [];
        for (const doc of baseList) {
          if (doc && doc.id && doc.id !== fresh.id && !seenIds.has(doc.id)) {
            seenIds.add(doc.id);
            uniqueBaseList.push(doc);
          }
        }

        // 2. Enforce MAX_DOCUMENTS (10):
        // If current count is >= 10, identify and delete the single oldest document(s)
        // so that adding fresh leaves the total count at exactly MAX_DOCUMENTS (10).
        const targetRetainCount = MAX_DOCUMENTS - 1; // 9
        let prunedList = [...uniqueBaseList];

        while (prunedList.length > targetRetainCount) {
          const oldestDoc = findOldestDocument(prunedList);
          if (!oldestDoc) break;

          // Remove only the oldest document
          prunedList = prunedList.filter((d) => d.id !== oldestDoc.id);

          // Clean up snapshots for the deleted oldest document
          for (let i = localStorage.length - 1; i >= 0; i--) {
            const key = localStorage.key(i);
            if (key && key.startsWith(`editor_snapshot.${oldestDoc.id}.`)) {
              localStorage.removeItem(key);
            }
          }

          // Clean up history for the deleted oldest document
          try {
            const nextHistory = getInitialHistory().filter((h) => h.id !== oldestDoc.id);
            localStorage.setItem(HISTORY_KEY, JSON.stringify(nextHistory));
            setHistory(nextHistory);
          } catch {
            // ignore
          }
        }

        // 3. Prepend fresh document to the document list
        const nextSaved = [fresh, ...prunedList].slice(0, MAX_DOCUMENTS);

        persistDocumentStorage(fresh, nextSaved);
        setSavedDocuments(nextSaved);
      } catch {
        // ignore
      }

      setActivePage(fresh.pages[0]?.id ?? null);
      return fresh;
    });
  }, []);

  /* ============================================================
     Insert Uploaded Document (Max 10 Documents, Oldest Pruned)
  ============================================================ */

  const insertUploadedDocument = useCallback(
    (
      title: string,
      pagesHtml: string[],
      pageLayout?: ImportedPageLayout,
      pageLayouts?: ImportedPageLayout[],
      pageBreaks?: boolean[],
    ): DocumentModel => {
      const pickNonNeg = (val: unknown, fallback: number): number =>
        typeof val === "number" && Number.isFinite(val) && val >= 0 ? val : fallback;
      const defaultSection = createDefaultSection("section_1");
      const validPages =
        pagesHtml.length > 0
          ? pagesHtml.map((h) => (h && h.trim() ? h.trim() : DEFAULT_HTML))
          : [DEFAULT_HTML];

      const importedSections = new Map<string, SectionModel>();
      const newPages: PageModel[] = validPages.map((_, index) => {
        const isManualBreak = Boolean(pageBreaks?.[index]);
        const layout = pageLayouts?.[index] ?? pageLayout;
        if (!layout) {
          return {
            id: "page_" + uid(),
            sectionId: defaultSection.id,
            manualBreak: isManualBreak,
          };
        }

        const layoutKey = JSON.stringify(layout);
        let section = importedSections.get(layoutKey);
        if (!section) {
          const sectionId = `section_${importedSections.size + 1}`;
          const defaultMargin = { top: 96, bottom: 96, left: 96, right: 96 };
          const resolvedMarginConfig = {
            top: pickNonNeg(layout.marginConfig?.top, defaultMargin.top),
            bottom: pickNonNeg(layout.marginConfig?.bottom, defaultMargin.bottom),
            left: pickNonNeg(layout.marginConfig?.left, defaultMargin.left),
            right: pickNonNeg(layout.marginConfig?.right, defaultMargin.right),
          };
          section = {
            ...defaultSection,
            id: sectionId,
            orientation: layout.orientation,
            paperSize: layout.paperSize,
            paperSizeConfig: layout.paperSize,
            marginPreset: layout.mirroredMargins ? "mirrored" : "custom",
            importedLayout: true,
            marginConfig: resolvedMarginConfig,
            gutter: pickNonNeg(layout.gutter, 0),
            header: layout.headerHtml ?? "",
            footer: layout.footerHtml ?? "",
            headerHtml: layout.headerHtml,
            footerHtml: layout.footerHtml,
            firstHeader: layout.firstHeaderHtml ?? layout.headerHtml ?? "",
            firstFooter: layout.firstFooterHtml ?? layout.footerHtml ?? "",
            evenHeader: layout.evenHeaderHtml ?? layout.headerHtml ?? "",
            evenFooter: layout.evenFooterHtml ?? layout.footerHtml ?? "",
            firstHeaderHtml: layout.firstHeaderHtml,
            firstFooterHtml: layout.firstFooterHtml,
            evenHeaderHtml: layout.evenHeaderHtml,
            evenFooterHtml: layout.evenFooterHtml,
            differentFirstPage: layout.differentFirstPage ?? false,
            differentOddEven: layout.differentOddEven ?? false,
            showPageNumbers: false,
            headerTopDistance: pickNonNeg(layout.headerTopDistance, 48),
            footerBottomDistance: pickNonNeg(layout.footerBottomDistance, 48),
          };
          importedSections.set(layoutKey, section);
        }
        return {
          id: "page_" + uid(),
          sectionId: section.id,
          manualBreak: isManualBreak,
        };
      });

      const sections = importedSections.size ? Array.from(importedSections.values()) : [defaultSection];

      const newPageHtml: Record<string, string> = {};
      newPages.forEach((p, idx) => {
        newPageHtml[p.id] = validPages[idx];
      });

      const docTitle = title && title.trim() ? title.trim() : "Uploaded Document";
      const now = Date.now();

      const freshDoc: DocumentModel = {
        id: "doc_" + uid(),
        title: docTitle,
        pages: newPages,
        sections: sections.map((section) => ({
          ...section,
          showPageNumbers: false,
          pageNumberPosition: section.pageNumberPosition,
          pageNumberAlignment: section.pageNumberAlignment || "right",
          pageNumberFormat: section.pageNumberFormat || "1",
        })),
        pageHtml: newPageHtml,
        styleOverrides: {},
        savedAt: now,
        metadata: {
          title: docTitle,
          author: "User",
          createdDate: now,
          modifiedDate: now,
        },
      };

      const syncedCurrent = syncActiveDomToDoc(model);
      const savedList = getStoredSavedDocuments();
      const currentIndex = savedList.findIndex((doc) => doc.id === syncedCurrent.id);
      const baseList = [...savedList];
      if (currentIndex >= 0) baseList[currentIndex] = syncedCurrent;
      else baseList.unshift(syncedCurrent);

      const seenIds = new Set<string>();
      const uniqueList = baseList.filter((doc) => {
        if (!doc?.id || doc.id === freshDoc.id || seenIds.has(doc.id)) return false;
        seenIds.add(doc.id);
        return true;
      });
      let retained = [...uniqueList];
      while (retained.length > MAX_DOCUMENTS - 1) {
        const oldestDoc = findOldestDocument(retained);
        if (!oldestDoc) break;
        retained = retained.filter((doc) => doc.id !== oldestDoc.id);
      }
      const nextSaved = [freshDoc, ...retained];

      const retainedIds = new Set(retained.map((doc) => doc.id));
      const prunedIds = new Set(uniqueList.filter((doc) => !retainedIds.has(doc.id)).map((doc) => doc.id));
      for (let index = localStorage.length - 1; index >= 0; index -= 1) {
        const key = localStorage.key(index);
        if (key && Array.from(prunedIds).some((id) => key.startsWith(`editor_snapshot.${id}.`))) {
          localStorage.removeItem(key);
        }
      }

      // Safely persist active document and saved documents list without failing upload on storage quota limits
      persistDocumentStorage(freshDoc, nextSaved);
      cleanFingerprintsRef.current[freshDoc.id] = getDocContentFingerprint(freshDoc);

      setModel(freshDoc);
      setSavedDocuments(nextSaved);
      setActivePage(freshDoc.pages[0]?.id ?? null);
      const latest = getInitialHistory().filter((entry) => !prunedIds.has(entry.id) && entry.id !== freshDoc.id);
      latest.unshift({ id: freshDoc.id, title: freshDoc.title, savedAt: freshDoc.savedAt! });
      const nextHistory = latest.slice(0, 50);
      try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(nextHistory));
      } catch {
        // The imported document itself is already persisted in the active and
        // File Manager records above. History metadata is optional.
      }
      setHistory(nextHistory);

      return freshDoc;
    },
    [model]
  );

  /* ============================================================
     Unsaved Changes Check & Close Document
  ============================================================ */

  const hasUnsavedChanges = useCallback(
    (documentId?: string): boolean => {
      const currentModel = modelRef.current;
      const targetId = documentId || currentModel.id;
      let targetDoc: DocumentModel | undefined;

      if (targetId === currentModel.id) {
        targetDoc = syncActiveDomToDoc(currentModel);
      } else {
        targetDoc = savedDocumentsRef.current.find((d) => d.id === targetId);
        if (!targetDoc) {
          targetDoc = getStoredSavedDocuments().find((d) => d.id === targetId);
        }
      }

      if (!targetDoc) return false;

      if (!targetDoc.savedAt) {
        return true;
      }

      const cleanFingerprint = cleanFingerprintsRef.current[targetDoc.id];
      if (cleanFingerprint !== undefined) {
        return getDocContentFingerprint(targetDoc) !== cleanFingerprint;
      }

      return false;
    },
    []
  );

  const closeDocument = useCallback(
    (documentId: string, options?: { saveChanges?: boolean }): boolean => {
      const currentModel = modelRef.current;
      const syncedCurrent = syncActiveDomToDoc(currentModel);
      const storedList = getStoredSavedDocuments();
      const baseList = storedList.length > 0 ? storedList : [...savedDocumentsRef.current];

      const workingList = [...baseList];
      const activeIdx = workingList.findIndex((d) => d.id === syncedCurrent.id);
      if (activeIdx >= 0) {
        workingList[activeIdx] = syncedCurrent;
      } else {
        workingList.unshift(syncedCurrent);
      }

      const targetDoc =
        documentId === syncedCurrent.id
          ? syncedCurrent
          : workingList.find((d) => d.id === documentId);

      if (!targetDoc) return false;

      if (options?.saveChanges) {
        const now = Date.now();
        const titleToSave =
          targetDoc.title && targetDoc.title.trim() !== ""
            ? targetDoc.title.trim()
            : "Untitled Document";

        const savedDoc: DocumentModel = {
          ...targetDoc,
          title: titleToSave,
          savedAt: now,
          metadata: {
            ...(targetDoc.metadata || {}),
            title: titleToSave,
            author: targetDoc.metadata?.author || "User",
            createdDate: targetDoc.metadata?.createdDate || now,
            modifiedDate: now,
          },
        };

        try {
          const serialized = JSON.stringify(savedDoc);
          const snapshotKey = `editor_snapshot.${savedDoc.id}.${savedDoc.savedAt}`;
          try {
            localStorage.setItem(snapshotKey, serialized);
          } catch {
            for (let i = localStorage.length - 1; i >= 0; i--) {
              const k = localStorage.key(i);
              if (k && k.startsWith(`editor_snapshot.${savedDoc.id}.`)) {
                localStorage.removeItem(k);
              }
            }
            localStorage.setItem(snapshotKey, serialized);
          }

          const historyItems = getInitialHistory().filter((h) => h.id !== savedDoc.id);
          historyItems.unshift({
            id: savedDoc.id,
            title: savedDoc.title,
            savedAt: savedDoc.savedAt!,
          });
          const latestHistory = historyItems.slice(0, 50);
          localStorage.setItem(HISTORY_KEY, JSON.stringify(latestHistory));
          setHistory(latestHistory);
          cleanFingerprintsRef.current[savedDoc.id] = getDocContentFingerprint(savedDoc);
        } catch {
          return false;
        }
      }

      const nextOpen = workingList.filter((d) => d.id !== documentId);
      delete cleanFingerprintsRef.current[documentId];

      if (syncedCurrent.id === documentId) {
        if (nextOpen.length > 0) {
          const nextDoc = normalizeDoc(nextOpen[0]);
          persistActiveDocument(nextDoc);
          persistSavedDocuments(nextOpen);
          modelRef.current = nextDoc;
          savedDocumentsRef.current = nextOpen;
          setSavedDocuments(nextOpen);
          setActivePage(nextDoc.pages[0]?.id ?? null);
          setModel(nextDoc);
        } else {
          const fresh = createEmptyDocument();
          persistActiveDocument(fresh);
          persistSavedDocuments([fresh]);
          modelRef.current = fresh;
          savedDocumentsRef.current = [fresh];
          setSavedDocuments([fresh]);
          setActivePage(fresh.pages[0]?.id ?? null);
          setModel(fresh);
        }
      } else {
        persistActiveDocument(syncedCurrent);
        persistSavedDocuments(nextOpen);
        savedDocumentsRef.current = nextOpen;
        setSavedDocuments(nextOpen);
        if (syncedCurrent !== currentModel) {
          modelRef.current = syncedCurrent;
          setModel(syncedCurrent);
        }
      }

      return true;
    },
    []
  );

  /* ============================================================
     Delete Document
  ============================================================ */

  const deleteDocument = useCallback(
    (documentId: string) => {
      try {
        delete cleanFingerprintsRef.current[documentId];
        const savedList = getStoredSavedDocuments();
        const nextSaved = savedList.filter((d) => d.id !== documentId);
        persistSavedDocuments(nextSaved);
        setSavedDocuments(nextSaved);

        // Remove snapshots
        for (let i = localStorage.length - 1; i >= 0; i--) {
          const key = localStorage.key(i);
          if (key && key.startsWith(`editor_snapshot.${documentId}.`)) {
            localStorage.removeItem(key);
          }
        }

        // Clean from history
        const nextHistory = getInitialHistory().filter((h) => h.id !== documentId);
        try {
          localStorage.setItem(HISTORY_KEY, JSON.stringify(nextHistory));
        } catch {
          // ignore
        }
        setHistory(nextHistory);

        // If the deleted document is currently active
        setModel((currentModel) => {
          if (currentModel.id === documentId) {
            if (nextSaved.length > 0) {
              const nextDoc = nextSaved[0];
              setActivePage(nextDoc.pages[0]?.id ?? null);
              persistActiveDocument(nextDoc);
              return nextDoc;
            } else {
              const fresh = createEmptyDocument();
              cleanFingerprintsRef.current[fresh.id] = getDocContentFingerprint(fresh);
              setActivePage(fresh.pages[0]?.id ?? null);
              persistDocumentStorage(fresh, [fresh]);
              setSavedDocuments([fresh]);
              return fresh;
            }
          }
          return currentModel;
        });
      } catch {
        // ignore
      }
    },
    []
  );

  /* ============================================================
     Reset Document
  ============================================================ */

  const resetDocument = useCallback(() => {
    setModel((prev) => {
      const section = createDefaultSection();
      const page: PageModel = {
        id: "page_" + uid(),
        sectionId: section.id,
      };
      const resetModel: DocumentModel = {
        ...prev,
        pages: [page],
        sections: [section],
        pageHtml: {
          [page.id]: DEFAULT_HTML,
        },
      };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(resetModel));
      } catch {
        // ignore
      }
      setActivePage(page.id);
      return resetModel;
    });
  }, []);

  /* ============================================================
     Import Document Pages (Atomic multi-page document insertion)
  ============================================================ */

  const importDocumentPages = useCallback(
    (
      title: string,
      pagesHtml: string[],
      options?: {
        insertPosition?: "append" | "afterActive" | "replace";
        autoEnablePageNumbers?: boolean;
        pageLayout?: ImportedPageLayout;
        pageLayouts?: ImportedPageLayout[];
        pageBreaks?: boolean[];
      }
    ) => {
      setModel((prev) => {
        const pickNonNeg = (val: unknown, fallback: number): number =>
          typeof val === "number" && Number.isFinite(val) && val >= 0 ? val : fallback;
        const defaultSection = prev.sections[0] || createDefaultSection("section_1");
        const validPages =
          pagesHtml.length > 0
            ? pagesHtml.map((h) => (h && h.trim() ? h.trim() : DEFAULT_HTML))
            : [DEFAULT_HTML];

        const importedSections = new Map<string, SectionModel>();
        const newPages: PageModel[] = validPages.map((_, index) => {
          const isManualBreak = Boolean(options?.pageBreaks?.[index]);
          const layout = options?.pageLayouts?.[index] ?? options?.pageLayout;
          if (!layout) {
            return { id: "page_" + uid(), sectionId: defaultSection.id, manualBreak: isManualBreak };
          }

          const layoutKey = JSON.stringify(layout);
          let section = importedSections.get(layoutKey);
          if (!section) {
            const sectionId = `section_imported_${uid()}`;
            const defaultMargin = { top: 96, bottom: 96, left: 96, right: 96 };
            const resolvedMarginConfig = {
              top: pickNonNeg(layout.marginConfig?.top, defaultMargin.top),
              bottom: pickNonNeg(layout.marginConfig?.bottom, defaultMargin.bottom),
              left: pickNonNeg(layout.marginConfig?.left, defaultMargin.left),
              right: pickNonNeg(layout.marginConfig?.right, defaultMargin.right),
            };
            section = {
              ...defaultSection,
              id: sectionId,
              orientation: layout.orientation,
              paperSize: layout.paperSize,
              paperSizeConfig: layout.paperSize,
              marginPreset: layout.mirroredMargins ? "mirrored" : "custom",
              importedLayout: true,
              marginConfig: resolvedMarginConfig,
              gutter: pickNonNeg(layout.gutter, 0),
              header: layout.headerHtml ?? "",
              footer: layout.footerHtml ?? "",
              headerHtml: layout.headerHtml,
              footerHtml: layout.footerHtml,
              firstHeader: layout.firstHeaderHtml ?? layout.headerHtml ?? "",
              firstFooter: layout.firstFooterHtml ?? layout.footerHtml ?? "",
              evenHeader: layout.evenHeaderHtml ?? layout.headerHtml ?? "",
              evenFooter: layout.evenFooterHtml ?? layout.footerHtml ?? "",
              firstHeaderHtml: layout.firstHeaderHtml,
              firstFooterHtml: layout.firstFooterHtml,
              evenHeaderHtml: layout.evenHeaderHtml,
              evenFooterHtml: layout.evenFooterHtml,
              differentFirstPage: layout.differentFirstPage ?? false,
              differentOddEven: layout.differentOddEven ?? false,
              showPageNumbers: options?.autoEnablePageNumbers ?? false,
              headerTopDistance: pickNonNeg(layout.headerTopDistance, 48),
              footerBottomDistance: pickNonNeg(layout.footerBottomDistance, 48),
            };
            importedSections.set(layoutKey, section);
          }
          return { id: "page_" + uid(), sectionId: section.id, manualBreak: isManualBreak };
        });

        const newPageHtml: Record<string, string> = {};
        newPages.forEach((p, idx) => {
          newPageHtml[p.id] = validPages[idx];
        });

        // Determine if existing document has user-added content
        const isDocEmpty = (doc: DocumentModel): boolean => {
          if (doc.pages.length > 1) return false;
          const firstId = doc.pages[0]?.id;
          if (!firstId) return true;
          const html = doc.pageHtml[firstId];
          if (!html) return true;
          const clean = html
            .replace(/<[^>]+>/g, "")
            .replace(/&nbsp;/g, " ")
            .trim();
          const hasMedia = /<img|<table|<iframe|<svg/i.test(html);
          return clean.length === 0 && !hasMedia;
        };

        const existingIsEmpty = isDocEmpty(prev);
        const mode = options?.insertPosition || (existingIsEmpty ? "replace" : "afterActive");

        let combinedPages: PageModel[];
        let combinedPageHtml: Record<string, string>;

        if (mode === "replace" || existingIsEmpty) {
          combinedPages = newPages;
          combinedPageHtml = newPageHtml;
        } else if (mode === "afterActive") {
          const activeIdx = prev.pages.findIndex((p) => p.id === activePage);
          if (activeIdx >= 0) {
            combinedPages = [
              ...prev.pages.slice(0, activeIdx + 1),
              ...newPages,
              ...prev.pages.slice(activeIdx + 1),
            ];
          } else {
            combinedPages = [...prev.pages, ...newPages];
          }
          combinedPageHtml = { ...prev.pageHtml, ...newPageHtml };
        } else {
          // "append"
          combinedPages = [...prev.pages, ...newPages];
          combinedPageHtml = { ...prev.pageHtml, ...newPageHtml };
        }

        const newSectionsList = Array.from(importedSections.values());
        const combinedSections =
          mode === "replace" || existingIsEmpty
            ? newSectionsList.length > 0
              ? newSectionsList
              : prev.sections.length > 0
                ? prev.sections
                : [defaultSection]
            : [
                ...(prev.sections.length > 0 ? prev.sections : [defaultSection]),
                ...newSectionsList,
              ];

        const updatedSections = combinedSections.map((sec) => ({
          ...sec,
          showPageNumbers: options?.autoEnablePageNumbers ?? sec.showPageNumbers,
          pageNumberPosition: sec.pageNumberPosition || "footer",
          pageNumberAlignment: sec.pageNumberAlignment || "right",
          pageNumberFormat: sec.pageNumberFormat || "1",
        }));

        const newModel: DocumentModel = {
          ...prev,
          title: existingIsEmpty
            ? title.trim() || prev.title || "Uploaded Document"
            : prev.title,
          pages: combinedPages,
          sections: updatedSections,
          pageHtml: combinedPageHtml,
          savedAt: Date.now(),
        };

        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(newModel));
        } catch {
          // ignore
        }

        // Keep savedDocuments synchronized
        setSavedDocuments((prevList) => {
          const list = [...prevList];
          const idx = list.findIndex((d) => d.id === newModel.id);
          if (idx >= 0) {
            list[idx] = newModel;
          } else {
            list.unshift(newModel);
          }
          const capped = list.slice(0, MAX_DOCUMENTS);
          try {
            localStorage.setItem(SAVED_DOCS_KEY, JSON.stringify(capped));
          } catch {
            // ignore
          }
          return capped;
        });

        setActivePage(newPages[0]?.id || combinedPages[0]?.id || null);
        return newModel;
      });
    },
    [activePage]
  );

  /* ============================================================
     Provider Return
  ============================================================ */

  return (
    <DocumentContext.Provider
      value={{
        model,
        setModel,
        activePage,
        history,
        savedDocuments,
        setActivePage,
        setPageHtml,
        updateTitle,
        updateStyleOverride,
        revertStyleOverride,
        addPage,
        pendingFocusPageId,
        clearPendingFocusPageId,
        removePage,
        addSection,
        updateSection,
        updateAllSections,
        updatePage,
        applySectionPatchToPage,
        applyPageBorders,
        save,
        saveAs,
        restore,
        loadDocument,
        deleteDocument,
        closeDocument,
        hasUnsavedChanges,
        createNewDocument,
        insertDocument: createNewDocument,
        insertUploadedDocument,
        resetDocument,
        refreshHistory,
        importDocumentPages,
      }}
    >
      {children}
    </DocumentContext.Provider>
  );

}

/* ============================================================
   Hook
============================================================ */

export function useDocumentModel() {
  const context = useContext(DocumentContext);

  if (!context) {
    throw new Error(
      "useDocumentModel must be used inside DocumentModelProvider"
    );
  }

  return context;
}
