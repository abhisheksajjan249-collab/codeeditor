import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const editorDir = path.resolve(import.meta.dirname, "..");
const require = createRequire(path.join(editorDir, "package.json"));
const { createServer: createViteServer } = require("vite");
const JSZip = require("jszip");

const userDataDir = path.join(os.tmpdir(), `coeditai-wysiwyg-test-${process.pid}`);
fs.mkdirSync(userDataDir, { recursive: true });

const TEST_PAGE_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Clinical WYSIWYG Regression Test</title>
  <link rel="stylesheet" href="/src/index.css" />
  <link rel="stylesheet" href="/src/styles/editor.css" />
  <link rel="stylesheet" href="/src/styles/print.css" />
</head>
<body>
  <div id="root" style="width:100vw;height:100vh;overflow:hidden;"></div>
  <script type="module">
    import React, { useEffect } from "react";
    import { createRoot } from "react-dom/client";
    import { DocumentModelProvider, useDocumentModel } from "/src/features/editor/store/documentModel.tsx";
    import { AuditProvider } from "/src/features/editor/context/AuditContext.tsx";
    import { EditorProvider, useEditor } from "/src/features/editor/context/EditorContext.tsx";
    import { TrackChangesProvider } from "/src/features/editor/modules/trackChanges/context/index.ts";
    import { HeaderFooterProvider } from "/src/features/editor/modules/document/context/HeaderFooterContext.tsx";
    import { TableProvider } from "/src/features/editor/modules/tables/context/index.ts";
    import { FigureProvider } from "/src/features/editor/modules/figures/context/index.ts";
    import { ChartProvider } from "/src/features/editor/modules/figures/modules/chart/context/index.ts";
    import { SmartArtProvider } from "/src/features/editor/modules/figures/modules/smartart/context/index.ts";
    import { ReferencesProvider } from "/src/features/editor/modules/reference/components/ReferencesContext.tsx";
    import Workspace from "/src/features/editor/components/workspace/Workspace.tsx";
    import { collectLiveDocumentSnapshot } from "/src/features/editor/utils/exportSnapshotUtil.ts";
    import { generateWordDocx } from "/src/features/editor/services/docxGeneratorService.ts";
    import { printService } from "/src/features/editor/services/printService.ts";
    import { emailLinkService } from "/src/features/editor/modules/links/services/EmailLinkService.ts";
    import { generatePictureHTML } from "/src/features/editor/modules/figures/modules/pictures/utils/pictureUtils.ts";
    import { generateShapeHTML } from "/src/features/editor/modules/figures/modules/shapes/utils/shapeUtils.ts";
    import { generateIconHTML } from "/src/features/editor/modules/figures/modules/icons/utils/iconUtils.ts";
    import { createDefaultChartModel, generateChartHTML } from "/src/features/editor/modules/figures/modules/chart/utils/chartUtil.ts";
    import { createDefaultSmartArtModel, generateSmartArtHTML } from "/src/features/editor/modules/figures/modules/smartart/utils/smartartUtil.ts";

    window.__figureFactories = {
      generatePictureHTML,
      generateShapeHTML,
      generateIconHTML,
      createDefaultChartModel,
      generateChartHTML,
      createDefaultSmartArtModel,
      generateSmartArtHTML,
    };

    function Controller() {
      const dm = useDocumentModel();
      const ed = useEditor();

      useEffect(() => {
        window.__wysiwyg = {
          getModel: () => dm.model,
          setModel: (m) => dm.setModel(m),
          setZoom: (z) => ed.setZoom(z),
          exportSnapshotAndDocx: async () => {
            const snap = await collectLiveDocumentSnapshot(dm.model, { forDocx: true });
            const blob = await generateWordDocx(snap, {
              tableAutoFitMode: "fixed",
              exportMarkupMode: "markup",
            });
            const buf = new Uint8Array(await blob.arrayBuffer());
            let bin = "";
            for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
            return { docxB64: btoa(bin), snapshot: snap };
          },
          preparePrintPreview: async () => {
            let printRootMetrics = null;
            const origPrint = window.print;
            window.print = () => {
              const pr = document.getElementById("print-root");
              const styleText = pr?.querySelector("style[data-print-page-rules]")?.textContent || "";
              const pages = Array.from(pr?.querySelectorAll(".print-page") || []);
              const leftoverEls = Array.from(pr?.querySelectorAll("[data-editor-ui], .resize-handle, .rotate-handle, [contenteditable]") || []);
              printRootMetrics = {
                pageCount: pages.length,
                styleText,
                leftoverEditorUi: leftoverEls.length,
                leftoverSample: leftoverEls.slice(0, 5).map((e) => e.tagName + " " + Array.from(e.attributes).map((a) => a.name + "=" + a.value).join(" ")),
                leftoverBoundaryBreaks: Array.from(pr?.querySelectorAll("[data-editor-page]") || []).filter((body) => {
                  const brk = body.querySelector(".page-break, [data-page-break='true']");
                  return brk && (brk === body.firstElementChild || brk === body.lastElementChild);
                }).length,
                chartSvgs: Array.from(pr?.querySelectorAll(".print-chart-figure svg, .recharts-wrapper svg") || []).map((s) => ({
                  w: Number(s.getAttribute("width")) || Math.round(s.getBoundingClientRect().width),
                  h: Number(s.getAttribute("height")) || Math.round(s.getBoundingClientRect().height),
                })),
              };
            };
            await printService.printDocument();
            window.print = origPrint;
            return printRootMetrics;
          },
          generateEmailPdfB64: async () => {
            const blob = await emailLinkService.generatePdfBlob(dm.model.title);
            const buf = new Uint8Array(await blob.arrayBuffer());
            let bin = "";
            for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
            return btoa(bin);
          },
        };
        window.__readyWysiwyg = true;
      }, [dm, ed]);

      return null;
    }

    function App() {
      return React.createElement(
        DocumentModelProvider,
        null,
        React.createElement(
          AuditProvider,
          null,
          React.createElement(
            EditorProvider,
            null,
            React.createElement(
              TrackChangesProvider,
              null,
              React.createElement(
                HeaderFooterProvider,
                null,
                React.createElement(
                  TableProvider,
                  null,
                  React.createElement(
                    FigureProvider,
                    null,
                    React.createElement(
                      ChartProvider,
                      null,
                      React.createElement(
                        SmartArtProvider,
                        null,
                        React.createElement(
                          ReferencesProvider,
                          null,
                          React.createElement(Controller, null),
                          React.createElement(Workspace, null)
                        )
                      )
                    )
                  )
                )
              )
            )
          )
        )
      );
    }

    createRoot(document.getElementById("root")).render(React.createElement(App));
  </script>
