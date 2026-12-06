"use client";

import { useEffect, useRef, useState } from "react";
import { eranCleaningReminderPeriod, type CleaningPaymentSplit } from "@/lib/eran-cleaning";
import { nyCalendarToday } from "@/lib/owner-request-dates";

export function EranCleaningReminder({ adminId }: { adminId: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [period, setPeriod] = useState("");

  useEffect(() => {
    const refresh = () => {
      const current = eranCleaningReminderPeriod(nyCalendarToday());
      if (!current) return;
      try {
        if (localStorage.getItem(`eran-cleaning-reminder:${adminId}:${current}`)) return;
      } catch {
        // The reminder still works with local storage disabled.
      }
      setPeriod(current);
      if (dialog.current && !dialog.current.open) dialog.current.showModal();
    };
    refresh();
    window.addEventListener("focus", refresh);
    const interval = window.setInterval(refresh, 60_000);
    return () => {
      window.removeEventListener("focus", refresh);
      window.clearInterval(interval);
    };
  }, [adminId]);

  function dismiss() {
    dialog.current?.close();
    if (!period) return;
    try {
      localStorage.setItem(`eran-cleaning-reminder:${adminId}:${period}`, "dismissed");
    } catch {
      // Closing the reminder requires no storage access.
    }
  }

  return <dialog ref={dialog} className="panel owner-announcement" onCancel={dismiss} aria-labelledby="eran-cleaning-reminder-title">
    <h2 id="eran-cleaning-reminder-title">Eran’s cleaning payment is due on the 15th</h2>
    <p>Review the cleaning fees for check-ins from the 1st through the 15th. Confirm the amount on Eran’s monthly statement once payment arrives.</p>
    <button className="secondary-action" type="button" onClick={dismiss}>Dismiss</button>
  </dialog>;
}

export function EranCleaningPaymentControl({ ownerId, split, onSaved, locked }: {
  ownerId: string;
  split: CleaningPaymentSplit;
  onSaved: () => Promise<boolean>;
  locked: boolean;
}) {
  const [collected, setCollected] = useState(split.confirmedCents !== null);
  const [amount, setAmount] = useState(split.confirmedCents == null ? (split.firstPaymentCents / 100).toFixed(2) : (split.confirmedCents / 100).toFixed(2));
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(amountCents: number | null) {
    setBusy(true);
    setStatus("");
    try {
      const response = await fetch("/api/eran-cleaning-payment", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ownerId, year: split.year, month: split.month, amountCents })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not save the cleaning payment.");
      if (amountCents === null) setAmount((split.firstPaymentCents / 100).toFixed(2));
      setStatus(await onSaved() ? "Cleaning payment updated." : "Payment saved. Reload the statement to see the updated balance.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not save the cleaning payment.");
    } finally {
      setBusy(false);
    }
  }

  return <form className="eran-cleaning-payment" onSubmit={(event) => {
    event.preventDefault();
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
    <button type="submit" className="secondary-action" disabled={locked || busy}>Save confirmation</button>
    <p>{split.confirmedCents === null
      ? "Full cleaning is due in the next draft until you save a confirmed payment."
      : "The saved cleaning payment is deducted from the draft due."}</p>
    {status && <p role="status">{status}</p>}
  </form>;
}
