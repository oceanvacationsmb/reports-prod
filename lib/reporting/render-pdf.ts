import { stripAnnualInternalFees } from "./sanitize";
import chromium from "@sparticuz/chromium";
import { readFile } from "fs/promises";
import path from "path";
import puppeteer from "puppeteer-core";

const chromePaths = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"
];

function escapeHtml(value: unknown) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export async function findLocalChrome() {
  for (const chromePath of chromePaths) {
    try {
      await readFile(chromePath);
      return chromePath;
    } catch {
      // Try the next browser path.
    }
  }
  return "";
}

export async function renderPdf(html: string, title: string, overviewOnly = false, origin?: string) {
  const localChrome = await findLocalChrome();
  const css = await readFile(path.join(process.cwd(), "app/globals.css"), "utf8");

  const htmlDocument = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>${escapeHtml(title)}</title>
    ${origin ? `<base href="${escapeHtml(origin)}/" />` : ""}
    <style>${css}</style>
    <style>
      body { background: #fff; }
      .pdf-shell { background: #fff; }
      .row-actions, .gri-address-hint { display: none !important; }
      .table-wrap { overflow: visible !important; }
      .report-document { min-width: 0 !important; box-shadow: none; }
      @page { size: letter portrait; margin: 0.45in; }
      @media print {
        .report-document { width: 100%; }
        .report-hero h1 { font-size: 20pt; }
        th, td { font-size: 6.6pt; padding: 3px 4px; }
        th { font-size: 5.9pt; }
        .metric { padding: 5px; }
        .report-document:has(.statement-month-summary) :is(.property-section, .table-wrap, table) {
          break-inside: auto;
        }
        .report-document:has(.statement-month-summary) :is(h2, h3) { break-after: avoid-page; }
        .report-document:has(.statement-month-summary) thead { display: table-header-group; }
        .pdf-statement-detail-start { break-before: page; }
        .report-document:has(.statement-month-summary) .pdf-statement-property-fits { break-inside: avoid-page; }
        .pdf-statement-property-fits > .property-header { break-after: avoid-page; }
        .pdf-statement-detail { margin-top: 0.8rem; }
        .pdf-statement-detail > h3 { break-after: avoid-page; margin: 0 0 0.4rem; }
        .pdf-statement-detail thead { break-inside: avoid-page; break-after: avoid-page; }
        .pdf-statement-detail tbody tr, .pdf-statement-detail tfoot { break-inside: avoid-page; }
        .pdf-statement-detail table { min-width: 0 !important; width: 100%; }
        .pdf-statement-detail :is(th, td) { white-space: normal; overflow-wrap: anywhere; }
        .pdf-statement-detail .table-wrap { overflow: visible !important; }
        .pdf-statement-cover { display: flow-root; }
        .annual-expense-list,
        .annual-expense-list .table-wrap, .annual-expense-list table {
          break-inside: auto;
          page-break-inside: auto;
        }
        .annual-expense-list h3 { break-after: avoid; }
        .annual-performance-summary td { font-size: 8pt; padding: 4px 5px; }
        .annual-performance-summary th { font-size: 7pt; padding: 4px 5px; }
        .annual-performance-summary h2 { font-size: 11pt; margin-bottom: 4px; }
        .annual-performance-summary .annual-performance-inline dt { font-size: 7.5pt; }
        .annual-performance-summary .annual-performance-inline dd { font-size: 10pt; }
        .annual-expense-list thead { display: table-header-group; }
        .annual-expense-list table { table-layout: fixed; width: 100%; }
        .annual-expense-list th:first-child { width: 10%; }
        .annual-expense-list th:nth-child(3) { width: 13%; }
        .annual-expense-list th:nth-child(4) { width: 10%; }
        .annual-expense-list td:nth-child(n+3),
        .annual-expense-list th:last-child, [data-invoice-link] {
          white-space: nowrap !important;
          overflow-wrap: normal !important;
        }
        .annual-expense-list tr { break-inside: avoid; }
        .annual-expense-list { break-before: page; }
        .annual-ach-code { font-size: 0.9em; font-weight: 700; white-space: nowrap; }
        .annual-ach-code.ovp { color: #14613f; }
        .annual-ach-code.udp { color: #a12723; }
        .annual-ach-section { margin-top: 14pt; break-inside: avoid; page-break-inside: avoid; }
        .annual-ach-section > :is(p, h3) { break-after: avoid; margin: 0 0 6px; }
        .gri-document .report-hero {
          display: grid;
          grid-template-columns: minmax(0, 1fr) auto;
          column-gap: 18px;
          row-gap: 4px;
          align-items: start;
          padding-bottom: 14px;
        }
        .gri-document .report-hero p {
          grid-column: 1;
          margin-bottom: 2px;
          font-size: 0;
        }
        .gri-document .report-hero p::before {
          content: "OCEAN VACATIONS INC.";
          display: block;
          color: var(--jade);
          font-size: 10pt;
          font-weight: 800;
        }
        .gri-document .report-hero p::after {
          content: "www.oceanvacationsmb.com";
          display: block;
          margin-top: 8px;
          color: #18221f;
          font-size: 8.5pt;
          font-weight: 400;
          text-transform: none;
        }
        .gri-document .report-hero h1 {
          grid-column: 1 / -1;
          grid-row: 4;
          margin-top: 14px;
          text-align: center;
          font-family: Arial, Helvetica, sans-serif;
          font-size: 12pt;
          font-weight: 800;
          line-height: 1.25;
        }
        .gri-document .gri-title-label {
          display: none;
        }
        .gri-document .report-hero > span {
          grid-column: 2;
          grid-row: 1;
          margin-top: 0;
          color: #18221f;
          font-size: 9pt;
          font-weight: 800;
          text-align: right;
        }
        .gri-document .report-hero > span::before {
          content: "PERIOD ";
          color: #6f817c;
          font-weight: 800;
        }
        .gri-document .report-hero-details {
          grid-column: 1;
          margin-top: 0;
          gap: 2px;
          display: grid;
          font-size: 8.5pt;
        }
        .gri-document .metric-grid {
          display: block;
          margin: 12px 0 14px;
        }
        .gri-document .metric:first-child {
          display: none;
        }
        .gri-document .metric {
          min-height: 0;
          padding: 12px;
          text-align: center;
        }
        .gri-document .metric span,
        .gri-document .metric strong {
          display: block;
        }
        .gri-document .metric span {
          font-size: 7pt;
          font-weight: 800;
        }
        .gri-document .metric strong {
          margin-top: 5px;
          font-size: 13pt;
        }
        .gri-document .property-section {
          margin-top: 0;
          padding-top: 0;
          border-top: 0;
        }
        .gri-document .property-header {
          display: none;
        }
        .gri-document th,
        .gri-document td {
          font-size: 7pt;
          padding: 4px 5px;
        }
      }
    </style>
  </head>
  <body>
    <main class="pdf-shell">
      ${stripAnnualInternalFees(html)}
    </main>
  </body>
</html>`;

  const browser = await puppeteer.launch({
    args: localChrome
      ? ["--disable-gpu", "--no-sandbox", "--disable-setuid-sandbox"]
      : await puppeteer.defaultArgs({ args: chromium.args, headless: "shell" }),
    executablePath: localChrome || await chromium.executablePath(),
    headless: localChrome ? true : "shell"
  });

  try {
    const page = await browser.newPage();
    await page.setContent(htmlDocument, { waitUntil: "load" });
    await page.$$eval("a[href]", (links) => {
      for (const link of links) {
        if (!(link instanceof HTMLAnchorElement)) continue;
        if (!link.hasAttribute("data-invoice-link") && !/^Invoice$/i.test(link.textContent?.trim() || "") &&
          !/^\/api\/invoices\/[a-f0-9]{24}$/i.test(link.pathname)) continue;
        if (!/^https?:$/.test(link.protocol)) continue;
        link.href = link.href;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
      }
    });
    if (overviewOnly) {
      await page.evaluate(() => {
        const gross = document.querySelector(".owner-statement-gross");
        const net = document.querySelector(".statement-year-to-date");
        gross?.remove();
        const overview = document.createElement("article");
        overview.className = "report-document owner-overview-document";
        const summaries = document.createElement("section");
        summaries.className = "owner-portal-home-overviews";
        for (const chart of [gross, net]) {
          if (!chart) continue;
          const wrapper = document.createElement("div");
          wrapper.className = "owner-portal-home-summary";
          wrapper.append(chart);
          summaries.append(wrapper);
        }
        if (!summaries.children.length) throw new Error("No financial overview is available for this year.");
        overview.append(summaries);
        for (const section of document.querySelectorAll(".overview-export-details > *")) overview.append(section);
        document.querySelector(".pdf-shell")?.replaceChildren(overview);
      });
    }
    await page.$$eval("details.statement-details, details.annual-reservations, details:has(> .table-wrap)", (sections) => {
      for (const section of sections) if (section instanceof HTMLDetailsElement) section.open = true;
    });
    // Measure against the same letter-size content area used by the PDF.
    await page.setViewport({ width: 730, height: 970 });
    await page.emulateMediaType("print");
    await page.evaluate(async () => {
      await document.fonts.ready;
      for (const report of document.querySelectorAll(".report-document")) {
        if (!report.querySelector(".statement-month-summary")) continue;
        const firstDetail = report.querySelector("details.statement-details");
        if (!firstDetail) continue;
        let detailStart: Element = firstDetail;
        while (detailStart.parentElement && detailStart.parentElement !== report) detailStart = detailStart.parentElement;
        detailStart.classList.add("pdf-statement-detail-start");

        const cover = document.createElement("div");
        cover.className = "pdf-statement-cover";
        report.prepend(cover);
        while (cover.nextElementSibling && cover.nextElementSibling !== detailStart) {
          cover.append(cover.nextElementSibling);
        }
        const availableHeight = 10.1 * 96 - 20;
        const coverHeight = cover.getBoundingClientRect().height;
        if (coverHeight > availableHeight) cover.style.zoom = String(availableHeight / coverHeight);

        for (const details of report.querySelectorAll("details.statement-details")) {
          const section = document.createElement("section");
          section.className = "pdf-statement-detail";
          if (details === detailStart) section.classList.add("pdf-statement-detail-start");
          const summary = details.querySelector(":scope > summary");
          if (summary) {
            const heading = document.createElement("h3");
            heading.textContent = summary.textContent;
            summary.remove();
            section.append(heading);
          }
          section.append(...details.childNodes);
          details.replaceWith(section);
        }
        for (const property of report.querySelectorAll<HTMLElement>(".property-section")) {
          const styles = getComputedStyle(property);
          const height = property.getBoundingClientRect().height + parseFloat(styles.marginTop) + parseFloat(styles.marginBottom);
          if (height <= availableHeight) property.classList.add("pdf-statement-property-fits");
        }
      }
    });
    const pdf = await page.pdf({
      displayHeaderFooter: false,
      format: "letter",
      preferCSSPageSize: true,
      printBackground: true
    });
    return Buffer.from(pdf);
  } finally {
    await browser.close();
  }
}
