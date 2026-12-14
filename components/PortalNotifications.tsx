"use client";

import { Bell, X } from "lucide-react";
import { useEffect, useState } from "react";

type Notification = { _id: string; subject: string; message: string; ownerName?: string; seen: boolean };
const endpoint = "/api/owner-messenger";

export function PortalNotifications() {
  const [items, setItems] = useState<Notification[]>([]);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const unread = items.filter((item) => !item.seen);

  async function load(signal?: AbortSignal) {
    const response = await fetch(`${endpoint}?notifications=1`, { cache: "no-store", signal });
    if (!response.ok) throw new Error();
    const data = await response.json() as { items: Notification[] };
    if (!signal?.aborted) setItems(data.items);
    return data.items;
  }

  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => void load(controller.signal).catch(() => {});
    refresh();
    const timer = window.setInterval(refresh, 30_000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, []);

  async function update(action: string, ids: string[]) {
    if (!ids.length) return;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ids })
    });
    if (!response.ok) throw new Error();
    await load();
  }

  async function act(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch {
      setError("Could not update notifications. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="portal-notifications">
    <button type="button" className="portal-notification-bell icon-button" aria-expanded={open}
      aria-label={unread.length ? `Notifications, ${unread.length} unread` : "Notifications"}
      onClick={() => {
        setOpen(!open);
        if (!open) void act(async () => {
          const current = await load();
          await update("seeNotifications", current.filter((item) => !item.seen).map((item) => item._id));
        });
      }}>
      <Bell size={20} aria-hidden="true" />
      {unread.length > 0 && <span aria-hidden="true">{unread.length}</span>}
    </button>
    {open && <section className="panel portal-notification-list" aria-label="Notifications">
      <h2>Notifications</h2>
      {error && <p role="alert">{error}</p>}
      {items.length === 0 && <p>No notifications.</p>}
      {items.map((item) => <article key={item._id}>
        <button type="button" className="icon-button" disabled={busy} aria-label={`Remove ${item.subject}`}
          onClick={() => void act(() => update("removeNotification", [item._id]))}><X size={16} /></button>
        <strong>{item.ownerName ? `${item.ownerName} · ` : ""}{item.subject}</strong>
        <p>{item.message}</p>
      </article>)}
      {items.length > 0 && <button type="button" className="secondary-action" disabled={busy}
        onClick={() => void act(() => update("clearNotifications", items.map((item) => item._id)))}>Clear all</button>}
    </section>}
  </div>;
}
