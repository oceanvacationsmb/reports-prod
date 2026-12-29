"use client";
import { CalendarTasks } from "@/components/CalendarTasks";

import { Bell, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AdminReminders } from "@/components/AdminReminders";

type Notification = { _id: string; subject: string; message: string; ownerName?: string; seen: boolean };
const endpoint = "/api/owner-messenger";

export function PortalNotifications({ dashboard }: { dashboard?: { adminId: string; showEran: boolean; onOpenRequests: () => void } } = {}) {
  const [items, setItems] = useState<Notification[]>([]);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const bell = useRef<HTMLButtonElement>(null);
  const [position, setPosition] = useState({ left: 12, top: 60, width: 480, maxHeight: 500 });
  const unread = items.filter((item) => !item.seen);
  const includeDashboard = Boolean(dashboard);

  useLayoutEffect(() => {
    if (!open || !dashboard) return;
    const reposition = () => {
      const rect = bell.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.min(480, window.innerWidth - 24);
      const top = Math.min(rect.bottom + 8, Math.max(12, window.innerHeight - 240));
      setPosition({ left: Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12)), top, width,
        maxHeight: Math.max(180, window.innerHeight - top - 12) });
    };
    reposition();
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    return () => {
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, [open, includeDashboard]);

  useEffect(() => {
    if (!open || !dashboard) return;
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") { setOpen(false); bell.current?.focus(); } };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [open, includeDashboard]);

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

  const panel = <section className={`panel portal-notification-list${dashboard ? " dashboard-notification-list" : ""}`} aria-label="Notifications"
    style={dashboard ? { position: "fixed", ...position } : undefined}>
      <div className="notification-panel-heading"><h2>{dashboard ? "Notifications and Notes" : "Notifications"}</h2>
        {dashboard && <button type="button" className="icon-button" title="Close notifications" aria-label="Close notifications" onClick={() => { setOpen(false); bell.current?.focus(); }}><X size={16} /></button>}
      </div>
      {error && <p role="alert">{error}</p>}
      {dashboard && <AdminReminders adminId={dashboard.adminId} showEran={dashboard.showEran}
        onOpenRequests={() => { setOpen(false); dashboard.onOpenRequests(); }} />}
      {!dashboard && items.length === 0 && <p>No notifications.</p>}
      {dashboard && items.length > 0 && <h3>Messages and Profile Updates</h3>}
      {items.map((item) => <article key={item._id}>
        <button type="button" className="icon-button" disabled={busy} aria-label={`Remove ${item.subject}`}
          onClick={() => void act(() => update("removeNotification", [item._id]))}><X size={16} /></button>
        <strong>{item.ownerName ? `${item.ownerName} · ` : ""}{item.subject}</strong>
        <p>{item.message}</p>
      </article>)}
      {items.length > 0 && <button type="button" className="secondary-action" disabled={busy}
        onClick={() => void act(() => update("clearNotifications", items.map((item) => item._id)))}>{dashboard ? "Clear all messages" : "Clear all"}</button>}
    </section>;

  return <div className="portal-notifications">
    {dashboard && <CalendarTasks />}
    <button ref={bell} type="button" className="portal-notification-bell icon-button" aria-expanded={open} title={dashboard ? "Notifications and notes" : "Notifications"}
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
    {open && (dashboard ? createPortal(panel, document.body) : panel)}
  </div>;
}
