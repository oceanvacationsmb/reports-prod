"use client";

import { AchFiles } from "./AchFiles";
import { AchConfirmation } from "./AchConfirmation";
import type { Review, Instruction } from "@/lib/reporting/ach-records";
import { combineCloseout, readCloseoutPdf } from "@/lib/closeout-pdf";
import { useEffect, useState } from "react";
import { FileText, Mail, Printer } from "lucide-react";
import { TaxesPage, type CloseoutTaxPacket } from "@/components/TaxesPage";

const labels = {
  all: "End-of-Month Packet",
  taxes: "Taxes",
  statements: "Owner Statements",
  ach: "ACH"
};
type Section = keyof typeof labels;

export function Closeouts({ month, year, onEmailAll, emailBusy, onAchChanged }: {
  month: number; year: number; onEmailAll: () => void; emailBusy: boolean; onAchChanged: () => void;
}) {
  const [packet, setPacket] = useState<CloseoutTaxPacket | null>(null);
  const [filesOpen, setFilesOpen] = useState(false);
  const [ach, setAch] = useState<{ html: string; busy: boolean; error: string; review?: Review }>({ html: "", busy: false, error: "" });
  const [printing, setPrinting] = useState<Section | null>(null);
  const [ready, setReady] = useState<{ url: string; title: string } | null>(null);
  useEffect(() => () => { if (ready) URL.revokeObjectURL(ready.url); }, [ready]);
  const [error, setError] = useState("");
  const period = new Date(year, month - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
  const query = new URLSearchParams({ month: String(month), year: String(year) });

  async function loadAch(recordAch?: { processed: string; selected: Instruction[] }) {
    if (ach.busy) return false;
    if (!recordAch) setAch({ html: "", busy: true, error: "" });
    try {
      const response = await fetch("/api/reports", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reportKey: "summary", summaryView: "ach", month, year, recordAch })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to load ACH instructions.");
      if (recordAch && !result.report.achReview) throw new Error("Reload to verify ACH status before trying again.");
      setAch({ html: result.report.html, review: result.report.achReview, busy: false, error: "" });
      return true;
    } catch (err) {
      if (recordAch) throw err;
      setAch({ html: "", busy: false, error: err instanceof Error ? err.message : "Unable to load ACH instructions." });
      return false;
    }
  }

  async function printPacket(section: Section) {
    const taxes = section === "all" || section === "taxes" ? packet : null;
    if ((section === "all" || section === "taxes") && !taxes) return;
    const title = `${labels[section]} - ${period}${taxes?.draft ? " - Draft Taxes" : ""}`;
    setPrinting(section);
    setReady(null);
    setError("");
    try {
      let pdf: Blob;
      if (section === "taxes" && taxes) {
        pdf = taxes.pdf;
      } else {
        query.set("section", section === "all" ? "owners" : section);
        const owners = await readCloseoutPdf(await fetch(`/api/admin/closeout?${query}`, {
          signal: AbortSignal.timeout(185_000)
        }));
        pdf = taxes ? await combineCloseout(taxes.pdf, owners, title) : owners;
      }
      setReady({ url: URL.createObjectURL(pdf), title });
    } catch (err) {
      setError(err instanceof Error && err.name === "TimeoutError"
        ? "PDF preparation timed out. Try again or print each section separately."
        : err instanceof Error ? err.message : "Unable to prepare the PDF.");
    } finally {
      setPrinting(null);
    }
  }

  function printButton(section: Section) {
    const needsTaxes = section === "all" || section === "taxes";
    return (
      <button className={section === "all" ? "primary-action" : "secondary-action"} type="button"
        onClick={() => void printPacket(section)} disabled={printing !== null || (needsTaxes && !packet)}>
        <Printer size={16} /> Print {labels[section]}
      </button>
    );
  }

  return (
    <section className="editor-panel closeout-panel" aria-label="Monthly closeout">
      <div className="closeout-heading">
        <h2>{period}</h2>
        {printButton("all")}
      </div>
      <div className="closeout-print-actions">
        {printButton("taxes")}
        {printButton("statements")}
        {printButton("ach")}
      </div>
      {!packet && <p role="status">See tax reports below for preparation status.</p>}
      {packet?.draft && <p role="status">Taxes include draft or missing forms. Review before printing.</p>}
      {printing && <p role="status">Preparing {labels[printing]} for {period}…</p>}
      {error && <p role="alert">{error}</p>}
      {ready && (
        <div className="closeout-print-actions">
          <span role="status">{ready.title} is ready.</span>
          <a href={ready.url} target="_blank" rel="noopener noreferrer">Open PDF</a>
          <a href={ready.url} download={ready.title + ".pdf"}>Download PDF</a>
          <iframe className="closeout-print-frame" title={ready.title} src={ready.url}
            onLoad={event => {
              try { event.currentTarget.contentWindow?.print(); }
              catch { setError("Automatic printing is unavailable. Open the PDF to print it."); }
            }} />
        </div>
      )}
      <div className="closeout-documents">
        <details className="closeout-document">
          <summary>Tax packet and individual tax reports</summary>
          <TaxesPage testMode closeoutPeriod={{ month, year }} onPacket={setPacket} />
        </details>
        <a className="closeout-document" href={`/print/batch?${query}&section=statements`} target="_blank" rel="noreferrer">
          <FileText size={18} /> All owner statements
        </a>
        <details className="closeout-document" onToggle={(event) => {
          // Dialog and history toggles inside this section must not discard its form.
          if (event.target === event.currentTarget && event.currentTarget.open) void loadAch();
        }}>
          <summary>ACH instructions</summary>
          {ach.busy && <p role="status">Loading ACH instructions…</p>}
          {ach.error && <p role="alert">{ach.error}</p>}
          {ach.review && ach.review.lines.length > 0 && <>
            <button type="button" className="secondary-action" onClick={() => setFilesOpen(true)}>ACH bank files</button>
            {filesOpen && <AchFiles review={ach.review} close={() => setFilesOpen(false)} />}
          </>}
          {ach.review && (ach.review.lines.length > 0 || !!ach.review.history?.length) && (
            <AchConfirmation review={ach.review}
              onSave={async (processed, selected) => {
                if (!await loadAch({ processed, selected })) throw new Error("Wait for ACH instructions to finish loading.");
                onAchChanged();
              }}
              refresh={() => { onAchChanged(); return loadAch(); }} />
          )}
          {ach.html && <div className="report-preview" dangerouslySetInnerHTML={{ __html: ach.html }} />}
        </details>
      </div>
      <button className="secondary-action" type="button" onClick={onEmailAll} disabled={emailBusy}><Mail size={16} /> Statement Email Delivery</button>
    </section>
  );
}
