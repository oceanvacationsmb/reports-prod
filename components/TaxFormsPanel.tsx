"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, FileText } from "lucide-react";

type TaxLine = { line: string; label: string; amount: number; formula: string };

type ScheduleRow = {
  property: string;
  addressLine: string;
  taxableRevenue: number;
  tax: number;
};

type PreparedJurisdiction = {
  settings: { id: string; name: string; formKind: string; hasTemplate: boolean };
  rows: ScheduleRow[];
  result: { timely: boolean; monthsLate: number; lines: TaxLine[]; totalDue: number };
  note: string;
};

type Filing = {
  periodLabel: string;
  jurisdictions: PreparedJurisdiction[];
  unassigned: Array<{ property: string; amountToReport: number }>;
  inactive: Array<{ property: string; amountToReport: number }>;
};

function money(value: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value || 0);
}

export function TaxFormsPanel({ month, year, monthsLate }: { month: string; year: string; monthsLate: string }) {
  const [forms, setForms] = useState<Record<string, { pdf?: string; error?: string }>>({});
  const [filing, setFiling] = useState<Filing | null>(null);
  const [periodEnding, setPeriodEnding] = useState("");
  const [hospitality, setHospitality] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [showEmptyLines, setShowEmptyLines] = useState<Record<string, boolean>>({});

  const preview = useCallback(async () => {
    setBusy("preview");
    setError("");
    try {
      const response = await fetch(`/api/tax-forms?month=${month}&year=${year}&monthsLate=${monthsLate || "0"}&fill=1`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to preview tax forms.");
      setFiling(data.filing);
      setForms(Object.fromEntries(data.forms.map((form: { id: string }) => [form.id, form])));
      setPeriodEnding(data.periodEnding || "");
      setHospitality(data.surfsideHospitality || "");
    } catch (err) {
      setFiling(null);
      setError(err instanceof Error ? err.message : "Unable to preview tax forms.");
    } finally {
      setBusy("");
    }
  }, [month, year, monthsLate]);

  useEffect(() => { void preview(); }, [preview]);

  function download(jurisdictionId: string, name: string) {
    const pdf = forms[jurisdictionId]?.pdf;
    if (!pdf) return;
    const bytes = Uint8Array.from(atob(pdf), (character) => character.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${name || "tax-form"}-${year}-${month.padStart(2, "0")}.pdf`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <section className="editor-panel tax-form-panel">
      <div className="panel-heading">
        <FileText size={18} />
        <h2>Tax forms</h2>
      </div>
      <p className="helper-line">Review the amounts and download each completed PDF.</p>
      {busy === "preview" && <p role="status">Preparing tax forms…</p>}

      {error && (
        <div className="message error" role="alert">
          <span>{error}</span>
          <button className="secondary-action" type="button" onClick={() => void preview()}>Retry</button>
        </div>
      )}

      {filing && filing.jurisdictions.length === 0 && (
        <p className="empty-state">No jurisdictions yet. Add one in Settings, assign properties, and upload the official PDF.</p>
      )}

      {filing && (
        <div className="tax-form-results">
          <p className="helper-line">{filing.periodLabel}. Period ending {periodEnding}. {Number(monthsLate) > 0 ? `${monthsLate} month${monthsLate === "1" ? "" : "s"} late.` : "Filing on time."}</p>
          {filing.unassigned.length > 0 && (
            <p className="ten-ninety-nine-note">Not on a form: {filing.unassigned.map((row) => `${row.property} (${money(row.amountToReport)})`).join(", ")}. Assign a jurisdiction in Settings.</p>
          )}
          {filing.inactive.length > 0 && (
            <p className="ten-ninety-nine-note">Not managed this month: {filing.inactive.map((row) => row.property).join(", ")}.</p>
          )}
          {filing.jurisdictions.map((item) => (
            <article className="tax-group" key={item.settings.id}>
              <h2>{item.settings.name}</h2>
              {item.settings.id.startsWith("uploaded-") && (
                <p className="helper-line">Draft PDF. Add the filing account details in Tax Settings before filing.</p>
              )}
              {item.rows.length === 0 && (
                <>
                  <p className="empty-state">No properties were actively managed in this jurisdiction for this month.</p>
                  <button
                    className="text-action"
                    type="button"
                    aria-expanded={Boolean(showEmptyLines[item.settings.id])}
                    onClick={() => setShowEmptyLines((current) => ({ ...current, [item.settings.id]: !current[item.settings.id] }))}
                  >
                    {showEmptyLines[item.settings.id] ? "Hide form lines" : "Show form lines"}
                  </button>
                </>
              )}
              {item.rows.length > 0 && (
                <div className="table-wrap">
                  <table className="tax-schedule">
                    <thead>
                      <tr>
                        <th>Property</th>
                        <th>Address</th>
                        <th>Taxable revenue</th>
                        <th>Tax</th>
                      </tr>
                    </thead>
                    <tbody>
                      {item.rows.map((row) => (
                        <tr key={row.property}>
                          <td>{row.property}</td>
                          <td>{row.addressLine || "Address needed"}</td>
                          <td>{money(row.taxableRevenue)}</td>
                          <td>{money(row.tax)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {(item.rows.length > 0 || showEmptyLines[item.settings.id]) && <LineTable lines={item.result.lines} />}
              {(item.rows.length > 0 || showEmptyLines[item.settings.id]) && (
                <>
                  <p className="tax-total-due"><span>Total due</span><strong>{money(item.result.totalDue)}</strong></p>
                  <p className="tax-plain">{plainCalculation(item.settings.formKind)}</p>
                  <details className="tax-how">
                    <summary>How {item.settings.name} calculates this</summary>
                    <p>{detailCalculation(item.settings.formKind, hospitality)}</p>
                    {item.note && <p>{item.note}</p>}
                  </details>
                </>
              )}
              {forms[item.settings.id]?.error && <p role="alert">{forms[item.settings.id].error}</p>}
              <button
                className="secondary-action"
                type="button"
                disabled={!forms[item.settings.id]?.pdf}
                onClick={() => void download(item.settings.id, item.settings.name)}
              >
                <Download size={16} />
                {item.settings.id.startsWith("uploaded-") ? "Download draft PDF" : "Download filled PDF"}
              </button>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function LineTable({ lines }: { lines: TaxLine[] }) {
  return (
    <div className="tax-lines-block">
      <h3>Form lines</h3>
      <div className="table-wrap">
        <table className="tax-lines">
          <thead>
            <tr>
              <th>Line</th>
              <th>Description</th>
              <th>Math</th>
              <th>Amount</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => (
              <tr key={line.line} className={emphasizedLine(line.line) ? "tax-subtotal" : undefined}>
                <td>{line.line === "total" ? "Total" : line.line}</td>
                <td>{line.label}</td>
                <td>{line.formula}</td>
                <td>{money(line.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function emphasizedLine(line: string) {
  return line === "4" || line === "8" || line === "12" || line === "total";
}

function plainCalculation(kind: string) {
  if (kind === "surfside") return "Food and admission lines stay at 0. Line 2 matches the tax report.";
  return "Food lines stay at 0. Line 5 matches the tax report.";
}

function detailCalculation(kind: string, surfsideDetail: string) {
  if (kind === "surfside") {
    return surfsideDetail || "Stays of 90 or more nights aren't transient, but the form has no line for them, so line 2 matches the tax report.";
  }
  return "Stays of 30 nights or more are removed on line 6. This form has no timely-filing discount.";
}
