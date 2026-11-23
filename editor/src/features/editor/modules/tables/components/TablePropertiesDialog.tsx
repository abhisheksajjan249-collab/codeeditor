/**
 * --------------------------------------------------------------------------
 * Module: Tables
 * Feature: TablePropertiesDialog Component
 * Description:
 * Professional Microsoft Word-style Table Properties dialog.
 * Enables live configuration of table alignment, preferred width modes,
 * cell padding (margins), and structural inspection.
 *
 * All values are computed dynamically from the table DOM and parent container
 * without hardcoding, ensuring clean cross-browser behavior and model persistence.
 * --------------------------------------------------------------------------
 */

import { useState, useEffect } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/shared/components/ui/dialog";
import { Button } from "@/shared/components/ui/button";
import { Label } from "@/shared/components/ui/label";

interface TablePropertiesDialogProps {
  /** Flag determining if the dialog modal is visible */
  open: boolean;
  /** Callback fired when the dialog is dismissed or closed */
  onClose: () => void;
  /** Active HTML table element being configured */
  table: HTMLTableElement | null;
  /** Optional callback fired after table modifications are applied */
  onApplied?: () => void;
}

export function TablePropertiesDialog({
  open,
  onClose,
  table,
  onApplied,
}: TablePropertiesDialogProps) {
  // ---------------------------------------------------------------------------
  // STATE MANAGEMENT
  // ---------------------------------------------------------------------------
  // Table alignment on the page (left, center, or right)
  const [alignment, setAlignment] = useState<"left" | "center" | "right">("left");

  // Table width strategy: 100% of container, auto-fit to cell content, or custom px
  const [widthMode, setWidthMode] = useState<"100%" | "auto" | "custom">("100%");

  // Custom width value in pixels (dynamically clamped to container dimensions)
  const [customWidthPx, setCustomWidthPx] = useState<number>(600);

  // Cell padding in pixels (applies to top/bottom, and 1.5x to left/right)
  const [cellPadding, setCellPadding] = useState<number>(6);

  // Table structural metadata
  const [rowCount, setRowCount] = useState<number>(0);
  const [colCount, setColCount] = useState<number>(0);

  // ---------------------------------------------------------------------------
  // INITIALIZATION EFFECT: Detect current table properties on dialog open
  // ---------------------------------------------------------------------------
  useEffect(() => {
    if (!open || !table) return;

    // 1. Detect Table Alignment
    // Priority: data attribute > inline margins > computed styles
    const dataAlign = table.getAttribute("data-table-align");
    if (dataAlign === "center" || dataAlign === "right" || dataAlign === "left") {
      setAlignment(dataAlign);
    } else {
      const mLeft = table.style.marginLeft;
      const mRight = table.style.marginRight;
      if (mLeft === "auto" && mRight === "auto") {
        setAlignment("center");
      } else if (mLeft === "auto" && (mRight === "0px" || mRight === "0")) {
        setAlignment("right");
      } else {
        setAlignment("left");
      }
    }

    // 2. Detect the persisted AutoFit mode & current width
    const curWidth = table.style.width;
    const tableRect = table.getBoundingClientRect();
    const currentActualPx = Math.round(tableRect.width) || 600;
    const savedLayoutMode = table.getAttribute("data-table-layout");

    if (savedLayoutMode === "window" || (!savedLayoutMode && curWidth === "100%")) {
      setWidthMode("100%");
      setCustomWidthPx(currentActualPx);
    } else if (savedLayoutMode === "contents" || (!savedLayoutMode && (curWidth === "auto" || !curWidth))) {
      setWidthMode("auto");
      setCustomWidthPx(currentActualPx);
    } else if (savedLayoutMode === "fixed" || curWidth.endsWith("px")) {
      setWidthMode("custom");
      setCustomWidthPx(curWidth.endsWith("px") ? parseInt(curWidth, 10) || currentActualPx : currentActualPx);
    } else {
      setWidthMode("100%");
      setCustomWidthPx(currentActualPx);
    }

    // 3. Detect Cell Padding from first cell (td or th)
    const firstCell = table.querySelector("td, th") as HTMLTableCellElement | null;
    if (firstCell) {
      const inlinePadding = firstCell.style.padding;
      const match = inlinePadding ? inlinePadding.match(/(\d+)px/) : null;
      if (match) {
        setCellPadding(parseInt(match[1], 10));
      } else {
        // Fallback to computed padding
        const compPad = window.getComputedStyle(firstCell).paddingTop;
        const compMatch = compPad ? compPad.match(/(\d+)px/) : null;
        if (compMatch) {
          setCellPadding(parseInt(compMatch[1], 10));
        } else {
          setCellPadding(6);
        }
      }
    }

    // 4. Measure Table Structural Dimensions (Rows and Columns)
    setRowCount(table.rows.length);
    if (table.rows.length > 0) {
      const maxCols = Math.max(...Array.from(table.rows).map((r) => r.cells.length));
      setColCount(maxCols);
    }
  }, [open, table]);

  // ---------------------------------------------------------------------------
  // APPLY HANDLER: Apply selected properties to Table DOM
  // ---------------------------------------------------------------------------
  const handleApply = () => {
    if (!table) {
      onClose();
      return;
    }

    // Calculate dynamic container boundary width for responsive clamping
    const container = table.closest('[contenteditable="true"]') as HTMLElement | null;
    const compStyle = container ? window.getComputedStyle(container) : null;
    const padLeft = compStyle ? parseFloat(compStyle.paddingLeft) || 0 : 0;
    const padRight = compStyle ? parseFloat(compStyle.paddingRight) || 0 : 0;
    const availableWidth = container
      ? Math.max(100, Math.round(container.clientWidth - (padLeft + padRight)))
      : 800;

    const allCells = table.querySelectorAll<HTMLTableCellElement>("td, th");
    const numCols = Math.max(
      ...Array.from(table.rows).map((row) =>
        Array.from(row.cells).reduce((count, cell) => count + Math.max(1, cell.colSpan), 0)
      ),
      1
    );

    // -------------------------------------------------------------------------
    // STEP 1: Apply Table Alignment (Left, Center, Right)
    // -------------------------------------------------------------------------
    table.setAttribute("data-table-align", alignment);
    if (alignment === "center") {
      table.style.marginLeft = "auto";
      table.style.marginRight = "auto";
    } else if (alignment === "right") {
      table.style.marginLeft = "auto";
      table.style.marginRight = "0px";
    } else {
      table.style.marginLeft = "0px";
      table.style.marginRight = "auto";
    }

    // -------------------------------------------------------------------------
    // STEP 2: Apply Preferred Width & Column Layout Strategy (MS Word Style)
    // -------------------------------------------------------------------------
    table.style.boxSizing = "border-box";

    // Reference row for proportional column width calculations
    const referenceRow =
      Array.from(table.rows).find((r) =>
        r.cells.length > 0 && Array.from(r.cells).every((c) => (c.colSpan || 1) === 1)
      ) || table.rows[0];
    const refCells = referenceRow ? Array.from(referenceRow.cells) : [];
    const currentActualWidths = refCells.map((c) => c.getBoundingClientRect().width);
    const sumActualWidths = currentActualWidths.reduce((a, b) => a + b, 0);

    if (widthMode === "100%") {
      // Full page width: fixed layout with evenly distributed percentages
      table.setAttribute("data-table-layout", "window");
      table.style.width = "100%";
      table.style.minWidth = "0px";
      table.style.maxWidth = "100%";
      table.style.tableLayout = "fixed";

      const colWidthPercent = 100 / numCols;
      Array.from(table.rows).forEach((row) => {
        Array.from(row.cells).forEach((cell) => {
          const spanWidth = `${(colWidthPercent * Math.max(1, cell.colSpan)).toFixed(2)}%`;
          cell.style.width = spanWidth;
          cell.style.maxWidth = spanWidth;
          cell.style.minWidth = "0px";
          cell.style.boxSizing = "border-box";
          cell.style.overflow = "visible";
          cell.style.wordBreak = "break-word";
          cell.style.overflowWrap = "anywhere";
          cell.style.whiteSpace = "normal";
        });
      });
    } else if (widthMode === "auto") {
      // Auto fit content: natural column sizing based on text contents
      table.setAttribute("data-table-layout", "contents");
      table.style.width = "auto";
      table.style.minWidth = "0px";
      table.style.maxWidth = "100%";
      table.style.tableLayout = "auto";

      allCells.forEach((c) => {
        c.style.width = "";
        c.style.maxWidth = "";
        c.style.minWidth = "0px";
        c.style.boxSizing = "border-box";
        c.style.overflow = "visible";
        c.style.wordBreak = "break-word";
        c.style.overflowWrap = "anywhere";
        c.style.whiteSpace = "normal";
      });
    } else {
      // Custom fixed width: clamp to available page width dynamically without hardcoding
      table.setAttribute("data-table-layout", "fixed");
      const targetWidth = Math.max(80, Math.min(availableWidth, customWidthPx));
      table.style.width = `${targetWidth}px`;
      table.style.minWidth = "0px";
      table.style.maxWidth = "100%";
      table.style.tableLayout = "fixed";

      // Calculate proportional column widths based on current layout
      const minCol = Math.max(12, Math.min(40, Math.round(targetWidth / numCols)));
      const colRatios = Array.from({ length: numCols }, (_, index) =>
        sumActualWidths > 0 && currentActualWidths[index]
          ? currentActualWidths[index] / sumActualWidths
          : 1 / numCols
      );
      Array.from(table.rows).forEach((row) => {
        let colIndex = 0;
        Array.from(row.cells).forEach((cell) => {
          const span = Math.max(1, cell.colSpan);
          const ratio = colRatios.slice(colIndex, colIndex + span).reduce((sum, value) => sum + value, 0);
          const colWidthPx = `${Math.max(minCol, Math.round(targetWidth * (ratio || span / numCols)))}px`;
          cell.style.width = colWidthPx;
          cell.style.maxWidth = colWidthPx;
          cell.style.minWidth = "0px";
          cell.style.boxSizing = "border-box";
          cell.style.overflow = "visible";
          cell.style.wordBreak = "break-word";
          cell.style.overflowWrap = "anywhere";
          cell.style.whiteSpace = "normal";
          colIndex += span;
        });
      });
    }

    // -------------------------------------------------------------------------
    // STEP 3: Apply Cell Padding (Margins) to all Cells (Word Style)
    // -------------------------------------------------------------------------
    allCells.forEach((c) => {
      c.style.padding = `${cellPadding}px ${Math.round(cellPadding * 1.5)}px`;
      // Ensure internal paragraphs wrap cleanly at word boundaries like MS Word
      c.querySelectorAll("p").forEach((p) => {
        p.style.margin = "0";
        p.style.minWidth = "0px";
        p.style.maxWidth = "100%";
        p.style.boxSizing = "border-box";
        p.style.overflowWrap = "anywhere";
        p.style.wordBreak = "break-word";
        p.style.overflow = "visible";
      });
    });

    // -------------------------------------------------------------------------
    // STEP 4: Notify DOM and Overlay Controllers of Changes
    // -------------------------------------------------------------------------
    if (container) {
      container.dispatchEvent(new Event("input", { bubbles: true }));
    }

    // Trigger custom event so TableControlsOverlay repositions resize and move handles
    window.dispatchEvent(new CustomEvent("table:updated"));

    // Invoke parent applied callback to persist to document model
    onApplied?.();
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(val) => !val && onClose()}>
      <DialogContent
        className="max-w-115 p-0 overflow-hidden bg-card dark:bg-secondary rounded-xl border border-secondary dark:border-muted shadow-2xl"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <DialogHeader className="px-5 py-3.5 border-b border-muted dark:border-muted flex flex-row items-center justify-between">
          <DialogTitle className="text-sm font-semibold text-foreground dark:text-muted">
            Table Properties
          </DialogTitle>
        </DialogHeader>

        <div className="p-5 space-y-4 text-xs">
          {/* Alignment */}
          <div>
            <Label className="text-xs font-semibold text-secondary-foreground dark:text-muted-foreground mb-1.5 block">
              Alignment
            </Label>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: "left", label: "Left" },
                  { id: "center", label: "Center" },
                  { id: "right", label: "Right" },
                ] as const
              ).map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setAlignment(id)}
                  className={`h-8 rounded-lg border text-xs font-medium transition-all cursor-pointer ${
                    alignment === id
                      ? "bg-primary/10 border-primary text-primary/90 dark:bg-navy-950/50 dark:border-primary dark:text-primary/30"
                      : "border-secondary bg-card text-secondary-foreground hover:bg-muted dark:border-muted dark:bg-secondary dark:text-muted-foreground"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Preferred Width */}
          <div>
            <Label className="text-xs font-semibold text-secondary-foreground dark:text-muted-foreground mb-1.5 block">
              Preferred Width
            </Label>
            <div className="space-y-2">
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => setWidthMode("100%")}
                  className={`h-8 rounded-lg border text-xs font-medium transition-all cursor-pointer ${
                    widthMode === "100%"
                      ? "bg-primary/10 border-primary text-primary/90 dark:bg-navy-950/50 dark:border-primary dark:text-primary/30"
                      : "border-secondary bg-card text-secondary-foreground hover:bg-muted dark:border-muted dark:bg-secondary dark:text-muted-foreground"
                  }`}
                >
                  AutoFit to Window
                </button>
                <button
                  type="button"
                  onClick={() => setWidthMode("auto")}
                  className={`h-8 rounded-lg border text-xs font-medium transition-all cursor-pointer ${
                    widthMode === "auto"
                      ? "bg-primary/10 border-primary text-primary/90 dark:bg-navy-950/50 dark:border-primary dark:text-primary/30"
                      : "border-secondary bg-card text-secondary-foreground hover:bg-muted dark:border-muted dark:bg-secondary dark:text-muted-foreground"
                  }`}
                >
                  AutoFit to Contents
                </button>
                <button
                  type="button"
                  onClick={() => setWidthMode("custom")}
                  className={`h-8 rounded-lg border text-xs font-medium transition-all cursor-pointer ${
                    widthMode === "custom"
                      ? "bg-primary/10 border-primary text-primary/90 dark:bg-navy-950/50 dark:border-primary dark:text-primary/30"
                      : "border-secondary bg-card text-secondary-foreground hover:bg-muted dark:border-muted dark:bg-secondary dark:text-muted-foreground"
                  }`}
                >
                  Fixed Column Width
                </button>
              </div>

              {widthMode === "custom" && (
                <div className="flex items-center gap-2 pt-1">
                  <span className="text-11px text-muted-foreground">Width (px):</span>
                  <input
                    type="number"
                    min={100}
                    max={1200}
                    value={customWidthPx}
                    onChange={(e) =>
                      setCustomWidthPx(
                        Math.max(100, parseInt(e.target.value, 10) || 600)
                      )
                    }
                    className="w-24 h-7 px-2 rounded border border-secondary dark:border-secondary-foreground text-xs bg-card dark:bg-muted text-foreground dark:text-muted-foreground"
                  />
                </div>
              )}
            </div>
          </div>

          {/* Cell Padding */}
          <div>
            <Label className="text-xs font-semibold text-secondary-foreground dark:text-muted-foreground mb-1.5 block">
              Cell Padding (Margins)
            </Label>
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={2}
                max={20}
                value={cellPadding}
                onChange={(e) => setCellPadding(parseInt(e.target.value, 10))}
                className="flex-1 accent-primary cursor-pointer"
              />
              <span className="w-12 text-right font-mono text-11px text-secondary-foreground dark:text-muted-foreground">
                {cellPadding} px
              </span>
            </div>
          </div>

          {/* Table Summary Info */}
          <div className="rounded-lg border border-muted dark:border-muted bg-muted/70 dark:bg-secondary/50 p-2.5 flex items-center justify-between text-11px text-muted-foreground dark:text-muted-foreground">
            <span>
              Rows:{" "}
              <strong className="text-secondary-foreground dark:text-muted-foreground">
                {rowCount}
              </strong>
            </span>
            <span>
              Columns:{" "}
              <strong className="text-secondary-foreground dark:text-muted-foreground">
                {colCount}
              </strong>
            </span>
            <span>
              Layout:{" "}
              <strong className="text-secondary-foreground dark:text-muted-foreground">
                {widthMode === "auto" ? "auto" : "fixed"}
              </strong>
            </span>
          </div>
        </div>

        <DialogFooter className="px-5 py-3 border-t border-muted dark:border-muted bg-muted/70 dark:bg-secondary/50 flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" onClick={handleApply}>
            OK
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default TablePropertiesDialog;