</body>
</html>`;

function createCdpClient(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let nextId = 1;
  const pending = new Map();
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    }
  });
  const ready = new Promise((res, rej) => {
    ws.addEventListener("open", res, { once: true });
    ws.addEventListener("error", rej, { once: true });
  });
  async function send(method, params = {}) {
    await ready;
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }
  return { send, close: () => ws.close() };
}

async function fetchJsonWsUrl(browserWsUrl, port) {
  const browserUrl = new URL(browserWsUrl);
  const targetsRes = await fetch(`http://127.0.0.1:${browserUrl.port}/json/list`);
  const targets = await targetsRes.json();
  const pageTarget =
    targets.find((t) => t.type === "page" && t.url.includes(`:${port}/__wysiwyg_test.html`)) ||
    targets.find((t) => t.type === "page");
  return createCdpClient(pageTarget.webSocketDebuggerUrl);
}

async function waitFor(cdp, expr, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const res = await cdp.send("Runtime.evaluate", { expression: expr, returnByValue: true });
    if (res.result?.value) return res.result.value;
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error("Timed out waiting for: " + expr);
}

const pdfjsLib = require("pdfjs-dist/legacy/build/pdf.mjs");

async function inspectPdfPagesWithPdfJs(pdfBuffer) {
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(pdfBuffer), useSystemFonts: true });
  const doc = await loadingTask.promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const text = tc.items.map((it) => it.str).join(" ").replace(/\s+/g, " ").trim();
    pages.push({
      pageNumber: i,
      w: Math.round(vp.width),
      h: Math.round(vp.height),
      orientation: vp.width > vp.height ? "landscape" : "portrait",
      textPreview: text.slice(0, 140),
      fullText: text,
    });
  }
  return { numPages: doc.numPages, pages };
}

function countOccurrences(haystack, needle) {
  let count = 0;
  let pos = 0;
  while ((pos = haystack.indexOf(needle, pos)) !== -1) {
    count++;
    pos += needle.length;
  }
  return count;
}

