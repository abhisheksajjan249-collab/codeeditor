/**Purpose:**
Provides the main header/navigation bar for the document editor.

**What it does:**

* Renders the application logo using `HeaderLogo`.
* Displays header-level actions using `HeaderActions`.
* Displays the logged-in user's information using `UserProfile`.
* Uses a flexible layout to keep the logo on the left and actions/profile on the right.
* Supports both **light and dark themes**.
* Maintains a fixed header height and bottom border for consistent editor layout.

**Component Flow:**

```text
EditorHeader
│
├── HeaderLogo
│
├── Flexible Space
│
├── HeaderActions
│
└── UserProfile
```

**Backend:**
No direct API/backend communication. 
It is a UI layout component that composes reusable header components.
*/
import { useState, useRef, useEffect } from "react";

import {
  Save,
  FileDown,
  FileText,
  FilePlus2,
  CheckCircle2,
  Upload,
  ShieldAlert,
  AlertCircle,
} from "lucide-react";

import { parseUploadedFile, type ImportedPageLayout } from "../../utils/fileImportUtil";
import { documentService } from "../../services/documentService";
import { printService } from "../../services/printService";

import { Button } from "@/shared/components/ui/button";


import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogTrigger,
} from "@/shared/components/ui/dialog";

import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";

import { useDocumentModel, MAX_DOCUMENTS, type DocumentModel } from "../../store/documentModel";
import { useEditor } from "../../context/EditorContext";

