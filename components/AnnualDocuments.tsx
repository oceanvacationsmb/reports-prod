"use client";

import { ChevronDown, ChevronUp, Download, FileText, Printer, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { EmailAttachment } from "@/components/EmailAttachment";
import { nyCalendarToday } from "@/lib/owner-request-dates";

type Status = { summary: boolean; official1099: boolean; summaryInactive?: boolean; summaryNeedsRepublish?: boolean; official1099Inactive?: boolean; reviewRestricted?: boolean };

export function AnnualDocuments({ year, ownerId, ownerName, approve, approvalDisabled, preview, reviewKind, inlineReport, readOnlyOwnerId }: {
  year: number;
  ownerId?: string;
  readOnlyOwnerId?: string;
  ownerName?: string;
  approve?: () => Promise<boolean>;
  approvalDisabled?: boolean;
  preview?: boolean;
  inlineReport?: (html: string) => string;
  reviewKind?: "gross" | "net";
}) {
  const [adminOpen, setAdminOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [reportHtml, setReportHtml] = useState("");
  const [reportError, setReportError] = useState("");
  const [status, setStatus] = useState<Status>();
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const eligible = year >= 2026 && year <= Number(nyCalendarToday().slice(0, 4));
  const url = `/api/annual-documents?${new URLSearchParams({ year: String(year), ...(ownerId ? { ownerId } : {}), ...(readOnlyOwnerId ? { ownerId: readOnlyOwnerId, ownerPreview: "1" } : {}), ...(reviewKind ? { review: reviewKind } : {}) })}`;

  useEffect(() => {
    if (!eligible) return;
    const controller = new AbortController();
    fetch(url, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const result = await response.json();
        if (!controller.signal.aborted) setStatus(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("Could not load annual document status.");
      });
    return () => controller.abort();
  }, [eligible, url, revision]);

  useEffect(() => {
    if (!inlineReport || !eligible || !status?.summary) return;
    const controller = new AbortController();
    fetch(`${url}&download=summary&format=html`, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const { html } = await response.json();
        if (!controller.signal.aborted) setReportHtml(inlineReport(html));
      })
      .catch(() => { if (!controller.signal.aborted) setReportError("Could not load the annual report."); });
    return () => controller.abort();
  }, [eligible, inlineReport, status?.summary, url]);

  async function upload(file: File) {
    if (!window.confirm(`Publish this official ${year} 1099 to ${ownerName || "the selected owner"} in the owner portal?`)) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/pdf" }, body: file });
      if (!response.ok) throw new Error((await response.json()).error || "Upload failed.");
      setRevision((value) => value + 1);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Upload failed.");
    } finally {
      setBusy(false);
    }
  }

  async function setActive(kind: "summary" | "1099", active: boolean) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(url, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, active })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setStatus(result);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not update document visibility.");
    } finally {
      setBusy(false);
    }
  }

  function visibilityButton(kind: "summary" | "1099", published?: boolean, inactive?: boolean) {
    if (!published && !inactive) return null;
    return <button type="button" className="secondary-action small" disabled={busy}
      onClick={() => void setActive(kind, !!inactive)}>{inactive ? "Reactivate" : "Deactivate"}</button>;
  }

  function download(kind: "summary" | "1099", ready: boolean, label: string) {
    return ready
      ? <a className="secondary-action" href={`${url}&download=${kind}`}>{label}</a>
      : <button className="secondary-action" disabled type="button">{label}</button>;
  }

  const statusLabel = (ready: boolean, readyLabel: string, waitingLabel: string) =>
    eligible && ready ? readyLabel : !eligible ? "Not available for this year" :
      error ? "Status unavailable" : !status ? "Checking status…" : waitingLabel;

  const summaryUrl = `${url}&download=summary&inline=1`;
  const formUrl = `${url}&download=1099&inline=1`;

  if (approve) return (
    <>
      <button type="button" className="secondary-action" aria-expanded={adminOpen} aria-controls="admin-annual-portal-documents"
        onClick={() => setAdminOpen((open) => !open)}>
        <FileText size={16} /> Publish and Manage Portal Documents {adminOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
      </button>
      {adminOpen && <section id="admin-annual-portal-documents" className="annual-admin-documents-panel" aria-label={`Portal documents for ${year}`}>
        <div className="annual-admin-document-row">
          <div>
            <strong>Annual summary</strong>
            {status?.summaryNeedsRepublish && <small>Replace the saved summary to apply the current owner visibility settings.</small>}
            <small>{status?.summaryInactive ? "Inactive" : statusLabel(!!status?.summary, "Published", "Awaiting Publication")}</small>
          </div>
          <div className="annual-admin-document-buttons">
            {eligible && status?.summary && <a className="secondary-action small" href={`${url}&download=summary`}
              title="Download approved summary" aria-label="Download approved summary"><Download size={16} /></a>}
            <button className="secondary-action small" type="button" disabled={!eligible || busy || approvalDisabled}
              onClick={async () => {
                if (!window.confirm(`Approve and publish the ${year} annual summary to ${ownerName || "the selected owner"} in the owner portal?`)) return;
                if (await approve()) setRevision((value) => value + 1);
              }}>{status?.summary || status?.summaryInactive ? "Replace Published Summary" : "Publish Annual Summary"}</button>
            {visibilityButton("summary", status?.summary, status?.summaryInactive)}
          </div>
        </div>
        <div className="annual-admin-document-row">
          <div>
            <strong>Official 1099</strong>
            <small>{status?.official1099Inactive ? "Inactive" : statusLabel(!!status?.official1099, "Available", "Awaiting Form Upload")}</small>
          </div>
          <div className="annual-admin-document-buttons">
            {eligible && status?.official1099 && <a className="secondary-action small" href={`${url}&download=1099`}
              title={`Download 1099-${year}`} aria-label={`Download 1099-${year}`}><Download size={16} /></a>}
            <button className="secondary-action small" type="button" disabled={!eligible || busy} onClick={() => fileInput.current?.click()}>
              <Upload size={16} /> {busy ? "Uploading…" : status?.official1099 ? "Replace PDF" : "Upload PDF"}
            </button>
            {visibilityButton("1099", status?.official1099, status?.official1099Inactive)}
            <input ref={fileInput} hidden type="file" accept="application/pdf,.pdf"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void upload(file);
              }} />
          </div>
        </div>
        {error && <p role="alert">{error}</p>}
      </section>}
    </>
  );

  if (inlineReport) return <>
    <div className="owner-annual-report-toolbar" role="group" aria-label="Annual report actions">
      {eligible && status?.summary && <>
        {!readOnlyOwnerId && <EmailAttachment key={url} url={`${url}&download=summary`} filename={`Annual-Owner-Summary-${year}.pdf`} subject={`Annual Report ${year}`} />}
        <a className="icon-button" href={`${url}&download=summary`} aria-label="Download annual report" title="Download annual report"><Download size={20} /></a>
        <a className="icon-button" href={summaryUrl} target="_blank" rel="noopener" aria-label="Print annual report" title="Print annual report"><Printer size={20} /></a>
      </>}
      <a className="secondary-action owner-annual-form-download" aria-disabled={!eligible || !status?.official1099}
        href={eligible && status?.official1099 ? `${url}&download=1099` : undefined}>
        <Download size={16} /> Get 1099-MISC
      </a>
    </div>
    {reportHtml ? <div className="report-preview" dangerouslySetInnerHTML={{ __html: reportHtml }} /> :
      <p role={error || reportError ? "alert" : "status"}>{error || reportError ||
        (status?.summary ? "Loading annual report…" : statusLabel(false, "", "The annual report is awaiting publication."))}</p>}
  </>;

  const review = eligible && status?.summary ? <section className="owner-annual-pdf">
    <a className="icon-button owner-annual-print" href={summaryUrl} target="_blank" rel="noopener"
      aria-label="Open annual review PDF" title="Open annual review PDF"><Printer size={20} /></a>
    <a className="secondary-action owner-mobile-full-report" href={summaryUrl} target="_blank" rel="noopener">Open Full Report</a>
    <iframe src={summaryUrl} title={`Annual Owner Summary ${year}`} />
  </section> : null;

  if (reviewKind) {
    return review || <p role={error ? "alert" : "status"}>
      {error || (status?.reviewRestricted ? "The gross annual report is unavailable under your current report settings." : statusLabel(false, "", "The annual review is awaiting publication."))}
    </p>;
  }

  return (
    <>
      <section className="annual-document-actions owner-annual-documents" aria-label={`Annual documents for ${year}`}>
        <div>
          {download("summary", eligible && !!status?.summary, `Download Annual Summary ${year}`)}
          <small>{statusLabel(!!status?.summary, "Published", "Awaiting Publication")}</small>
        </div>
        <div>
          {download("1099", eligible && !!status?.official1099, `Download 1099-MISC ${year}`)}
          <small>{statusLabel(!!status?.official1099, "Available", "Awaiting Form Upload")}</small>
        </div>
        {error && <p role="alert">{error}</p>}
      </section>
      {preview && review}
      {preview && eligible && status?.official1099 && <div className="owner-annual-form-print">
        <a className="icon-button" href={formUrl} target="_blank" rel="noopener"
          aria-label="Print 1099-MISC" title="Print 1099-MISC"><Printer size={20} /></a>
      </div>}
    </>
  );
}