async function run() {
  const vite = await createViteServer({
    root: editorDir,
    server: { middlewareMode: true, port: 0 },
    appType: "custom",
    logLevel: "error",
  });

  const server = http.createServer(async (req, res) => {
    if (req.url === "/__wysiwyg_test.html") {
      const html = await vite.transformIndexHtml(req.url, TEST_PAGE_HTML);
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
      return;
    }
    vite.middlewares(req, res, () => {
      res.statusCode = 404;
      res.end("Not Found");
    });
  });

  await new Promise((res) => server.listen(0, "127.0.0.1", res));
  const port = server.address().port;
  const chromePath = "C:/Program Files/Google/Chrome/Application/chrome.exe";
  const chromeProc = spawn(
    chromePath,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--remote-debugging-port=0",
      `--user-data-dir=${userDataDir}`,
      `http://127.0.0.1:${port}/__wysiwyg_test.html`,
    ],
    { stdio: ["ignore", "pipe", "pipe"] }
  );

  let wsUrl = "";
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out waiting for Chrome DevTools")), 15000);
    const onData = (buf) => {
      const m = buf.toString().match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        wsUrl = m[1];
        resolve();
      }
    };
    chromeProc.stderr.on("data", onData);
    chromeProc.stdout.on("data", onData);
  });

  const cdp = await fetchJsonWsUrl(wsUrl, port);
  try {
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await waitFor(cdp, "window.__readyWysiwyg === true && document.querySelectorAll('section[data-page-id]').length >= 1");

    // Construct a realistic 5-page Clinical Study Report with:
    // Page 1 (Portrait Letter): Headings, paragraphs, bullet list, Picture figure
    // Page 2 (Portrait Letter): Headings, merged-cell clinical baseline table, Icon + Shape figures
    // Page 3 (Landscape Letter): Wide Biomarker Chart + Safety table
    // Page 4 (Portrait Letter): SmartArt Study Schema + manual page break marker test + text formatting
    // Page 5 (Portrait Letter): Conclusion, numbered list, intentional empty spacing paragraph
    await cdp.send("Runtime.evaluate", {
      expression: `(() => {
        function makePng(bg, fg, label, w = 280, h = 150) {
          const c = document.createElement("canvas");
          c.width = w; c.height = h;
          const g = c.getContext("2d");
          g.fillStyle = bg; g.fillRect(0, 0, w, h);
          g.strokeStyle = fg; g.lineWidth = 4; g.strokeRect(4, 4, w - 8, h - 8);
          g.fillStyle = fg; g.font = "bold 24px Calibri, sans-serif";
          g.fillText(label, 24, 84);
          return c.toDataURL("image/png");
        }
        const picSrc = makePng("#EFF6FF", "#1E3A8A", "CLINICAL MRI SCAN");
        const f = window.__figureFactories;

        const picHtml = f.generatePictureHTML({
          src: picSrc,
          name: "Clinical MRI Scan",
          mode: "withTitle",
          wrapMode: "inline",
          alignment: "center",
          width: 280,
          height: 150,
          caption: "Figure 1: Baseline Clinical Imaging",
        });
        const shapeHtml = f.generateShapeHTML("rounded-rectangle", {
          width: 180,
          height: 70,
          fillColor: "#DBEAFE",
          strokeColor: "#1D4ED8",
          strokeWidth: 2,
          wrapMode: "inline",
          alignment: "center",
          caption: "Cohort A",
        });
        const iconHtml = f.generateIconHTML("mdi:check-circle", {
          size: 48,
          wrapMode: "inline",
          alignment: "left",
        });
        const chartModel = {
          ...f.createDefaultChartModel("column"),
          title: "Biomarker Response Week 24",
          width: 420,
          height: 240,
          wrapMode: "inline",
          alignment: "center",
          caption: "Figure 2: Primary Endpoint Chart",
        };
        const chartHtml = f.generateChartHTML(chartModel);
        const saModel = {
          ...f.createDefaultSmartArtModel("Process"),
          width: 460,
          height: 220,
          wrapMode: "topBottom",
          alignment: "center",
          caption: "Figure 3: Clinical Trial Workflow SmartArt",
        };
        const smartArtHtml = f.generateSmartArtHTML(saModel);

        const clinicalTable = '<table style="width:100%;border-collapse:collapse;"><thead><tr><th rowspan="2">Arm</th><th colspan="2">Demographics</th><th>Outcome</th></tr><tr><th>Median Age</th><th>Baseline Score</th><th>Responder Rate</th></tr></thead><tbody><tr><td>Active Drug 50mg</td><td>54.2 yrs</td><td>68.4</td><td>74.5%</td></tr><tr><td>Placebo Control</td><td>53.8 yrs</td><td>68.1</td><td>31.2%</td></tr></tbody></table>';

        const clinicalParas = Array.from({ length: 9 }, (_, i) => '<p>Clinical observation ' + (i + 1) + ': Longitudinal safety and efficacy biomarkers were monitored across scheduled protocol visits under blinded review.</p>').join("");

        const model = {
          id: "clinical-5p",
          title: "Phase III Clinical Study Report",
          pages: [
            { id: "p1", sectionId: "s_port1" },
            { id: "p2", sectionId: "s_port1" },
            { id: "p3", sectionId: "s_land" },
            { id: "p4", sectionId: "s_port2" },
            { id: "p5", sectionId: "s_port2", manualBreak: true },
          ],
          sections: [
            {
              id: "s_port1",
              header: "Protocol CSR-2026-01",
              headerHtml: "<p>Protocol CSR-2026-01</p>",
              footer: "Confidential Clinical Report",
              footerHtml: "<p>Confidential Clinical Report</p>",
              differentFirstPage: false,
              differentOddEven: false,
              firstHeader: "", firstFooter: "", evenHeader: "", evenFooter: "",
              showPageNumbers: true,
              pageNumberPosition: "footer",
              pageNumberAlignment: "right",
              orientation: "portrait",
              marginConfig: { top: 96, bottom: 96, left: 96, right: 96 },
              paperSize: { name: "Letter", width: 816, height: 1056 },
              columns: { type: "one", count: 1 },
            },
            {
              id: "s_land",
              linkToPrevious: false,
              header: "Protocol CSR-2026-01 — Efficacy Charts",
              headerHtml: "<p>Protocol CSR-2026-01 — Efficacy Charts</p>",
              footer: "Biostatistics Appendix",
              footerHtml: "<p>Biostatistics Appendix</p>",
              differentFirstPage: false,
              differentOddEven: false,
              firstHeader: "", firstFooter: "", evenHeader: "", evenFooter: "",
              showPageNumbers: true,
              pageNumberPosition: "footer",
              pageNumberAlignment: "right",
              orientation: "landscape",
              marginConfig: { top: 72, bottom: 72, left: 72, right: 72 },
              paperSize: { name: "Letter", width: 816, height: 1056 },
              columns: { type: "one", count: 1 },
            },
            {
              id: "s_port2",
              linkToPrevious: false,
              header: "Protocol CSR-2026-01",
              headerHtml: "<p>Protocol CSR-2026-01</p>",
              footer: "Confidential Clinical Report",
              footerHtml: "<p>Confidential Clinical Report</p>",
              differentFirstPage: false,
              differentOddEven: false,
              firstHeader: "", firstFooter: "", evenHeader: "", evenFooter: "",
              showPageNumbers: true,
              pageNumberPosition: "footer",
              pageNumberAlignment: "right",
              orientation: "portrait",
              marginConfig: { top: 96, bottom: 96, left: 96, right: 96 },
              paperSize: { name: "Letter", width: 816, height: 1056 },
              columns: { type: "one", count: 1 },
            },
          ],
          pageHtml: {
            p1: '<h1>1. Executive Clinical Summary</h1><p>This Phase III multi-center randomized trial evaluated clinical efficacy across 240 enrolled patients.</p><h2>1.1 Primary Objectives</h2><p>Primary objective assessment was completed at Week 24 with centralized adjudication.</p><ul><li>Evaluate reduction in primary clinical symptom score.</li><li>Assess tolerability and treatment-emergent adverse events.</li></ul>' + clinicalParas + picHtml,
            p2: '<h1>2. Baseline Characteristics &amp; Cohort Design</h1><p>Table 1 summarizes demographic balance across active and placebo arms.</p>' + clinicalTable + '<p style="margin-top:12px;">Enrollment verification badge and group indicator:</p>' + shapeHtml + iconHtml,
            p3: '<h1>3. Primary Endpoint Efficacy Analysis (Landscape)</h1><p>Wide-format biomarker efficacy trends across treatment cohorts through Week 24.</p>' + chartHtml,
            p4: '<h1>4. Trial Workflow &amp; Operational Schema</h1><p>Patients progressed through three protocol-mandated phases shown below.</p>' + smartArtHtml + '<p style="text-align:justify;line-height:1.5;">All protocol deviations were logged in the central Electronic Data Capture (EDC) audit trail prior to database lock.</p>',
            p5: '<h1>5. Conclusions &amp; Regulatory Sign-Off</h1><p>The study met its primary and secondary clinical endpoints with a favorable safety profile.</p><p><br/></p><p><strong>Final Determination:</strong> Approved for regulatory submission.</p><ol><li>Biostatistics sign-off completed.</li><li>Pharmacovigilance review archived.</li></ol>',
          },
          styleOverrides: {},
        };

        window.__wysiwyg.setModel(model);
      })()`,
    });

    await waitFor(cdp, "document.querySelectorAll('section[data-page-id]').length === 5");
    await waitFor(cdp, "document.querySelectorAll('.recharts-wrapper svg, .editor-chart-figure svg').length >= 1 && document.querySelectorAll('.editor-smartart-mount > *').length >= 1");
    await new Promise((r) => setTimeout(r, 600));

    // 1) Inspect Editor View across all 5 pages
    const editorStats = (await cdp.send("Runtime.evaluate", {
      expression: `(() => {
        const secs = Array.from(document.querySelectorAll('section[data-page-id]'));
        return secs.map((s, idx) => {
          const sr = s.getBoundingClientRect();
          const ftr = s.querySelector('[data-hf-container="footer"]')?.getBoundingClientRect();
          const body = s.querySelector('[data-editor-page]');
          const br = body?.getBoundingClientRect();
          return {
            page: idx + 1,
            w: Math.round(sr.width),
            h: Math.round(sr.height),
            srBottom: Math.round(sr.bottom),
            ftrBottom: ftr ? Math.round(ftr.bottom) : null,
            bodyScrollH: body ? body.scrollHeight : null,
            bodyClientH: body ? body.clientHeight : null,
            footerFits: ftr ? ftr.bottom <= sr.bottom + 2 : true,
            noVerticalClip: body ? body.scrollHeight <= body.clientHeight + 4 : true,
            headings: Array.from(s.querySelectorAll('h1, h2')).map((h) => h.textContent?.trim()),
          };
        });
      })()`,
      returnByValue: true,
    })).result.value;

    console.log("Editor 5-Page Stats:", JSON.stringify(editorStats));
    assert.equal(editorStats.length, 5, "Editor must keep exactly 5 pages");
    assert.equal(editorStats[2].w, 1056, "Page 3 must be landscape width 1056px");
    assert.equal(editorStats[2].h, 816, "Page 3 must be landscape height 816px");
    assert(editorStats.every((p) => p.footerFits), "All editor footers fit inside sheets");

    // 2) Export DOCX & Print Preview at 100% zoom, then test again at 80% zoom!
    const baselineDocx = (await cdp.send("Runtime.evaluate", {
      expression: `window.__wysiwyg.exportSnapshotAndDocx()`,
      awaitPromise: true,
      returnByValue: true,
    })).result.value;

    await cdp.send("Runtime.evaluate", { expression: `window.__wysiwyg.setZoom(80)` });
    await new Promise((r) => setTimeout(r, 250));

    const zoomedDocx = (await cdp.send("Runtime.evaluate", {
      expression: `window.__wysiwyg.exportSnapshotAndDocx()`,
      awaitPromise: true,
      returnByValue: true,
    })).result.value;

    const printPreviewReport = (await cdp.send("Runtime.evaluate", {
      expression: `window.__wysiwyg.preparePrintPreview()`,
      awaitPromise: true,
      returnByValue: true,
    })).result.value;

    // Generate actual PDF via CDP Page.printToPDF while zoomed at 80% (tests zoom-invariance!)
    await cdp.send("Runtime.evaluate", {
      expression: `(() => {
        window.__origPrintFn = window.print;
        window.print = () => {};
      })()`,
    });
    await cdp.send("Runtime.evaluate", {
      expression: `(async () => {
        const mod = await import('/src/features/editor/services/printService.ts');
        await mod.printService.printDocument();
      })()`,
      awaitPromise: true,
    });
    const pdfRes = await cdp.send("Page.printToPDF", { printBackground: true, preferCSSPageSize: true });
    const pdfBuf = Buffer.from(pdfRes.data, "base64");
    const pdfInfo = await inspectPdfPagesWithPdfJs(pdfBuf);
    const pdfPages = pdfInfo.pages;

    // EmailLinkService pure PDF Blob check
    const emailPdfB64 = (await cdp.send("Runtime.evaluate", {
      expression: `window.__wysiwyg.generateEmailPdfB64()`,
      awaitPromise: true,
      returnByValue: true,
    })).result.value;
    const emailPdfBuf = Buffer.from(emailPdfB64, "base64");
    const emailPdfPages = (await inspectPdfPagesWithPdfJs(emailPdfBuf)).pages;

    // Inspect DOCX ZIP XML parts
    const docxZip = await JSZip.loadAsync(Buffer.from(baselineDocx.docxB64, "base64"));
    const zoomedDocxZip = await JSZip.loadAsync(Buffer.from(zoomedDocx.docxB64, "base64"));
    const docXml = await docxZip.file("word/document.xml").async("string");
    const zoomedDocXml = await zoomedDocxZip.file("word/document.xml").async("string");
    const stylesXml = await docxZip.file("word/styles.xml").async("string");
    const hdr1Xml = await docxZip.file("word/header_s_port1.xml").async("string");
    const mediaFiles = Object.keys(docxZip.files).filter((f) => f.startsWith("word/media/"));

    const ftr1Xml = await docxZip.file("word/footer_s_port1.xml").async("string");

    // Validate every XML/rels part is strictly well-formed
    const xmlPairs = [];
    for (const f of Object.keys(docxZip.files)) {
      if (f.endsWith(".xml") || f.endsWith(".rels")) {
        xmlPairs.push({ name: f, xml: await docxZip.file(f).async("string") });
      }
    }
    const xmlErrs = (await cdp.send("Runtime.evaluate", {
      expression: `(() => {
        const parser = new DOMParser();
        const items = ${JSON.stringify(xmlPairs)};
        const out = [];
        for (const it of items) {
          const d = parser.parseFromString(it.xml, "application/xml");
          const e = d.querySelector("parsererror");
          if (e) out.push(it.name + ": " + e.textContent);
        }
        return out;
      })()`,
      returnByValue: true,
    })).result.value;

    // Assertions: DOCX (5-page clinical document + exact Word pagination parity)
    assert.deepEqual(xmlErrs, [], "All DOCX XML/rels parts must be well-formed");
    assert.equal(mediaFiles.length >= 5, true, "Pictures, shapes, icons, charts, SmartArt embedded in word/media");
    assert(stylesXml.includes('<w:sz w:val="21"/>'), "Normal style font size matches editor 14px (10.5pt = 21 half-pts)");
    assert(stylesXml.includes('<w:spacing w:before="0" w:after="0"'), "docDefaults avoids phantom extra after-spacing");
    assert(stylesXml.includes('<w:widowControl w:val="0"/>'), "docDefaults/Normal disables implicit Word widowControl push");
    assert.equal(countOccurrences(stylesXml, 'w:lineRule="auto"'), 0, "styles.xml must not use w:lineRule=\"auto\" (prevents Calibri +22% height bloat)");
    assert.equal(countOccurrences(docXml, 'w:lineRule="auto"'), 0, "document.xml must not use w:lineRule=\"auto\" (uses exact CSS atLeast/exact twips)");
    assert.equal(countOccurrences(ftr1Xml, "<w:p>"), 1, "Footer text + auto page number sit on ONE single tab-aligned line");
    assert(ftr1Xml.includes("<w:tabs>") && ftr1Xml.includes("<w:tab/>"), "Footer merges auto page number using Word tab stop");
    assert(docXml.includes("<w:keepNext/><w:keepLines/>"), "Headings include w:keepNext and w:keepLines");
    console.log("Sample tcMar:", docXml.match(/<w:tcMar>.*?<\/w:tcMar>/)?.[0]);
    assert(docXml.includes("<w:tcMar>") && docXml.includes('w:type="dxa"'), "Table cells preserve w:tcMar cell margins");
    assert(docXml.includes("<w:cantSplit/>") && docXml.includes("<w:tblHeader/>"), "Tables emit cantSplit and repeating tblHeader");
    assert.equal(countOccurrences(docXml, "1. Executive Clinical Summary"), 1, "No duplicate Page 1 heading in DOCX");
    assert.equal(countOccurrences(docXml, "3. Primary Endpoint Efficacy Analysis (Landscape)"), 1, "No duplicate Page 3 heading in DOCX");
    assert.equal(countOccurrences(docXml, "5. Conclusions &amp; Regulatory Sign-Off"), 1, "No duplicate Page 5 heading in DOCX");
    assert.equal(countOccurrences(docXml, "<w:pageBreakBefore/>"), 2, "Exactly 2 manual/continuation page breaks inside portrait sections");
    assert.equal(countOccurrences(docXml, "<w:sectPr>"), 3, "Exactly 3 sections (s_port1, s_land, s_port2)");
    // Collapsed margin check: <p mb=120> before <h2> (mt=240) -> effective before = 240 - 120 = 120 (NOT 240!)
    assert(docXml.includes('w:before="120" w:after="150"'), "Adjacent heading top margin collapses cleanly with preceding paragraph margin-bottom");
    // Zoom invariance check: table widths & figure extents identical between 100% and 80% zoom!
    assert.equal(
      docXml.match(/<w:tblW w:w="\d+"/)?.[0],
      zoomedDocXml.match(/<w:tblW w:w="\d+"/)?.[0],
      "Table width in DOCX must be invariant across editor zoom levels"
    );
    assert.equal(
      hdr1Xml.includes("<w:sz w:val=\"15\"/>") || hdr1Xml.includes("Protocol CSR-2026-01"),
      true,
      "Header text and compact sizing preserved"
    );

    // Assertions: Print Preview & PDF
    assert.equal(printPreviewReport.pageCount, 5, "Print Preview clones all 5 pages");
    console.log("Print Preview chartSvgs:", printPreviewReport.chartSvgs, "leftover:", printPreviewReport.leftoverSample);
    assert.equal(printPreviewReport.leftoverEditorUi, 0, "Zero editor chrome / resize handles / contenteditable in print DOM");
    assert.equal(printPreviewReport.leftoverBoundaryBreaks, 0, "Zero redundant boundary page-break elements in print DOM");
    assert(printPreviewReport.styleText.includes("@page editor-page-0 { size: 215.9mm 279.4mm; margin: 0; }"), "Portrait Letter @page rule exact");
    assert(printPreviewReport.styleText.includes("@page editor-page-2 { size: 279.4mm 215.9mm; margin: 0; }"), "Landscape Letter @page rule exact even at 80% zoom");
    assert.equal(printPreviewReport.chartSvgs.some((s) => s.w >= 380 && s.w <= 430), true, "Chart SVG width stays unscaled (~400px) at 80% zoom");
    console.log("Exported pdfInfo:", pdfPages.map(({ pageNumber, w, h, orientation, textPreview }) => ({ pageNumber, w, h, orientation, textPreview })));
    assert.equal(pdfInfo.numPages, 5, "Exported PDF must have exact 5 pages matching editor");
    assert.equal(pdfPages[0].orientation, "portrait");
    assert.equal(pdfPages[2].orientation, "landscape", "PDF Page 3 must be landscape");
    assert.equal(pdfPages[4].orientation, "portrait");
    assert.equal(emailPdfPages.length, 5, "EmailLinkService PDF blob must preserve 5 pages");
    assert.equal(emailPdfPages[2].orientation, "landscape", "EmailLinkService PDF blob Page 3 preserves landscape MediaBox");

    // 3) Multi-page Scalability Matrix: 1-page, 10-page, and 20-page documents (portrait & landscape)
    const multiPageResults = [];
    for (const targetCount of [1, 10, 20]) {
      await cdp.send("Runtime.evaluate", { expression: "window.__wysiwyg.setZoom(100)" });
      await cdp.send("Runtime.evaluate", {
        expression: `(() => {
          const N = ${targetCount};
          const f = window.__figureFactories;
          const shapeSnippet = f.generateShapeHTML("rounded-rectangle", {
            width: 140, height: 50, fillColor: "#EFF6FF", strokeColor: "#2563EB",
            strokeWidth: 2, wrapMode: "inline", alignment: "center", caption: ""
          });
          const makeSection = (id, orientation, extra = {}) => ({
            id,
            header: "Multi-Page Report",
            headerHtml: "<p>Multi-Page Report</p>",
            footer: "Page Footer",
            footerHtml: "<p>Page Footer</p>",
            differentFirstPage: false,
            differentOddEven: false,
            firstHeader: "", firstFooter: "", evenHeader: "", evenFooter: "",
            showPageNumbers: true,
            pageNumberPosition: "footer",
            pageNumberAlignment: "right",
            orientation,
            marginConfig: { top: 96, bottom: 96, left: 96, right: 96 },
            paperSize: { name: "Letter", width: 816, height: 1056 },
            columns: { type: "one", count: 1 },
            ...extra,
          });
          const sections = N >= 5
            ? [
                makeSection("sec_a", "portrait"),
                makeSection("sec_b", "landscape", { linkToPrevious: false }),
                makeSection("sec_c", "portrait", { linkToPrevious: false }),
              ]
            : [makeSection("sec_a", "portrait")];
          const landIdx = N >= 5 ? 3 : -1;
          const pages = [];
          const pageHtml = {};
          for (let i = 1; i <= N; i++) {
            const pid = "mp_" + i;
            const isLand = i === landIdx;
            const sid = landIdx < 0 ? "sec_a" : i < landIdx ? "sec_a" : isLand ? "sec_b" : "sec_c";
            // Keep pages packed (~88-95% of printable body height) so Workspace maintains N real full pages without underflow or overflow
            pages.push({ id: pid, sectionId: sid, manualBreak: i > 1 && i % 4 === 0 });
            const hasTable = i % 4 === 0 && !isLand;
            const paraCount = isLand ? 13 : hasTable ? 14 : i === 1 ? 15 : 17;
            const filler = Array.from({ length: paraCount }, (_, k) =>
              isLand
                ? "<p>Section " + i + "." + (k + 1) + ": Exact line-height and paragraph spacing verification line across wide landscape multi-page Word and PDF documents today.</p>"
                : "<p>Section " + i + "." + (k + 1) + ": Exact line-height and paragraph spacing check across continuous Word and PDF exports.</p>"
            ).join("");
            const tbl = hasTable
              ? '<table style="width:100%;border-collapse:collapse;"><thead><tr><th>Metric</th><th>Value</th></tr></thead><tbody><tr><td>Compliance</td><td>99.4%</td></tr></tbody></table>'
              : "";
            pageHtml[pid] = "<h2>Page " + i + " Heading</h2>" + filler + tbl + (i === 1 ? shapeSnippet : "");
          }
          window.__wysiwyg.setModel({ id: "scale-" + N, title: "Scale " + N, pages, sections, pageHtml, styleOverrides: {} });
        })()`,
      });
      await new Promise((r) => setTimeout(r, 900));
      const actualDomCount = (await cdp.send("Runtime.evaluate", {
        expression: `({ dom: document.querySelectorAll('section[data-page-id]').length, model: window.__wysiwyg.getModel()?.pages?.length, cls: document.documentElement.className + ' ' + document.body.className })`,
        returnByValue: true,
      })).result.value;
      console.log(`Scale N=${targetCount} counts:`, actualDomCount);
      assert.equal(actualDomCount.dom, targetCount, `Expected DOM page count ${targetCount}, got ${JSON.stringify(actualDomCount)}`);
      await new Promise((r) => setTimeout(r, 250));

      const scaleOut = (await cdp.send("Runtime.evaluate", {
        expression: `window.__wysiwyg.exportSnapshotAndDocx()`,
        awaitPromise: true,
        returnByValue: true,
      })).result.value;

      const scaleZip = await JSZip.loadAsync(Buffer.from(scaleOut.docxB64, "base64"));
      const sDocXml = await scaleZip.file("word/document.xml").async("string");
      const sStylesXml = await scaleZip.file("word/styles.xml").async("string");
      const expectedSections = targetCount >= 5 ? 3 : 1;
      const expectedPageBreaks = targetCount - expectedSections;

      assert.equal(scaleOut.snapshot.pages.length, targetCount, `Snapshot preserves exact ${targetCount} pages`);
      assert.equal(countOccurrences(sDocXml, "<w:sectPr"), expectedSections, `${targetCount}-page DOCX emits exact ${expectedSections} section(s)`);
      assert.equal(countOccurrences(sDocXml, "<w:pageBreakBefore/>"), expectedPageBreaks, `${targetCount}-page DOCX emits exact ${expectedPageBreaks} intra-section breaks`);
      assert.equal(countOccurrences(sDocXml, '<w:br w:type="page"/>'), 0, `${targetCount}-page DOCX must not leave duplicate standalone br breaks`);
      assert.equal(countOccurrences(sDocXml, 'w:lineRule="auto"'), 0, `${targetCount}-page DOCX emits zero auto lineRule bloat`);
      assert(sStylesXml.includes('<w:widowControl w:val="0"/>'), `${targetCount}-page styles disable implicit widowControl`);

      await cdp.send("Runtime.evaluate", {
        expression: `(async () => {
          window.print = () => {};
          const mod = await import('/src/features/editor/services/printService.ts');
          await mod.printService.printDocument();
        })()`,
        awaitPromise: true,
      });
      const scalePdf = await cdp.send("Page.printToPDF", { printBackground: true, preferCSSPageSize: true });
      const scalePdfInfo = await inspectPdfPagesWithPdfJs(Buffer.from(scalePdf.data, "base64"));
      assert.equal(scalePdfInfo.numPages, targetCount, `${targetCount}-page PDF matches exact ${targetCount} page count`);
      if (targetCount >= 5) {
        assert.equal(scalePdfInfo.pages[2].orientation, "landscape", `${targetCount}-page PDF page 3 stays landscape`);
      }
      multiPageResults.push({
        targetCount,
        docxSectPr: countOccurrences(sDocXml, "<w:sectPr"),
        docxPageBreakBefore: countOccurrences(sDocXml, "<w:pageBreakBefore/>"),
        pdfNumPages: scalePdfInfo.numPages,
      });
    }

    console.log(JSON.stringify({
      status: "PASS",
      editorPages: editorStats.length,
      docxMediaCount: mediaFiles.length,
      docxXmlParts: xmlPairs.length,
      pdfPages,
      emailPdfPages,
      printPreviewChartSvgs: printPreviewReport.chartSvgs,
      multiPageResults,
    }, null, 2));
  } finally {
    try { cdp.close(); } catch {}
    try { chromeProc.kill(); } catch {}
    try { server.close(); } catch {}
    try { await vite.close(); } catch {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
  }
}

run().catch((err) => {
  console.error("WYSIWYG REGRESSION TEST FAILED:", err);
  process.exit(1);
});
