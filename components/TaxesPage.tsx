"use client";

import { useEffect, useState } from "react";
import { FileText, Printer } from "lucide-react";
import { TaxFormsPanel } from "@/components/TaxFormsPanel";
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

export function TaxesPage() {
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

  const canPrint = Boolean(report && !busy && !error);

  return (
    <section className="view-band tax-sheet">
      <form className="control-grid screen-controls" onSubmit={(event) => event.preventDefault()}>
        <label>
          Month
          <select value={month} disabled={busy} onChange={(event) => { setMonth(event.target.value); setGenerateKey(0); }}>
            {months.map((label, index) => (
              <option key={label} value={String(index + 1)}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Year
          <select value={year} disabled={busy} onChange={(event) => { setYear(event.target.value); setGenerateKey(0); }}>
            {years.map((value) => (
              <option key={value} value={String(value)}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <label>
          Months late
          <input type="number" min="0" max="24" value={monthsLate} onChange={(event) => { setMonthsLate(event.target.value); setGenerateKey(0); }} />
        </label>
        <button className="primary-action" type="button" onClick={() => setGenerateKey((current) => current + 1)} disabled={!canPrint || Number(monthsLate) < 0 || Number(monthsLate) > 24 || !Number.isInteger(Number(monthsLate))}>
          <FileText size={18} />
          Generate
        </button>
        <button className="secondary-action" type="button" onClick={() => window.print()} disabled={!canPrint}>
          <Printer size={18} />
          Print
        </button>
      </form>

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
            <h2>SC MyDORWAY</h2>
            <p>Amount to report for review <strong>{money(report.amountToReport)}</strong></p>
            <p className="helper-line">Each property is counted once in this total. Review its state filing eligibility and any adjustments before filing.</p>
          </section>
          {generateKey > 0 && <TaxFormsPanel key={`${year}-${month}-${generateKey}`} month={month} year={year} monthsLate={monthsLate || "0"} />}
        </>
      )}

      {!busy && !error && report && report.properties > 0 && (
        <article className="tax-print">
          <header className="tax-print-heading">
            <span>Report Taxes</span>
            <h2>{report.periodLabel}</h2>
            {report.reservationsUsed === 0 && (
              <p className="tax-empty-note">No reservations in {months[Number(month) - 1]} {year} yet, so nothing to report.</p>
            )}
          </header>
          <div className="metric-grid">
            <div className="metric">
              <span>Properties</span>
              <strong>{report.properties}</strong>
            </div>
            <div className="metric">
              <span>Reservations used</span>
              <strong>{report.reservationsUsed}</strong>
            </div>
            <div className="metric">
              <span>Amount to report</span>
              <strong>{money(report.amountToReport)}</strong>
            </div>
            <div className="metric">
              <span>Total tax</span>
              <strong>{money(report.totalTax)}</strong>
            </div>
          </div>
          {report.groups.map((group) => (
            <section className="tax-group" key={group.destination}>
              <h2>{group.destination}</h2>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Property name</th>
                      <th>Amount to report</th>
                      <th>Total tax</th>
                    </tr>
                  </thead>
                  <tbody>
                    {group.rows.map((row) => (
                      <tr key={row.property}>
                        <td>{row.property}</td>
                        <td>{money(row.amountToReport)}</td>
                        <td>{money(row.totalTax)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th>Total</th>
                      <th>{money(group.amountToReport)}</th>
                      <th>{money(group.totalTax)}</th>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </section>
          ))}
        </article>
      )}

    </section>
  );
}
