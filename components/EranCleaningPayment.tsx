"use client";

import { AchReturn } from "./AchReturn";
import { cleaningAccount } from "@/lib/eran-cleaning";
import { nyCalendarToday } from "@/lib/owner-request-dates";
import { useState } from "react";
import type { CleaningPaymentSplit } from "@/lib/eran-cleaning";

export function EranCleaningPaymentControl({ ownerId, split, onSaved, locked }: {
  ownerId: string;
  split: CleaningPaymentSplit;
  onSaved: () => Promise<boolean>;
  locked: boolean;
}) {
  const [collected, setCollected] = useState(split.confirmedCents !== null);
  const [amount, setAmount] = useState(split.confirmedCents == null ? (split.firstPaymentCents / 100).toFixed(2) : (split.confirmedCents / 100).toFixed(2));
  const [processed, setProcessed] = useState(split.processed || "");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(amountCents: number | null) {
    setBusy(true);
    setStatus("");
    try {
      const response = await fetch("/api/eran-cleaning-payment", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ownerId, year: split.year, month: split.month, amountCents,
          processed: amountCents === null ? undefined : processed, previousConfirmation: split.confirmedAt ?? null })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not save the cleaning payment.");
      if (amountCents === null) { setAmount((split.firstPaymentCents / 100).toFixed(2)); setProcessed(""); }
      setStatus(await onSaved() ? (amountCents === null ? "Cleaning confirmation reversed." : "Cleaning ACH recorded for " + processed + ".") : "Payment saved. Reload the statement to see the updated balance.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not save the cleaning payment.");
    } finally {
      setBusy(false);
    }
  }

  if (split.processed && split.confirmedAt && split.confirmedCents !== null) {
    return <div className="eran-cleaning-payment">
      <p>Mid-month cleaning draft of ${(split.confirmedCents / 100).toFixed(2)} processed {split.processed}</p>
      {locked ? <p>Unlock the statement to record a return.</p> :
        <AchReturn year={split.year} month={split.month} refresh={onSaved}
          row={{ ownerId, name: "Eran", kind: "draft", account: cleaningAccount, amount: split.confirmedCents,
            processed: split.processed, id: ownerId + ":" + cleaningAccount + ":" + split.confirmedAt }} />}
    </div>;
  }

  return <form className="eran-cleaning-payment" onSubmit={(event) => {
    event.preventDefault();
    if (!collected && !window.confirm("Reverse this cleaning ACH confirmation and restore the remaining draft?")) return;
    void save(collected ? Math.round(Number(amount) * 100) : null);
  }}>
    <label className="eran-cleaning-collected">
      <input type="checkbox" checked={collected} disabled={locked || busy}
        onChange={(event) => setCollected(event.target.checked)} />
      Mid-month cleaning draft collected
    </label>
    <label>Confirmed cleaning payment ($)
      <input type="number" inputMode="decimal" min="0.01" max="100000" step="0.01" required
        value={amount} onChange={(event) => setAmount(event.target.value)} disabled={!collected || locked || busy} />
    </label>
    {collected && <label>Bank processing date
      <input type="date" min={split.midMonthDueDate.slice(0, 7) + "-01"} max={nyCalendarToday()} required
        value={processed} onChange={event => setProcessed(event.target.value)} disabled={locked || busy} />
    </label>}
    <button type="submit" className="secondary-action" disabled={locked || busy || (!collected && split.confirmedCents === null)}>
      {busy ? "Saving..." : collected ? "Confirm cleaning ACH processed" : split.confirmedCents !== null ? "Reverse confirmation" : "Confirm cleaning ACH processed"}
    </button>
    <p>Records the bank draft in ACH history without moving money.</p>
    <p>{split.confirmedCents === null
      ? "Full cleaning is due in the next draft until you save a confirmed payment."
      : "The saved cleaning payment is deducted from the draft due."}</p>
    {status && <p role="status">{status}</p>}
  </form>;
}
