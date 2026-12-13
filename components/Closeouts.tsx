"use client";

import { AchConfirmation } from "./AchConfirmation";
import type { Review, Instruction } from "@/lib/reporting/ach-records";
import { useState } from "react";
import { FileText, Mail, Printer } from "lucide-react";
import { TaxesPage, type CloseoutTaxPacket } from "@/components/TaxesPage";

export function Closeouts({ month, year, onEmailAll, emailBusy, onAchChanged }: {
  month: number; year: number; onEmailAll: () => void; emailBusy: boolean; onAchChanged: () => void;
}) {
  const [packet, setPacket] = useState<CloseoutTaxPacket | null>(null);
  const [ach, setAch] = useState<{ html: string; busy: boolean; error: string; review?: Review }>({ html: "", busy: false, error: "" });
  const [printing, setPrinting] = useState(false);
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

  async function printPacket() {
    if (!packet) return;
    const tab = window.open("about:blank", "_blank");
    if (!tab) {
      setError("Allow pop-ups to open the print packet.");
      return;
    }
    tab.opener = null;
    setPrinting(true);
    setError("");
    try {
      const params = new URLSearchParams(query);
      if (packet.draft) params.set("draft", "1");
      const response = await fetch(`/api/admin/closeout?${params}`, { method: "POST", body: packet.pdf });
      if (!response.ok) {
        const text = await response.text();
        throw new Error(text || "Unable to prepare the end-of-month packet.");
      }
      const href = URL.createObjectURL(await response.blob());
      tab.location.href = href;
      window.setTimeout(() => URL.revokeObjectURL(href), 5 * 60_000);
    } catch (err) {
      tab.close();
      setError(err instanceof Error ? err.message : "Unable to prepare the end-of-month packet.");
    } finally {
      setPrinting(false);
    }
  }

  return (
    <section className="editor-panel closeout-panel" aria-label="Monthly closeout">
      <div className="closeout-heading">
        <h2>{period}</h2>
        <button className="primary-action" type="button" onClick={() => void printPacket()} disabled={!packet || printing}>
          <Printer size={18} /> {printing ? "Preparing packet…" : "Print End-of-Month Packet"}
        </button>
      </div>
      {!packet && !error && <p role="status">Preparing tax reports automatically…</p>}
      {error && <p role="alert">{error}</p>}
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
