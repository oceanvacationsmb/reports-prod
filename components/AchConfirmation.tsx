"use client";

import { AchReturn } from "./AchReturn";
import { useRef, useState } from "react";
import { keyOf, periodKey, type Review, type Instruction } from "@/lib/reporting/ach-records";

const money = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

export function AchConfirmation({ review, onSave, refresh }: {
  refresh: () => Promise<boolean>;
  review: Review;
  onSave: (processed: string, selected: Instruction[], effective?: string) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [date, setDate] = useState("");
  const [effective, setEffective] = useState("");
  const [keys, setKeys] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const eligible = review.lines.filter(line => !line.status);
  const selected = eligible.filter(line => keys.includes(keyOf(line)));
  const period = periodKey(review.year, review.month);
  const nextStart = new Date(Date.UTC(review.year, review.month, 1)).toISOString().slice(0, 10);
  const nextEnd = new Date(Date.UTC(review.year, review.month + 1, 0)).toISOString().slice(0, 10);
  const total = (kind: Instruction["kind"]) => money(selected.reduce((sum, line) =>
    sum + (line.kind === kind ? line.amount : 0), 0));

  async function confirm() {
    if (!date || !selected.length || busy) return;
    setBusy(true);
    setError("");
    try {
      await onSave(date, selected, effective || undefined);
      setMessage("Recorded " + selected.length + " ACH transactions for " + (effective || date) + ".");
      dialog.current?.close();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Reload the instructions to verify the recorded payments.");
    } finally {
      setBusy(false);
    }
  }

  return <section className="editor-panel compact ach-record-panel">
    <div className="inline-actions">
      <button type="button" className="primary-action" onClick={() => {
        setEffective(""); setDate(""); setKeys([]); setError(""); setMessage(""); dialog.current?.showModal();
      }}>{eligible.length ? "Record ACH payment" : "Review ACH records"}</button>
      <span role="status">{message || (eligible.length + " available to record for " + period)}</span>
    </div>
    {!!review.history?.length && <details open>
      <summary>ACH history and returns ({review.history.length})</summary>
      <div className="table-wrap"><table>
        <thead><tr><th>Owner / account</th><th>Processed</th><th>Type</th><th>Amount</th><th>Status</th></tr></thead>
        <tbody>{review.history.map(row => <tr key={row.id}>
          <td>{row.name} {row.account}</td><td>{row.effective ? "Submitted " + row.processed + " / Effective " + row.effective : row.processed}</td><td>{row.kind}</td><td>{money(row.amount)}</td>
          <td>{row.cancelled ? <span style={{ whiteSpace: "normal" }}>Cancelled {new Date(row.cancelled).toLocaleDateString("en-US", { timeZone: "America/New_York" })} / {row.reason}</span>
            : row.returned ? <span style={{ whiteSpace: "normal" }}>Returned {row.returned} / {row.reason}</span>
            : <AchReturn row={row} year={review.year} month={review.month} refresh={async () => {
                setMessage("ACH history updated for " + row.name + "."); return refresh();
              }} />}</td>
        </tr>)}</tbody>
      </table></div>
    </details>}
    {eligible.length > 0 && <p>Choose the bank dates and select only the payments in your batch.</p>}
    <dialog className="annual-files-dialog editor-panel" ref={dialog} aria-labelledby="ach-confirm-title"
      onCancel={event => { if (busy) event.preventDefault(); }}>
      <form onSubmit={event => { event.preventDefault(); void confirm(); }}>
        <h2 id="ach-confirm-title">Record processed ACH</h2>
        <p>Statement period {period}. Select transactions submitted together.
          Compare each amount with the bank before confirming. This records history only. No funds will move.</p>
        {review.year === 2026 && review.month === 12 && <p role="alert" className="message error">
          Check each recipient against the December bank batch before saving. The earlier closeout and ACH instructions differed.
        </p>}
        <fieldset disabled={busy} style={{ border: 0, padding: 0, minWidth: 0 }}>
          <label>{effective ? "Submission date" : "Bank processing date"}<input type="date" required min={period + "-01"} max={review.today}
            value={date} onChange={e => setDate(e.target.value)} /></label>
          <label>Bank effective date (optional, following month)<input type="date"
            min={nextStart} max={nextEnd} value={effective} onChange={event => {
              const value = event.target.value;
              setEffective(value);
              if (value && !date && review.today <= value) setDate(review.today);
            }} /></label>
          {effective && <p role="status">Submitted {date || "—"}. Effective {effective}. Confirming counts the selected payments as paid for {period}. Bank settlement is unverified.</p>}
          {date && effective && effective < date && <p role="alert">The effective date cannot precede submission.</p>}
          <p><label><input type="checkbox" style={{ width: 18, height: 18 }}
            disabled={!eligible.length} checked={!!eligible.length && selected.length === eligible.length}
            ref={input => { if (input) input.indeterminate = selected.length > 0 && selected.length < eligible.length; }}
            onChange={e => setKeys(e.target.checked ? eligible.map(keyOf) : [])} /> Select all available ({eligible.length})</label></p>
          <div className="table-wrap"><table>
            <thead><tr><th>Owner / account</th><th>Type</th><th>Amount</th></tr></thead>
            <tbody>{review.lines.map(line => <tr key={keyOf(line)}>
              <td><label><input type="checkbox" style={{ width: 18, height: 18 }} disabled={!!line.status}
                checked={!line.status && keys.includes(keyOf(line))}
                onChange={e => setKeys(e.target.checked ? [...keys, keyOf(line)] : keys.filter(k => k !== keyOf(line)))} />
                {" "}{line.name} {line.account}</label>{line.status && <small>{line.status}</small>}</td>
              <td>{line.kind === "draft" ? "Draft" : "Payout"}</td><td>{money(line.amount)}</td>
            </tr>)}</tbody>
          </table></div>
          <p><strong>{selected.length} selected</strong> / Drafts {total("draft")} / Payouts {total("payout")}</p>
          {error && <p role="alert" className="message error">{error}</p>}
          <div className="inline-actions">
            <button className="secondary-action" type="button" disabled={busy} onClick={() => dialog.current?.close()}>Cancel</button>
            <button className="primary-action" type="submit" disabled={!date || !selected.length || (!!effective && effective < date)}>
              {busy ? "Recording..." : effective ? "Confirm paid for statement" : "Confirm ACH processed"}</button>
          </div>
        </fieldset>
      </form>
    </dialog>
  </section>;
}
