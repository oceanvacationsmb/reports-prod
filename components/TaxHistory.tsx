"use client";

import { useEffect, useState } from "react";

type Entry = { id: string; year: number; month: number; createdAt: string };

export function TaxHistory({ monthly = false }: { monthly?: boolean }) {
  const [reports, setReports] = useState<Entry[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(monthly ? "/api/tax-history?archive=monthly" : "/api/tax-history", { signal: controller.signal });
        if (!response.ok) throw new Error("Unable to load Tax History.");
        const data = await response.json();
        if (!controller.signal.aborted) setReports(data.reports);
      } catch {
        if (!controller.signal.aborted) setError("Unable to load Tax History.");
      }
    })();
    return () => controller.abort();
  }, [monthly]);

  return (
    <section className="editor-panel">
      {error && <p role="alert">{error}</p>}
      {!error && !reports && <p role="status">Loading Tax History…</p>}
      {reports?.length === 0 && <p>No tax reports have been saved yet.</p>}
      {!!reports?.length && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Accounting month</th><th>Generated</th><th>Report</th></tr></thead>
            <tbody>
              {reports.map(({ id, year, month, createdAt }) => (
                <tr key={id}>
                  <td>{new Date(year, month - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" })}</td>
                  <td>{new Date(createdAt).toLocaleString("en-US", { timeZone: "America/New_York" })}</td>
                  <td><a href={`/api/tax-history?id=${id}`} target="_blank" rel="noopener noreferrer">Open PDF</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
