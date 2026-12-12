/**
 * --------------------------------------------------------
 * Module: Document
 * Feature: useExport React Hook
 * Description:
 * Client-side file exporting hook supporting HTML, plain text,
 * and print pipeline document generation.
 * --------------------------------------------------------
 */

import { useState, useCallback } from "react";
import { useDocumentModel } from "../../../store/documentModel";
import { generateWordDocx } from "../../../services/docxGeneratorService";
import { printService } from "../../../services/printService";
import { collectLiveDocumentSnapshot, collectAllPagesStructuredText } from "../../../utils/exportSnapshotUtil";

export type ExportFormat = "pdf" | "docx" | "html" | "txt";

export function useExport() {
  const [exporting, setExporting] = useState(false);
  const { model } = useDocumentModel();

  const exportDocument = useCallback(async (format: ExportFormat, filename?: string) => {
    setExporting(true);
    const resolvedName = filename || (model.title || "document").replace(/[^a-zA-Z0-9_\-\s]/g, "").trim() || "document";
    try {
      if (format === "docx") {
        const activeModel = await collectLiveDocumentSnapshot(model, { forDocx: true });
        const blob = await generateWordDocx(activeModel, {
          tableAutoFitMode: "fixed",
          exportMarkupMode: "markup",
        });
        const url = URL.createObjectURL(blob);
        const a = window.document.createElement("a");
        a.href = url;
        a.download = `${resolvedName}.docx`;
        window.document.body.appendChild(a);
        a.click();
        window.document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else if (format === "html") {
        const snapshot = await collectLiveDocumentSnapshot(model, { forDocx: false });
        const content = snapshot.pages
          .map((p) => `<section data-page-id="${p.id}">${snapshot.pageHtml[p.id] || ""}</section>`)
          .join("\n<hr style=\"page-break-after:always;border:none;\"/>\n");
        const blob = new Blob([content], { type: "text/html" });
        const url = URL.createObjectURL(blob);
        const a = window.document.createElement("a");
        a.href = url;
        a.download = `${resolvedName}.html`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else if (format === "txt") {
        const structured = collectAllPagesStructuredText(model);
        const text = structured.pages
          .map((p) => p.blocks.join("\n"))
          .filter(Boolean)
          .join("\n\n---\n\n");
        const blob = new Blob([text], { type: "text/plain" });
        const url = URL.createObjectURL(blob);
        const a = window.document.createElement("a");
        a.href = url;
        a.download = `${resolvedName}.txt`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else {
        await printService.printDocument();
      }
    } catch (err) {
      console.error("Export failed:", err);
    } finally {
      setExporting(false);
    }
  }, [model]);

  return {
    exporting,
    exportDocument,
  };
}

