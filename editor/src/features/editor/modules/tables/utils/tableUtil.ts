/**
 * --------------------------------------------------------
 * Module: Tables
 * Feature: Table Utility Functions
 * Description:
 * HTML generator and manipulation helpers for tables inserted
 * into the contentEditable workspace with Word-style fixed layout.
 * --------------------------------------------------------
 */

import type { TableConfig, TableTemplate } from "../types";

export function getTableStyleClass(style: TableConfig["style"]): string {
  switch (style) {
    case "clinical":
      return "editor-table-clinical";
    case "striped":
      return "editor-table-striped";
    case "bordered":
      return "editor-table-bordered";
    case "minimal":
      return "editor-table-minimal";
    case "darkHeader":
      return "editor-table-dark-header";
    default:
      return "editor-table-default";
  }
}

export function generateTableHtml(config: TableConfig): string {
  const { rows, cols, hasHeader, style, bordered, striped, width, caption } = config;

  // Calculate dynamic column width percentage evenly across columns without hardcoding
  const colWidth = cols > 0 ? (100 / cols).toFixed(2) : "33.33";
  const borderStyle = bordered ? "1px solid #cbd5e1" : "none";

  /* -------------------------------------------------------------------------
   * TABLE CONTAINER STYLE:
   * - table-layout: fixed strictly enforces column boundaries so typed text wraps
   * - margin-left: 0 and margin-right: auto keeps the table stably anchored to the left margin
   * - max-width: 100% ensures table never extends outside the document writing canvas
   * ------------------------------------------------------------------------- */
  const layoutMode = width === "auto" ? "contents" : width === "100%" || !width ? "window" : "fixed";
  const styleAttr = `border-collapse: collapse; table-layout: ${layoutMode === "contents" ? "auto" : "fixed"}; width: ${width || "100%"}; margin: 12px 0; margin-left: 0; margin-right: auto; font-size: 10pt; line-height: 1.25; box-sizing: border-box; max-width: 100%;`;

  let html = `<table class="editor-table ${getTableStyleClass(style)}" style="${styleAttr}" data-table="true" data-table-layout="${layoutMode}" border="${bordered ? "1" : "0"}">`;

  if (caption && caption.trim()) {
    html += `<caption style="padding: 4px 0; font-weight: 600; text-align: left; color: #475569;">${caption.trim()}</caption>`;
  }

  /* -------------------------------------------------------------------------
   * CELL & PARAGRAPH WRAPPING STYLES (Word-Style Natural Wrapping):
   * - word-break: normal and overflow-wrap: break-word wrap text at spaces
   *   between words without chopping letters vertically line-by-line.
   * - min-width: 0 and overflow: hidden allow cells to shrink smoothly when sized down.
   * - max-width: ${colWidth}% locks the cell from expanding past its allocated column slice.
   * ------------------------------------------------------------------------- */
  const cellWidthStyle = layoutMode === "contents" ? "" : `width: ${colWidth}%;`;
  const cellCommonStyle = `${cellWidthStyle} min-width: 0; word-break: break-word; overflow-wrap: anywhere; white-space: normal; box-sizing: border-box; padding: 4px 8px; vertical-align: top; text-align: left; line-height: 1.25;`;
  const innerParagraphStyle = `margin: 0; padding: 0; line-height: 1.25; min-width: 0; max-width: 100%; overflow-wrap: anywhere; word-break: break-word; box-sizing: border-box;`;

  html += "<colgroup>";
  for (let c = 0; c < cols; c++) {
    html += `<col style="${cellWidthStyle}">`;
  }
  html += "</colgroup>";

  let rowStart = 0;
  if (hasHeader) {
    rowStart = 1;
    html += "<thead><tr>";
    for (let c = 0; c < cols; c++) {
      const headerBg =
        style === "clinical"
          ? "#0078d4"
          : style === "darkHeader"
          ? "#1e293b"
          : "#f1f5f9";
      const headerColor =
        style === "clinical" || style === "darkHeader"
          ? "#ffffff"
          : "#1e293b";

      html += `<th style="border: ${borderStyle}; background-color: ${headerBg}; color: ${headerColor}; font-weight: 600; ${cellCommonStyle}"><p style="${innerParagraphStyle}"><br></p></th>`;
    }
    html += "</tr></thead>";
  }

  html += "<tbody>";
  for (let r = rowStart; r < rows; r++) {
    const isEven = r % 2 === 0;
    const rowBg = striped && isEven ? "#f8fafc" : "transparent";

    html += `<tr style="background-color: ${rowBg};">`;
    for (let c = 0; c < cols; c++) {
      html += `<td style="border: ${borderStyle}; ${cellCommonStyle}"><p style="${innerParagraphStyle}"><br></p></td>`;
    }
    html += "</tr>";
  }
  html += "</tbody></table><p><br/></p>";

  return html;
}

export function generateTemplateTableHtml(template: TableTemplate): string {
  const { headers, sampleData, style, rows, cols } = template;
  // Calculate dynamic column width percentage evenly across columns without hardcoding
  const colWidth = cols > 0 ? (100 / cols).toFixed(2) : "33.33";
  const borderStyle = "1px solid #cbd5e1";
  const headerBg =
    style === "clinical"
      ? "#0078d4"
      : style === "bordered"
      ? "#e2e8f0"
      : "#f1f5f9";
  const headerColor = style === "clinical" ? "#ffffff" : "#1e293b";

  const styleAttr = `border-collapse: collapse; table-layout: fixed; width: 100%; margin: 12px 0; margin-left: 0; margin-right: auto; font-size: 10pt; line-height: 1.25; box-sizing: border-box; max-width: 100%;`;
  const cellCommonStyle = `width: ${colWidth}%; min-width: 0; word-break: break-word; overflow-wrap: anywhere; white-space: normal; box-sizing: border-box; padding: 4px 8px; vertical-align: top; text-align: left; line-height: 1.25;`;
  const innerParagraphStyle = `margin: 0; padding: 0; line-height: 1.25; min-width: 0; max-width: 100%; overflow-wrap: anywhere; word-break: break-word; box-sizing: border-box;`;

  let html = `<table class="editor-table ${getTableStyleClass(style)}" style="${styleAttr}" data-table="true" data-table-layout="window" border="1">`;
  html += "<colgroup>";
  for (let c = 0; c < cols; c++) {
    html += `<col style="width: ${colWidth}%;">`;
  }
  html += "</colgroup>";
  html += "<thead><tr>";
  headers.forEach((h) => {
    html += `<th style="border: ${borderStyle}; background-color: ${headerBg}; color: ${headerColor}; font-weight: 600; ${cellCommonStyle}"><p style="${innerParagraphStyle}">${h}</p></th>`;
  });
  html += "</tr></thead><tbody>";

  if (sampleData && sampleData.length > 0) {
    sampleData.forEach((row, idx) => {
      const isEven = idx % 2 === 0;
      const rowBg = style === "striped" && isEven ? "#f8fafc" : "transparent";
      html += `<tr style="background-color: ${rowBg};">`;
      row.forEach((cell) => {
        html += `<td style="border: ${borderStyle}; ${cellCommonStyle}"><p style="${innerParagraphStyle}">${cell}</p></td>`;
      });
      html += "</tr>";
    });
  } else {
    for (let r = 1; r < rows; r++) {
      html += "<tr>";
      for (let c = 0; c < cols; c++) {
        html += `<td style="border: ${borderStyle}; ${cellCommonStyle}"><p style="${innerParagraphStyle}"><br></p></td>`;
      }
      html += "</tr>";
    }
  }

  html += "</tbody></table><p><br/></p>";
  return html;
}
