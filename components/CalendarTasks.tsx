"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ClipboardList, Pencil, Plus, RefreshCw, Trash2, X } from "lucide-react";

type Task = { id: string; listing_id: string; property_name: string; task_text: string; status: string; assignee_name?: string; created_by_name?: string; media?: Array<{ id: string; file_url: string; file_name: string }> };
type Property = { listingId: string; name: string };
const empty = { listingId: "", propertyName: "", taskText: "", assigneeName: "", createdByName: "" };
async function request(url: string, body?: unknown) {
  const response = await fetch(url, { cache: "no-store", ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Unable to update shared tasks.");
  return data;
}

export function CalendarTasks() {
  const [open, setOpen] = useState(false), [status, setStatus] = useState("open");
  const [tasks, setTasks] = useState<Task[]>([]), [properties, setProperties] = useState<Property[]>([]);
  const [editing, setEditing] = useState<string | null>(null), [form, setForm] = useState(empty);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const button = useRef<HTMLButtonElement>(null), dialog = useRef<HTMLDialogElement>(null);
  const generation = useRef(0);

  const invalidate = useCallback(() => { generation.current++; }, []);
  const load = useCallback(async () => {
    const version = ++generation.current;
    setBusy(true); setError("");
    try {
      const data = await request(`/api/calendar-tasks?status=${status}`);
      if (version === generation.current) setTasks(data.tasks);
    } catch (err) { if (version === generation.current) setError((err as Error).message); }
    finally { if (version === generation.current) setBusy(false); }
  }, [status]);
  useEffect(() => {
    if (!open) return;
    dialog.current?.showModal();
    void load();
    void request("/api/calendar-tasks?catalog=1").then(data => setProperties(data.properties)).catch(() => {});
    return invalidate;
  }, [open, load, invalidate]);

  function close() { setOpen(false); setEditing(null); button.current?.focus(); }
  async function change(body: unknown) {
    setBusy(true); setError("");
    try { await request("/api/calendar-tasks", body); setEditing(null); setForm(empty); await load(); }
    catch (err) { setError((err as Error).message); setBusy(false); }
  }
  return <>
    <button ref={button} className="icon-button calendar-task-button" type="button" title="Shared calendar tasks" aria-label="Shared calendar tasks" onClick={() => setOpen(true)}><ClipboardList size={20} /></button>
    {open && createPortal(<dialog ref={dialog} className="shared-task-dialog" aria-labelledby="shared-task-title" onCancel={close}>
      <header className="filing-dialog-header"><h2 id="shared-task-title">Shared Calendar Tasks</h2><button type="button" className="icon-button" title="Close tasks" aria-label="Close tasks" onClick={close}><X size={20} /></button></header>
      <div className="shared-task-tools">
        <select aria-label="Task status" value={status} disabled={busy} onChange={e => { setStatus(e.target.value); setEditing(null); }}><option value="open">Open</option><option value="completed">Completed</option></select>
        <button type="button" className="icon-button" disabled={busy} title="Refresh tasks" aria-label="Refresh tasks" onClick={() => void load()}><RefreshCw size={18} /></button>
        <button type="button" className="secondary-action" disabled={busy} onClick={() => { setEditing("new"); setForm(empty); }}><Plus size={18} />Add task</button>
      </div>
      {error && <p role="alert">{error}</p>}
      {editing && <form className="shared-task-form" onSubmit={e => { e.preventDefault(); void change({ action: editing === "new" ? "create" : "edit", ...(editing !== "new" ? { id: editing } : {}), task: form }); }}>
        <label>Property<select required value={form.listingId} disabled={busy || editing !== "new"} onChange={e => setForm({ ...form, listingId: e.target.value, propertyName: properties.find(p => p.listingId === e.target.value)?.name || "" })}>
          <option value="">Select property</option>{form.listingId && !properties.some(p => p.listingId === form.listingId) && <option value={form.listingId}>{form.propertyName}</option>}{properties.map(p => <option key={p.listingId} value={p.listingId}>{p.name}</option>)}
        </select></label>
        <label>Task<textarea required maxLength={4000} rows={3} value={form.taskText} onChange={e => setForm({ ...form, taskText: e.target.value })} /></label>
        <label>Assigned to<input maxLength={200} value={form.assigneeName} onChange={e => setForm({ ...form, assigneeName: e.target.value })} /></label>
        <div className="shared-task-tools"><button type="submit" className="primary-action" disabled={busy}>Save task</button><button type="button" className="secondary-action" disabled={busy} onClick={() => setEditing(null)}>Cancel</button></div>
      </form>}
      <div aria-busy={busy}>
        {!busy && !tasks.length && <p>No {status} tasks.</p>}
        {tasks.map(task => <article className="shared-task-item" key={task.id}>
          <strong>{task.property_name}</strong><p>{task.task_text}</p>{task.assignee_name && <small>{task.assignee_name}</small>}
          {task.media?.map(file => <a key={file.id} href={/^(https:\/\/|data:image\/(png|jpeg|webp|gif);base64,)/.test(file.file_url) ? file.file_url : undefined} target="_blank" rel="noopener noreferrer">{file.file_name}</a>)}
          <div className="shared-task-tools">
            <button type="button" className="icon-button" disabled={busy} title="Edit task" aria-label={`Edit task for ${task.property_name}`} onClick={() => { setEditing(task.id); setForm({ listingId: task.listing_id, propertyName: task.property_name, taskText: task.task_text, assigneeName: task.assignee_name || "", createdByName: task.created_by_name || "" }); }}><Pencil size={17} /></button>
            {status === "open" && <button type="button" className="icon-button" disabled={busy} title="Mark completed" aria-label={`Complete task for ${task.property_name}`} onClick={() => void change({ action: "complete", id: task.id })}><Check size={17} /></button>}
            <button type="button" className="icon-button" disabled={busy} title="Delete task" aria-label={`Delete task for ${task.property_name}`} onClick={() => { if (window.confirm("Permanently delete this task from the shared calendar?")) void change({ action: "delete", id: task.id }); }}><Trash2 size={17} /></button>
          </div>
        </article>)}
      </div>
    </dialog>, document.body)}
  </>;
}
