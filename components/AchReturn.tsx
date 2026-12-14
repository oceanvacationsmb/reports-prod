"use client";

import { useRef, useState } from "react";
import { nyCalendarToday } from "@/lib/owner-request-dates";
import { periodKey, type History } from "@/lib/reporting/ach-records";

export function AchReturn({ row, year, month, refresh }: {
  row: History; year: number; month: number; refresh: () => Promise<boolean>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [cancel, setCancel] = useState(false);
  const period = periodKey(year, month);
  function open(isCancel: boolean) {
    setCancel(isCancel); setReturned(""); setReason(""); setError("");
    dialog.current?.showModal();
  }
  const [reason, setReason] = useState("");
  const [returned, setReturned] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  async function submit() {
    if (busy || saved || !reason.trim() || (!cancel && !returned)) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/reports", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reportKey: "summary", summaryView: "ach", year, month,
          ...(cancel ? { cancelAch: { id: row.id, period, reason: reason.trim(), confirmed: true } } :
            { returnAch: { id: row.id, returned, reason: reason.trim(), confirmed: true } }) })
      });
      const result = await response.json();
      if (!response.ok || !result.saved) throw new Error(result.error || "Refresh to verify payment status.");
      setSaved(true);
      dialog.current?.close();
      if (!await refresh()) window.alert("Change saved. Reload the report to see the new totals.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Reload the report to verify the payment.");
    } finally { setBusy(false); }
  }
  return <>
    <button className="secondary-action" type="button" disabled={saved} onClick={() => open(false)}>Record return</button>
    {!row.imported && <button className="secondary-action" type="button" disabled={saved}
      onClick={() => open(true)}>Cancel recorded payment</button>}
    <dialog ref={dialog} aria-label={cancel ? "Cancel recorded payment" : "Confirm ACH return"} className="annual-files-dialog editor-panel"
      onCancel={e => { if (busy) e.preventDefault(); }}>
      <form onSubmit={e => { e.preventDefault(); void submit(); }} style={{ whiteSpace: "normal", textAlign: "left" }}>
        <h2>{cancel ? "Are you sure you want to cancel this recorded payment?" : "Are you sure this ACH was returned?"}</h2>
        <p>Statement month <strong>{period}</strong></p>
        <p>{row.name} {row.account} / {row.kind} / ${(row.amount / 100).toFixed(2)} processed {row.processed}</p>
        <p>{cancel ? "Use this only for an entry recorded by mistake. This removes just this entry from processed ACH for this statement month and retains an admin history. It cannot stop or reverse a bank transfer." : "This removes the payment from processed ACH and keeps the original in history. No money will move."}</p>
        <fieldset disabled={busy}>
          {!cancel && <label>Bank return date<input required type="date" min={row.processed} max={nyCalendarToday()}
            value={returned} onChange={e => setReturned(e.target.value)} /></label>}
          <label>Reason (admin only)<textarea required maxLength={300} placeholder={cancel ? "Wrong month, duplicate entry..." : "NSF / insufficient funds, closed account..."}
            value={reason} onChange={e => setReason(e.target.value)} /></label>
          {error && <p role="alert">{error}</p>}
          <div className="inline-actions">
            <button className="secondary-action" type="button" onClick={() => dialog.current?.close()}>{cancel ? "Keep payment" : "Cancel"}</button>
            <button className="primary-action" type="submit" disabled={(!cancel && !returned) || !reason.trim() || saved}>
              {busy ? "Saving..." : cancel ? "Confirm cancellation" : "Confirm return"}</button>
          </div>
        </fieldset>
      </form>
    </dialog>
  </>;
}
