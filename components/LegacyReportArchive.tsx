"use client";

import { useEffect, useState } from "react";

type Entry = {
  reportTitle: string;
  periodLabel: string;
  createdAt: string;
  updatedAt?: string;
  shareId: string;
};

type Result = {
  query: string;
  reports?: Entry[];
  hasNext?: boolean;
  error?: string;
};

export function LegacyReportArchive({ kind, owners, initialOwnerId }: {
  kind: "statement" | "summary";
  owners: { _id: string; name: string }[];
  initialOwnerId: string;
}) {
  const [ownerId, setOwnerId] = useState(initialOwnerId);
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<Result>();
  const query = new URLSearchParams({ kind, page: String(page), ownerId: kind === "statement" ? ownerId : "" }).toString();

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`/api/admin/legacy-reports?${query}`, { signal: controller.signal });
        if (!response.ok) throw new Error("Unable to load saved reports.");
        const data = await response.json();
        if (!controller.signal.aborted) setResult({ query, reports: data.reports, hasNext: data.hasNext });
      } catch {
        if (!controller.signal.aborted) setResult({ query, error: "Unable to load saved reports." });
      }
    })();
    return () => controller.abort();
  }, [query]);

  const current = result?.query === query ? result : undefined;
  return (
    <section className="editor-panel statement-archive">
      {kind === "statement" && (
        <label className="statement-archive-owner">
          Owner
          <select value={ownerId} onChange={(event) => {
            setOwnerId(event.target.value);
            setPage(1);
          }}>
            <option value="">All owners</option>
            {owners.map((owner) => <option key={owner._id} value={owner._id}>{owner.name}</option>)}
          </select>
        </label>
      )}
      {!current && <p role="status">Loading saved reports…</p>}
      {current?.error && <p role="alert">{current.error}</p>}
      {current?.reports?.length === 0 && <p>No saved reports for this selection.</p>}
      {!!current?.reports?.length && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Saved report</th><th>Period</th><th>Last saved</th><th>Actions</th></tr></thead>
            <tbody>
              {current.reports.map((report) => {
                const id = encodeURIComponent(report.shareId);
                return (
                  <tr key={report.shareId}>
                    <td>{report.reportTitle}</td>
                    <td>{report.periodLabel}</td>
                    <td>{new Date(report.updatedAt || report.createdAt).toLocaleString("en-US", { timeZone: "America/New_York" })}</td>
                    <td>
                      <div className="card-actions">
                        <a href={`/share/${id}`} target="_blank" rel="noreferrer">Open share link</a>
                        <a href={`/api/reports/pdf/${id}`} download>Download PDF</a>
                        <a href={`/print/${id}?print=1`} target="_blank" rel="noreferrer">Print</a>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {(page > 1 || current?.hasNext) && (
        <nav className="card-actions" aria-label="Saved report pages">
          <button type="button" className="secondary-action" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous page</button>
          <span>Page {page}</span>
          <button type="button" className="secondary-action" disabled={!current?.hasNext} onClick={() => setPage(page + 1)}>Next page</button>
        </nav>
      )}
    </section>
  );
}
