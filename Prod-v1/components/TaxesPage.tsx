"use client";

import { useEffect, useState } from "react";
import { FileText, Printer } from "lucide-react";
import { TaxFormsPanel, type GeneratedTaxPdf } from "@/components/TaxFormsPanel";
import type { PropertyTaxReport } from "@/lib/reporting/report-taxes";

const months = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December"
];

function money(value: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value || 0);
}

async function readReport(month: number, year: number) {
  const response = await fetch(`/api/report-taxes?month=${month}&year=${year}`);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Unable to load report taxes.");
  return data.report as PropertyTaxReport;
}

export function TaxesPage({ testMode = false }: { testMode?: boolean }) {
  const today = new Date();
  const [month, setMonth] = useState(String(today.getMonth() + 1));
  const [year, setYear] = useState(String(today.getFullYear()));
  const [report, setReport] = useState<PropertyTaxReport | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const years = [today.getFullYear() - 1, today.getFullYear(), today.getFullYear() + 1];

  useEffect(() => {
    let ignore = false;
    setBusy(true);
    setError("");
    readReport(Number(month), Number(year))
      .then((next) => {
        if (!ignore) setReport(next);
      })
      .catch((err: unknown) => {
        if (!ignore) {
          setReport(null);
          setError(err instanceof Error ? err.message : "Unable to load report taxes.");
        }
      })
      .finally(() => {
        if (!ignore) setBusy(false);
      });
    return () => {
      ignore = true;
    };
  }, [month, year, reloadKey]);

  const [generateKey, setGenerateKey] = useState(0);
  const [monthsLate, setMonthsLate] = useState("0");

  const [files, setFiles] = useState<GeneratedTaxPdf[]>([]);

  const [packetUrl, setPacketUrl] = useState("");
  const [packetStatus, setPacketStatus] = useState("");

  async function buildPacket(report: PropertyTaxReport, files: GeneratedTaxPdf[]) {
      const { PDFDocument, StandardFonts } = await import("pdf-lib");
      const packet = await PDFDocument.create();
      const font = await packet.embedFont(StandardFonts.Helvetica);
      let page = packet.addPage([612, 792]);
      let y = 738;
      const line = (text: string, size = 10) => {
        if (y < 54) { page = packet.addPage([612, 792]); y = 738; }
        const safeText = text.replace(/[^\x20-\x7E]/g, " ");
        page.drawText(safeText, { x: 46, y, size, font });
        y -= size + 8;
      };
      line("Ocean Vacations | Tax Report", 18);
      line(report.periodLabel, 13);
      line(`Amount to report: ${money(report.amountToReport)} | Collected tax: ${money(report.totalTax)}`);
      line("SC MyDORWAY", 14);
      line(`Amount to review: ${money(report.amountToReport)}`);
      line("Review eligibility and adjustments, then enter the amount in MyDORWAY.");
      line("Provide the net taxable sales and address for each reportable location.");
      for (const group of report.groups) {
        line(group.destination, 12);
        for (const row of group.rows) line(`${row.property}: ${money(row.amountToReport)} | tax ${money(row.totalTax)}`);
      }
      const missing = files.filter((file) => !file.pdf).map((file) => file.name);
      if (missing.length) line(`Unavailable PDFs: ${missing.join(", ")}`, 10);
      for (const file of files) {
        if (!file.pdf) continue;
        const bytes = Uint8Array.from(atob(file.pdf), (character) => character.charCodeAt(0));
        const pdf = await PDFDocument.load(bytes);
        // Paint filled widgets before copying, so values survive merging.
        const form = pdf.getForm();
        for (const field of form.getFields()) {
          for (const widget of field.acroField.getWidgets()) {
            if (widget.getAppearances()?.normal) continue;
            const { width, height } = widget.getRectangle();
            const blank = pdf.context.formXObject([], { BBox: [0, 0, width, height] });
            widget.setNormalAppearance(pdf.context.register(blank));
          }
        }
        form.flatten({ updateFieldAppearances: false });
        const pages = await packet.copyPages(pdf, pdf.getPageIndices());
        pages.forEach((formPage) => packet.addPage(formPage));
      }
      if (testMode) packet.addJavaScript("PrintTaxReports", "this.print({bUI: true, bSilent: false});");
      return new Blob([new Uint8Array(await packet.save())], { type: "application/pdf" });
  }

  useEffect(() => {
    if (!testMode || !report || !files.some((file) => file.pdf)) return;
    let current = true;
    let url = "";
    const controller = new AbortController();
    setPacketStatus("Preparing print packetâ€¦");
    void (async () => {
      try {
        const packet = await buildPacket(report, files);
        if (!current) return;
        url = URL.createObjectURL(packet);
        setPacketUrl(url);
        if (files.some((file) => !file.pdf)) {
          setPacketStatus("Print packet is incomplete. Tax History saves only complete packages.");
          return;
        }
        const result = await fetch(`/api/tax-history?year=${year}&month=${month}`, {
          method: "POST", body: packet, signal: controller.signal
        });
        if (!result.ok) throw new Error("Unable to save the report to Tax History.");
        const saved = await result.json() as { id: string };
        if (current) {
          setPacketUrl(`/api/tax-history?id=${encodeURIComponent(saved.id)}`);
          setPacketStatus("Saved to Tax History.");
        }
      } catch (error) {
        if (current) setPacketStatus(error instanceof Error ? error.message : "Unable to prepare the print packet.");
      }
    })();
    return () => {
      current = false;
      controller.abort();
      setPacketUrl("");
      setPacketStatus("");
      if (url) URL.revokeObjectURL(url);
    };
  }, [testMode, report, files, year, month]);

  async function printPacket() {
    if (!report) return;
    const tab = window.open("about:blank", "_blank");
    if (!tab) return;
    tab.opener = null;
    try {
      tab.location.href = URL.createObjectURL(await buildPacket(report, files));
    } catch {
      tab.close();
      setError("Unable to open the print packet. Generate the PDFs and try again.");
    }
  }

  const canPrint = Boolean(report && !busy && !error);

  return (
    <section className={testMode ? "view-band tax-sheet tax-test" : "view-band tax-sheet"}>
      <form className="control-grid screen-controls" onSubmit={(event) => event.preventDefault()}>
        <label>
          Month
          <select value={month} disabled={busy} onChange={(event) => { setMonth(event.target.value); setGenerateKey(0); setFiles([]); }}>
            {months.map((label, index) => (
              <option key={label} value={String(index + 1)}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Year
          <select value={year} disabled={busy} onChange={(event) => { setYear(event.target.value); setGenerateKey(0); setFiles([]); }}>
            {years.map((value) => (
              <option key={value} value={String(value)}>
                {value}
              </option>
            ))}
          </select>
        </label>
        {!testMode && <label>
          Months late
          <input type="number" min="0" max="24" value={monthsLate} onChange={(event) => { setMonthsLate(event.target.value); setGenerateKey(0); setFiles([]); }} />
        </label>}
        <button className="primary-action" type="button" onClick={() => { setFiles([]); setGenerateKey((current) => current + 1); }} disabled={!canPrint || Number(monthsLate) < 0 || Number(monthsLate) > 24 || !Number.isInteger(Number(monthsLate))}>
          <FileText size={18} />
          {testMode ? "Generate Tax Reports" : "Generate"}
        </button>
        {testMode ? (
          packetUrl
            ? <a className="secondary-action" href={packetUrl} target="_blank" rel="noopener noreferrer"><Printer size={18} />Print Reports</a>
            : <button className="secondary-action" type="button" disabled><Printer size={18} />Print Reports</button>
        ) : <button className="secondary-action" type="button" onClick={() => void printPacket()} disabled={!canPrint || !files.some((file) => file.pdf)}>
          <Printer size={18} />
          Print
        </button>}
      </form>

      {testMode && packetStatus && <p className="helper-line" role="status">{packetStatus}</p>}

      {busy && (
        <p className="helper-line" role="status">
          Loading {months[Number(month) - 1]} {year} taxes...
        </p>
      )}

      {error && (
        <div className="message error" role="alert">
          <span>{error}</span>
          <button className="secondary-action" type="button" onClick={() => setReloadKey((value) => value + 1)}>
            Retry
          </button>
        </div>
      )}

      {!busy && !error && report && report.properties === 0 && (
        <p className="empty-state">No properties are set up yet. Add properties before filing taxes.</p>
      )}

      {!busy && !error && report && report.properties > 0 && (
        <>
          <section className="editor-panel">
            <div className={testMode ? "tax-test-summary" : "tax-summary-contents"}>
              <h2>SC MyDORWAY</h2>
              <p>{testMode ? "Amount to report" : "Amount to report for review"} <strong>{money(report.amountToReport)}</strong></p>
            </div>
          {testMode && generateKey > 0 && <TaxFormsPanel key={`${year}-${month}-${generateKey}`} month={month} year={year} monthsLate={monthsLate || "0"} onGenerated={setFiles} testReport={report} />}
          </section>
          {report.groups.map((group) => (
            <section className="tax-group" key={group.destination}>
              <h2>{group.destination}</h2>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Property</th><th>Amount to report</th><th>Total tax</th></tr></thead>
                  <tbody>{group.rows.map((row) => (
                    <tr key={row.property}>
                      <td>{row.property}{row.address && <small className="tax-property-address">{row.address}</small>}</td>
                      <td>{money(row.amountToReport)}</td><td>{money(row.totalTax)}</td>
                    </tr>
                  ))}</tbody>
                  <tfoot><tr><th>Total</th><th>{money(group.amountToReport)}</th><th>{money(group.totalTax)}</th></tr></tfoot>
                </table>
              </div>
            </section>
          ))}
          {!testMode && generateKey > 0 && <TaxFormsPanel key={`${year}-${month}-${generateKey}`} month={month} year={year} monthsLate={monthsLate || "0"} onGenerated={setFiles} />}
        </>
      )}
    </section>
  );
}
