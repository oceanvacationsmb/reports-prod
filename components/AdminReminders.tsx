"use client";

import { Lightbulb, X } from "lucide-react";
import { useEffect, useState } from "react";
import { nyCalendarToday } from "@/lib/owner-request-dates";

const monthEndTasks = ["Run Statements", "Update ACH Payouts and Drafts", "Pay Taxes"];
type ProfileUpdate = { _id: string; ownerName: string; createdAt: string };

export function AdminReminders({ adminId }: { adminId: string }) {
  const [items, setItems] = useState<ProfileUpdate[]>([]);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [year, month, day] = nyCalendarToday().split("-").map(Number);
  const endOfMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const storageKey = `admin-reminders:${adminId}:${year}-${month}`;
  const reminders = [
    ...(day >= 15 ? ["Draft Cleaning Fee From Eran"] : []),
    ...(day >= endOfMonth - 2 ? monthEndTasks : [])
  ].filter((task) => !dismissed.includes(task));

  useEffect(() => {
    try {
      setDismissed(JSON.parse(localStorage.getItem(storageKey) || "[]"));
    } catch {
      setDismissed([]);
    }
    const controller = new AbortController();
    fetch("/api/admin/reminders", { signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error();
      setItems((await response.json()).items);
    }).catch(() => {
      if (!controller.signal.aborted) setError("Profile updates could not be loaded.");
    });
    return () => controller.abort();
  }, [storageKey]);

  async function dismissUpdate(id: string) {
    setError("");
    try {
      const response = await fetch(`/api/admin/reminders?id=${id}`, { method: "DELETE" });
      if (!response.ok) throw new Error();
      setItems((current) => current.filter((item) => item._id !== id));
    } catch {
      setError("Could not dismiss the update.");
    }
  }

  function dismissTask(task: string) {
    const remaining = [...dismissed, task];
    setDismissed(remaining);
    localStorage.setItem(storageKey, JSON.stringify(remaining));
  }

  return <section className="workspace admin-reminders" aria-labelledby="admin-reminders-title">
    <h1 id="admin-reminders-title"><Lightbulb aria-hidden="true" /> Reminders and Updates</h1>
    {error && <p role="alert">{error}</p>}
    {!items.length && !reminders.length && !error && <p>You’re caught up.</p>}
    <ul>
      {items.map((item) => <li key={item._id}><span>{item.ownerName} updated their profile.</span>
        <button type="button" className="icon-button" aria-label={`Dismiss update from ${item.ownerName}`} onClick={() => dismissUpdate(item._id)}><X size={16} /></button>
      </li>)}
      {reminders.map((task) => <li key={task}><span>{task}</span>
        <button type="button" className="icon-button" aria-label={`Dismiss ${task}`} onClick={() => dismissTask(task)}><X size={16} /></button>
      </li>)}
    </ul>
  </section>;
}