export default function HeaderActions() {
  const {
    model,
    save,
    saveAs,
    setActivePage,
    insertUploadedDocument,
    savedDocuments,
  } = useDocumentModel();

  const {
    editorRef,
    setIsEditable,
    pendingPermissionFile,
    setPendingPermissionFile,
  } = useEditor();

  const [savedFlash, setSavedFlash] =
    useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [saveAsOpen, setSaveAsOpen] =
    useState(false);

  const [saveAsName, setSaveAsName] =
    useState(model.title);

  useEffect(() => {
    const onSaved = () => {
      setSavedFlash(true);
      window.setTimeout(() => {
        setSavedFlash(false);
      }, 1500);
    };
    const onOpenSaveAs = () => {
      setSaveAsName(model.title);
      setSaveAsOpen(true);
    };
    window.addEventListener("editor:saved", onSaved);
    window.addEventListener("editor:open-save-as", onOpenSaveAs);
    return () => {
      window.removeEventListener("editor:saved", onSaved);
      window.removeEventListener("editor:open-save-as", onOpenSaveAs);
    };
  }, [model.title]);

  // Document Limit Alert for Upload (Max 10 Documents)
  const [showLimitAlert, setShowLimitAlert] = useState(false);
  const [pendingUpload, setPendingUpload] = useState<{
    title: string;
    pagesToImport: string[];
    fileName: string;
    pageLayout?: ImportedPageLayout;
    pageLayouts?: ImportedPageLayout[];
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadSequenceRef = useRef(0);
  const confirmingUploadRef = useRef(false);
  const existingDocCountRef = useRef(0);

  const uniqueDocIds = new Set(savedDocuments.map((d) => d.id));
  if (model?.id) {
    uniqueDocIds.add(model.id);
  }
  existingDocCountRef.current = uniqueDocIds.size;

  const handleUploadClick = () => {
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
      fileInputRef.current.click();
    }
  };

  const executeUpload = (
    title: string,
    pagesToImport: string[],
    pageLayout?: ImportedPageLayout,
    pageLayouts?: ImportedPageLayout[],
  ) => {
    insertUploadedDocument(title, pagesToImport, pageLayout, pageLayouts);
    setIsEditable(true);
    setPendingPermissionFile(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const handleFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];

    // Reset the file input so the same file can be uploaded again
    e.target.value = "";

    if (!file) return;

    const fileName = file.name.trim();
    const extension = fileName.toLowerCase().split(".").pop() || "";

    const supportedExtensions = [
      "pdf",
      "docx",
      "doc",
      "html",
      "htm",
      "txt",
      "text",
      "md",
      "markdown",
      "json",
      "rtf",
    ];

    if (!supportedExtensions.includes(extension)) {
      setUploadError("Unsupported file format.");
      return;
    }

    const sequence = ++uploadSequenceRef.current;

    setUploadError(null);
    setPendingUpload(null);
    setShowLimitAlert(false);
    setUploading(true);

    try {
      // PDF files must be supported by parseUploadedFile
      const {
        title,
        html,
        pages,
        pageLayout,
        pageLayouts,
      } = await parseUploadedFile(file);

      if (sequence !== uploadSequenceRef.current) return;

      const pagesToImport =
        pages && pages.length > 0
          ? pages
          : [html || "<p><br/></p>"];

      const docTitle =
        title || file.name.replace(/\.[^/.]+$/, "");

      if (existingDocCountRef.current >= MAX_DOCUMENTS) {
        confirmingUploadRef.current = false;
        setPendingUpload({
          title: docTitle,
          pagesToImport,
          fileName: file.name,
          pageLayout,
          pageLayouts,
        });
        setShowLimitAlert(true);
        return;
      }

      executeUpload(
        docTitle,
        pagesToImport,
        pageLayout,
        pageLayouts
      );
    } catch (err) {
      console.error("Error processing uploaded document:", err);

      if (sequence === uploadSequenceRef.current) {
        setUploadError(
          err instanceof Error
            ? err.message
            : "Unable to process the uploaded document."
        );
      }
    } finally {
      if (sequence === uploadSequenceRef.current) {
        setUploading(false);
      }
    }
  };

  const handleConfirmUpload = () => {
    if (confirmingUploadRef.current || !pendingUpload) return;
    confirmingUploadRef.current = true;
    const { title, pagesToImport, pageLayout, pageLayouts } = pendingUpload;
    setShowLimitAlert(false);
    setPendingUpload(null);
    try {
      executeUpload(title, pagesToImport, pageLayout, pageLayouts);
    } catch (err) {
      confirmingUploadRef.current = false;
      console.error("Error saving imported document:", err);
      setUploadError(err instanceof Error ? err.message : "The document could not be saved.");
    }
  };

  const handleCancelUpload = () => {
    confirmingUploadRef.current = false;
    setShowLimitAlert(false);
    setPendingUpload(null);
  };

  const handleEnableEditing = () => {
    setIsEditable(true);
    setPendingPermissionFile(null);
    setSavedFlash(true);
    setTimeout(() => setSavedFlash(false), 2000);

    const firstPageId = model.pages[0]?.id;
    if (firstPageId) {
      setActivePage(firstPageId);
    }

    setTimeout(() => {
      const firstPageEl = firstPageId
        ? (document.querySelector(
          `section[data-page-id="${firstPageId}"] [contenteditable="true"]`
        ) as HTMLElement | null)
        : null;

      const editor =
        firstPageEl ||
        editorRef.current ||
        (document.querySelector('[contenteditable="true"]') as HTMLElement | null);

      if (editor) {
        editor.focus();
        try {
          const sel = window.getSelection();
          if (sel) {
            const range = document.createRange();
            range.selectNodeContents(editor);
            range.collapse(true); // Place cursor at the start of page 1
            sel.removeAllRanges();
            sel.addRange(range);
          }
        } catch {
          // ignore
        }
        editor.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }, 60);
  };

  /* --------------------------------
     SAVE
  -------------------------------- */

  const doSave = () => {
    save();

    setSavedFlash(true);

    window.setTimeout(() => {
      setSavedFlash(false);
    }, 1500);
  };

  /* --------------------------------
     SAVE AS
  -------------------------------- */

  const doSaveAs = () => {
    const title = saveAsName.trim();

    if (!title) return;

    saveAs(title);

    setSaveAsOpen(false);

    setSavedFlash(true);

    window.setTimeout(() => {
      setSavedFlash(false);
    }, 1500);
  };

  /* --------------------------------
     EXPORT DOCX
  -------------------------------- */

  const handleExportDocx = async () => {
    try {
      const updatedPageHtml: Record<string, string> = { ...model.pageHtml };
      const pages = model.pages && model.pages.length > 0
        ? model.pages
        : [{ id: "p1", sectionId: model.sections?.[0]?.id || "s1" }];

      pages.forEach((p) => {
        const pageContentEl =
          (document.querySelector(`[data-editor-page="${p.id}"]`) as HTMLElement | null) ||
          (document.querySelector(`section[data-page-id="${p.id}"] [data-editor-page]`) as HTMLElement | null) ||
          (document.querySelector(`section[data-page-id="${p.id}"] [contenteditable="true"]`) as HTMLElement | null) ||
          (document.querySelector(`[data-page-id="${p.id}"] [contenteditable]`) as HTMLElement | null);
        if (pageContentEl) {
          updatedPageHtml[p.id] = pageContentEl.innerHTML;
        }
      });
      const activeModel: DocumentModel = {
        ...model,
        pages,
        sections: model.sections && model.sections.length > 0
          ? model.sections
          : [{
            id: "s1",
            header: "",
            footer: "",
            differentFirstPage: false,
            differentOddEven: false,
            firstHeader: "",
            firstFooter: "",
            evenHeader: "",
            evenFooter: "",
            showPageNumbers: false,
          }],
        pageHtml: updatedPageHtml,
      };

      const blob = await documentService.exportDOCX(activeModel, {
        tableAutoFitMode: "fixed",
        exportMarkupMode: "markup",
      });
      const safeTitle = (model.title || "document").replace(/[^a-zA-Z0-9_\-\s]/g, "").trim() || "document";
      documentService.download(blob, `${safeTitle}.docx`);
    } catch (err) {
      console.error("Failed to generate DOCX:", err);
    }
  };

  /* --------------------------------
     EXPORT PDF / PRINT
  -------------------------------- */

  const handleExportPdf = () => {
    printService.printDocument();
  };

  return (
    <div className="flex items-center gap-1.5">

      {/* =================================
          SAVE
      ================================= */}

      <Button
        variant="ghost"
        size="sm"
        className="
          h-7.5
          gap-1.5
          px-2.5
          text-xs
          font-semibold
          rounded-lg
          border
          border-[#E0E7EF]
          bg-white
          text-[#324480]
          shadow-2xs
          hover:bg-slate-50
          dark:border-[#1E3A5F]
          dark:bg-[#132742]
          dark:text-white
          dark:hover:bg-[#1C3659]
          transition-colors
          cursor-pointer
        "
        onClick={doSave}
        title="Save"
      >
        <Save className="h-3.5 w-3.5 text-[#324480] dark:text-[#38BDF8]" />

        <span>Save</span>

        {savedFlash && (
          <CheckCircle2
            className="
              h-3.5
              w-3.5
              text-leaf-600
              dark:text-leaf-400
            "
          />
        )}
      </Button>


      {/* =================================
          SAVE AS
      ================================= */}

      <Dialog
        open={saveAsOpen}
        onOpenChange={(open) => {
          setSaveAsOpen(open);

          if (open) {
            setSaveAsName(model.title);
          }
        }}
      >
        <DialogTrigger
          render={
            <Button
              variant="ghost"
              size="sm"
              className="
              h-7.5
              gap-1.5
              px-2.5
              text-xs
              font-semibold
              rounded-lg
              border
              border-[#E0E7EF]
              bg-white
              text-[#324480]
              shadow-2xs
              hover:bg-slate-50
              dark:border-[#1E3A5F]
              dark:bg-[#132742]
              dark:text-white
              dark:hover:bg-[#1C3659]
              transition-colors
              cursor-pointer
            "
              title="Save As"
            >
              <FilePlus2 className="h-3.5 w-3.5 text-[#324480] dark:text-[#38BDF8]" />

              <span>Save As</span>
            </Button>
          }
        />

        <DialogContent
          className="
            max-w-sm

            bg-card
            text-foreground

            dark:border-secondary-foreground
            dark:bg-[#0D1A26]
            dark:text-muted
          "
        >
          <DialogHeader>
            <DialogTitle>
              Save As
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-2">
            <Label
              className="
                text-xs
                text-secondary-foreground
                dark:text-muted-foreground
              "
            >
              Document title
            </Label>

            <Input
              value={saveAsName}
              onChange={(e) =>
                setSaveAsName(e.target.value)
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  doSaveAs();
                }
              }}
              placeholder="Enter document title"
              className="
                border-border
                bg-card
                text-foreground

                dark:border-secondary-foreground
                dark:bg-[#07131E]
                dark:text-muted
                dark:placeholder:text-muted-foreground
              "
              autoFocus
            />
          </div>

          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() =>
                setSaveAsOpen(false)
              }
              className="
                text-secondary-foreground
                hover:bg-muted

                dark:text-muted-foreground
                dark:hover:bg-muted
              "
            >
              Cancel
            </Button>

            <Button onClick={doSaveAs}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>


      {/* =================================
          DOCX
      ================================= */}

      <Button
        variant="ghost"
        size="sm"
        className="
          h-7.5
          gap-1.5
          px-2.5
          text-xs
          font-semibold
          rounded-lg
          border
          border-[#E0E7EF]
          bg-white
          text-[#324480]
          shadow-2xs
          hover:bg-slate-50
          dark:border-[#1E3A5F]
          dark:bg-[#132742]
          dark:text-white
          dark:hover:bg-[#1C3659]
          transition-colors
          cursor-pointer
        "
        onClick={handleExportDocx}
        title="Export DOCX"
      >
        <FileText className="h-3.5 w-3.5 text-[#324480] dark:text-[#38BDF8]" />

        <span>DOCX</span>
      </Button>


      {/* =================================
          PDF
      ================================= */}

      <Button
        variant="ghost"
        size="sm"
        className="
          h-7.5
          gap-1.5
          px-2.5
          text-xs
          font-semibold
          rounded-lg
          border
          border-[#E0E7EF]
          bg-white
          text-[#324480]
          shadow-2xs
          hover:bg-slate-50
          dark:border-[#1E3A5F]
          dark:bg-[#132742]
          dark:text-white
          dark:hover:bg-[#1C3659]
          transition-colors
          cursor-pointer
        "
        onClick={handleExportPdf}
        title="Export PDF"
      >
        <FileDown className="h-3.5 w-3.5 text-[#324480] dark:text-[#38BDF8]" />

        <span>PDF</span>
      </Button>




      {/* =================================
          UPLOAD (FROM FILE MANAGER)
      ================================= */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.docx,.doc,.html,.htm,.txt,.text,.md,.markdown,.json,.rtf,text/*"
        className="hidden"
        onChange={handleFileChange}
      />

      <Button
        variant="ghost"
        size="sm"
        className="
          h-7.5
          gap-1.5
          px-2.5
          text-xs
          font-semibold
          rounded-lg
          border
          border-[#E0E7EF]
          bg-white
          text-[#324480]
          shadow-2xs
          hover:bg-slate-50
          dark:border-[#1E3A5F]
          dark:bg-[#132742]
          dark:text-white
          dark:hover:bg-[#1C3659]
          transition-colors
          cursor-pointer
        "
        onClick={handleUploadClick}
        title="Upload Document from File Manager"
      >
        <Upload className="h-3.5 w-3.5 text-[#324480] dark:text-[#38BDF8]" />
        <span>{uploading ? "Importing…" : "Upload"}</span>
      </Button>



      {uploadError && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="upload-error-dialog-title"
          className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs animate-in fade-in"
        >
          <div className="w-full max-w-md rounded-2xl border border-destructive/20 bg-white p-5 shadow-2xl dark:border-destructive/60 dark:bg-[#0c1929]">
            <div className="flex items-center gap-3 mb-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-destructive/10 text-destructive dark:bg-destructive/60 dark:text-destructive">
                <AlertCircle className="h-5 w-5" />
              </div>
              <div>
                <h3 id="upload-error-dialog-title" className="text-sm font-bold text-foreground dark:text-white">
                  {uploadError.toLowerCase().includes("pdf") ? "PDF Upload Restricted" : "Upload Error"}
                </h3>
                <p className="text-xs text-muted-foreground">
                  {uploadError.toLowerCase().includes("pdf") ? "Document format notice" : "Unable to process document"}
                </p>
              </div>
            </div>

            <div className="mb-4 rounded-xl border border-gray-200 bg-gray-50 p-3.5 text-xs leading-relaxed text-black dark:border-gray-700 dark:bg-gray-800 dark:text-white">
              <p>{uploadError}</p>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setUploadError(null)}
                className="flex items-center gap-1.5 rounded-xl bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-deep transition-colors shadow-sm"
              >
                <span>OK</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Top Permission Prompt for File Upload (Word-Style Protected View Top Banner) */}
      {pendingPermissionFile && (
        <div className="fixed top-0 left-0 right-0 z-[9999] flex items-center justify-between border-b border-warning-300 bg-warning-50 px-6 py-2 shadow-md dark:border-warning-800 dark:bg-[#1a2332] animate-in slide-in-from-top duration-200">
          <div className="flex items-center gap-3">
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-warning-500 text-primary-foreground shadow-xs">
              <ShieldAlert className="h-4 w-4" />
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-warning-900 dark:text-warning-200">
                Protected View:
              </span>
              <span className="text-xs text-warning-800 dark:text-warning-300">
                Uploaded &ldquo;{pendingPermissionFile.fileName}&rdquo; from file manager. Editing is restricted for your protection.
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              size="sm"
              onClick={handleEnableEditing}
              className="h-7 px-4 text-xs font-bold bg-warning-600 hover:bg-warning-700 text-primary-foreground shadow-xs rounded-md"
            >
              Edit
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setPendingPermissionFile(null)}
              className="h-7 px-2 text-xs text-warning-800 hover:bg-warning-200/60 dark:text-warning-300 dark:hover:bg-warning-900/40"
            >
              Keep Read-Only
            </Button>
          </div>
        </div>
      )}

      {/* ============================================================
          DOCUMENT LIMIT REACHED MODAL (MAX 10 DOCUMENTS ON UPLOAD)
      ============================================================ */}
      {showLimitAlert && (

        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="upload-limit-dialog-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm animate-in fade-in"
        >
          <div className="w-full max-w-md rounded-2xl border border-destructive/20 bg-white p-5 shadow-2xl dark:border-destructive/60 dark:bg-[#0c1929]">
            <div className="flex items-center gap-3 mb-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-destructive/10 text-destructive dark:bg-destructive/60 dark:text-destructive">
                <AlertCircle className="h-5 w-5" />
              </div>
              <div>
                <h3 id="upload-limit-dialog-title" className="text-sm font-bold text-foreground dark:text-white">
                  Document Limit Reached
                </h3>
                <p className="text-xs text-muted-foreground">
                  Maximum 10 documents allowed
                </p>
              </div>
            </div>

            <div className="mb-4 rounded-xl border border-gray-200 bg-gray-50 p-3.5 text-xs leading-relaxed text-black dark:border-gray-700 dark:bg-gray-800 dark:text-white">
              <p>You have reached the maximum limit of 10 documents to insert a new document the oldest document will be removed if you want to keep any existing document please save it in the file manager before continuing</p>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={handleCancelUpload}
                className="rounded-xl border px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={handleConfirmUpload}
                className="rounded-xl bg-brand px-4 py-2 text-xs font-semibold text-white"
              >
                Continue
              </button>
            </div>
          </div>

        </div>

      )}

    </div>
  );
}