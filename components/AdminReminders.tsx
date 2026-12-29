"use client";

import { Lightbulb, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { eranCleaningReminderPeriod } from "@/lib/eran-cleaning";
import { nyCalendarToday } from "@/lib/owner-request-dates";
import { AdminNotes } from "@/components/AdminNotes";

const monthEndTasks = ["Run Statements", "Update ACH Payouts and Drafts", "Pay Taxes"];
type ProfileUpdate = { _id: string; ownerName: string; createdAt: string };
type OwnerRequest = { _id: string; ownerName?: string; subject: string; createdAt: string };

export function AdminReminders({ adminId, showEran, onOpenRequests, actions }: {
  adminId: string;
  showEran: boolean;
  onOpenRequests: () => void;
  actions?: ReactNode;
}) {
  const [items, setItems] = useState<ProfileUpdate[]>([]);
  const [incoming, setIncoming] = useState<OwnerRequest[]>([]);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [error, setError] = useState("");
  const today = nyCalendarToday();
  const [year, month, day] = today.split("-").map(Number);
  const endOfMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const storageKey = `admin-reminders:${adminId}:${year}-${month}`;
  const reminders = [
    "Report Taxes",
    ...(showEran && eranCleaningReminderPeriod(today) ? ["Prepare Eran’s Cleaning Fee Split (Charge On The 15th)"] : []),
    ...(day >= endOfMonth - 2 ? monthEndTasks : [])
  ].filter((task) => !dismissed.includes(task));

  useEffect(() => {
    const controller = new AbortController();
    async function refresh() {
      try {
        const response = await fetch("/api/admin/reminders", { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (controller.signal.aborted) return;
        setItems(data.items);
        setIncoming(data.incoming);
        setDismissed(data.dismissedTasks);
        setError("");
      } catch {
        if (!controller.signal.aborted) setError("Reminders and updates could not be loaded.");
      }
    }
    void refresh();
    window.addEventListener("focus", refresh);
    const interval = window.setInterval(refresh, 30_000);
    return () => {
      controller.abort();
      window.removeEventListener("focus", refresh);
      window.clearInterval(interval);
    };
  }, [storageKey]);

  async function dismissUpdate(id: string, request = false) {
    setError("");
    try {
      const params = new URLSearchParams({ id, ...(request ? { kind: "request" } : {}) });
      const response = await fetch(`/api/admin/reminders?${params}`, { method: "DELETE" });
      if (!response.ok) throw new Error();
      if (request) setIncoming((current) => current.filter((item) => item._id !== id));
      else setItems((current) => current.filter((item) => item._id !== id));
    } catch {
      setError("Could not dismiss the update.");
    }
  }

  async function dismissTask(task: string) {
    setError("");
    try {
      const params = new URLSearchParams({ id: task, kind: "task" });
      const response = await fetch(`/api/admin/reminders?${params}`, { method: "DELETE" });
      if (!response.ok) throw new Error();
      setDismissed((current) => [...new Set([...current, task])]);
    } catch {
      setError("Could not dismiss the reminder.");
    }
  }

  return <section className="workspace admin-reminders" aria-labelledby="admin-reminders-title">
    <h1 id="admin-reminders-title"><Lightbulb aria-hidden="true" /> Reminders and Updates</h1>
    {actions && <div className="admin-reminders-actions">{actions}</div>}
    <AdminNotes key={adminId} />
    {error && <p role="alert">{error}</p>}
    {!items.length && !incoming.length && !reminders.length && !error && <p>You’re caught up.</p>}
    <ul>
      {incoming.map((request) => <li key={request._id}>
        <button type="button" className="text-action admin-reminders-request" onClick={onOpenRequests}>
          <strong>{request.ownerName || "Owner"}</strong> · {request.subject}
        </button>
        <button type="button" className="icon-button" aria-label={`Dismiss ${request.subject} from reminders`}
          onClick={() => dismissUpdate(request._id, true)}><X size={16} /></button>
      </li>)}
      {items.map((item) => <li key={item._id}><span>{item.ownerName} updated their profile.</span>
        <button type="button" className="icon-button" aria-label={`Dismiss update from ${item.ownerName}`} onClick={() => dismissUpdate(item._id)}><X size={16} /></button>
      </li>)}
      {reminders.map((task) => <li key={task}><span>{task}</span>
        <button type="button" className="icon-button" aria-label={`Dismiss ${task}`} onClick={() => dismissTask(task)}><X size={16} /></button>
      </li>)}
    </ul>
  </section>;
}
