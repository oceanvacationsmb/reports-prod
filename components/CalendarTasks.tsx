"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ClipboardList, ImagePlus, Pencil, Plus, RefreshCw, Save, Trash2, Users, X } from "lucide-react";
import { prepareTaskPhotos, type TaskPhoto } from "@/lib/task-photo-client";

type Task = { id: string; listing_id: string; property_name: string; task_text: string; status: string; assignee_name?: string; created_by_name?: string; created_at?: string; completed_at?: string; completed_by_name?: string; media?: Array<{ id: string; file_url: string; file_name: string; media_kind?: string }> };
type Property = { listingId: string; name: string };
type Person = { id: string; name: string };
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
  const [vendors, setVendors] = useState<Person[]>([]), [creators, setCreators] = useState<Person[]>([]);
  const [peopleError, setPeopleError] = useState(""), [catalogError, setCatalogError] = useState("");
  const [managing, setManaging] = useState(false), [personKind, setPersonKind] = useState("vendors"), [personName, setPersonName] = useState("");
  const [photos, setPhotos] = useState<TaskPhoto[]>([]), [processing, setProcessing] = useState(false);
  const [search, setSearch] = useState(""), [propertyFilter, setPropertyFilter] = useState(""), [personFilter, setPersonFilter] = useState("");
  const [picture, setPicture] = useState<{ url: string; name: string } | null>(null);
  const button = useRef<HTMLButtonElement>(null), dialog = useRef<HTMLDialogElement>(null);
  const generation = useRef(0);
  const locked = busy || processing;
  const loadPeople = useCallback(async () => {
    const data = await request("/api/calendar-tasks?people=1");
    setVendors(data.vendors); setCreators(data.creators); setPeopleError("");
  }, []);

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
    void request("/api/calendar-tasks?catalog=1").then(data => { setProperties(data.properties); setCatalogError(""); }).catch(() => setCatalogError("Property list is unavailable. Reopen tasks to retry."));
    void loadPeople().catch(() => setPeopleError("People could not be loaded. Reopen tasks to retry."));
    return invalidate;
  }, [open, load, loadPeople, invalidate]);

  function close() { if (locked) return; setOpen(false); setEditing(null); setPhotos([]); setPicture(null); button.current?.focus(); }
  async function change(body: unknown) {
    setBusy(true); setError("");
    try {
      await request("/api/calendar-tasks", body); setEditing(null); setForm(empty); setPhotos([]);
      if ((body as { action?: string }).action === "create") {
        setSearch(""); setPropertyFilter(""); setPersonFilter("");
        if (status !== "open") { setStatus("open"); return; }
      }
      await load();
    }
    catch (err) { setError((err as Error).message); setBusy(false); }
  }
  async function peopleChange(body: unknown) {
    setBusy(true); setPeopleError("");
    try {
      const data = await request("/api/calendar-tasks", body);
      await loadPeople(); setPersonName("");
      if (data.vendor) setForm(current => ({ ...current, assigneeName: data.vendor.name }));
      if (data.creator) setForm(current => ({ ...current, createdByName: data.creator.name }));
    } catch (err) { setPeopleError((err as Error).message); }
    finally { setBusy(false); }
  }
  async function addPictures(files: File[]) {
    setProcessing(true); setError("");
    try {
      if (files.length + photos.length > 6) throw new Error("Choose up to 6 pictures per task.");
      const images = await prepareTaskPhotos(files); setPhotos(current => [...current, ...images]);
    } catch (err) { setError((err as Error).message); }
    finally { setProcessing(false); }
  }
  const shown = tasks.filter(task => (!propertyFilter || task.listing_id === propertyFilter) && (!personFilter || task.assignee_name === personFilter) &&
    (!search || `${task.property_name} ${task.task_text} ${task.assignee_name || ""} ${task.created_by_name || ""}`.toLowerCase().includes(search.toLowerCase())));
  const names = (people: Person[], selected: string) => [...new Set([...people.map(p => p.name), ...(selected ? [selected] : [])])].sort((a, b) => a.localeCompare(b));
  const safeMedia = (url: string) => /^(https:\/\/|data:image\/(png|jpeg|webp|gif);base64,)/.test(url);
  return <>
    <button ref={button} className="icon-button calendar-task-button" type="button" title="Shared calendar tasks" aria-label="Shared calendar tasks" onClick={() => setOpen(true)}><ClipboardList size={20} /></button>
    {open && createPortal(<dialog ref={dialog} className="shared-task-dialog" aria-labelledby="shared-task-title" onCancel={event => { event.preventDefault(); if (picture) setPicture(null); else close(); }}>
      <header className="filing-dialog-header"><h2 id="shared-task-title">Shared Calendar Tasks</h2><button type="button" className="icon-button" disabled={locked} title="Close tasks" aria-label="Close tasks" onClick={close}><X size={20} /></button></header>
      <div className="shared-task-tools">
        <select aria-label="Task status" value={status} disabled={locked} onChange={e => { setStatus(e.target.value); setEditing(null); setPhotos([]); }}><option value="open">Open</option><option value="completed">Completed</option></select>
        <button type="button" className="icon-button" disabled={locked} title="Refresh tasks" aria-label="Refresh tasks" onClick={() => void load()}><RefreshCw size={18} /></button>
        <button type="button" className="secondary-action" disabled={locked} onClick={() => { setEditing("new"); setForm(empty); setPhotos([]); }}><Plus size={18} />Add task</button>
        <button type="button" className="secondary-action" disabled={locked} aria-expanded={managing} onClick={() => setManaging(!managing)}><Users size={18} />People</button>
      </div>
      {error && <p role="alert">{error}</p>}
      {catalogError && <p role="alert">{catalogError}</p>}
      {peopleError && <p role="alert">{peopleError}</p>}
      {managing && <section className="shared-task-people" aria-label="Manage task people">
        <form className="shared-task-tools" onSubmit={e => { e.preventDefault(); void peopleChange({ action: "addPerson", kind: personKind, name: personName }); }}>
          <select aria-label="People list" value={personKind} disabled={locked} onChange={e => setPersonKind(e.target.value)}><option value="vendors">Assigned people</option><option value="creators">Added-by names</option></select>
          <input aria-label="New person name" placeholder="Name" maxLength={200} required disabled={locked} value={personName} onChange={e => setPersonName(e.target.value)} />
          <button type="submit" className="secondary-action" disabled={locked}><Plus size={17} />Add person</button>
        </form>
        {personKind === "vendors" ? <ul>{vendors.map(person => <li key={person.id}>{person.name}</li>)}</ul> : creators.map(person => <form key={`${person.id}:${person.name}`} className="shared-task-person-row" onSubmit={e => { e.preventDefault(); void peopleChange({ action: "renameCreator", id: person.id, name: new FormData(e.currentTarget).get("name") }); }}>
          <input name="name" aria-label={`Name for ${person.name}`} defaultValue={person.name} maxLength={200} required disabled={locked} />
          <button type="submit" className="icon-button" disabled={locked} title="Save name" aria-label={`Save name for ${person.name}`}><Save size={17} /></button>
          <button type="button" className="icon-button" disabled={locked} title="Remove name" aria-label={`Remove name for ${person.name}`} onClick={() => { if (window.confirm(`Remove ${person.name} from the shared added-by list?`)) void peopleChange({ action: "deleteCreator", id: person.id }); }}><Trash2 size={17} /></button>
        </form>)}
      </section>}
      {editing && <form className="shared-task-form" onSubmit={e => { e.preventDefault(); void change({ action: editing === "new" ? "create" : "edit", ...(editing !== "new" ? { id: editing } : {}), task: { ...form, ...(editing === "new" && photos.length ? { mediaFiles: photos } : {}) } }); }}>
        <label>Property<select required value={form.listingId} disabled={locked || editing !== "new"} onChange={e => setForm({ ...form, listingId: e.target.value, propertyName: properties.find(p => p.listingId === e.target.value)?.name || "" })}>
          <option value="">Select property</option>{form.listingId && !properties.some(p => p.listingId === form.listingId) && <option value={form.listingId}>{form.propertyName}</option>}{properties.map(p => <option key={p.listingId} value={p.listingId}>{p.name}</option>)}
        </select></label>
        <label>Task<textarea required maxLength={4000} rows={3} disabled={locked} value={form.taskText} onChange={e => setForm({ ...form, taskText: e.target.value })} /></label>
        <div className="shared-task-person-fields"><label>Assigned to<select aria-label="Assigned to" disabled={locked} value={form.assigneeName} onChange={e => setForm({ ...form, assigneeName: e.target.value })}><option value="">Choose person</option>{names(vendors, form.assigneeName).map(name => <option key={name} value={name}>{name}</option>)}</select></label>
          <label>Added by<select aria-label="Added by" disabled={locked} value={form.createdByName} onChange={e => setForm({ ...form, createdByName: e.target.value })}><option value="">Choose name</option>{names(creators, form.createdByName).map(name => <option key={name} value={name}>{name}</option>)}</select></label></div>
        {editing === "new" && <label className="shared-task-upload"><span><ImagePlus size={18} />Pictures</span><input aria-label="Task pictures" type="file" accept="image/*" multiple disabled={locked} onChange={e => { const files = Array.from(e.target.files || []); e.target.value = ""; void addPictures(files); }} /></label>}
        {processing && <p role="status">Preparing pictures...</p>}
        <div className="shared-task-photos">{photos.map((photo, index) => <figure key={`${photo.name}:${index}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photo.dataUrl} alt={photo.name} /><button type="button" className="icon-button" disabled={locked} title="Remove picture" aria-label={`Remove picture ${index + 1}`} onClick={() => setPhotos(current => current.filter((_, i) => i !== index))}><X size={16} /></button>
        </figure>)}</div>
        <div className="shared-task-tools"><button type="submit" className="primary-action" disabled={locked}>Save task</button><button type="button" className="secondary-action" disabled={locked} onClick={() => { setEditing(null); setPhotos([]); }}>Cancel</button></div>
      </form>}
      <div className="shared-task-filters">
        <input type="search" aria-label="Search tasks" placeholder="Search tasks" value={search} onChange={e => setSearch(e.target.value)} />
        <select aria-label="Filter task property" value={propertyFilter} onChange={e => setPropertyFilter(e.target.value)}><option value="">All properties</option>{[...new Map(tasks.map(t => [t.listing_id, t.property_name])).entries()].sort((a, b) => a[1].localeCompare(b[1], undefined, { numeric: true })).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
        <select aria-label="Filter assigned person" value={personFilter} onChange={e => setPersonFilter(e.target.value)}><option value="">All people</option>{[...new Set(tasks.map(t => t.assignee_name).filter(Boolean))].sort().map(name => <option key={name} value={name}>{name}</option>)}</select>
      </div>
      <div aria-busy={busy}>
        {!busy && !shown.length && <p>No {status} tasks{tasks.length ? " match these filters" : ""}.</p>}
        {shown.map(task => <article className="shared-task-item" key={task.id}>
          <strong>{task.property_name}</strong><p>{task.task_text}</p><div className="shared-task-metadata">{task.assignee_name && <small>Assigned to: {task.assignee_name}</small>}{task.created_by_name && <small>Added by: {task.created_by_name}</small>}{(task.completed_at || task.created_at) && <small>{new Date(task.completed_at || task.created_at!).toLocaleString()}</small>}{task.completed_by_name && <small>Completed by: {task.completed_by_name}</small>}</div>
          <div className="shared-task-photos">{task.media?.filter(file => safeMedia(file.file_url)).map(file => <button type="button" className="shared-task-picture" key={file.id} title={file.file_name} aria-label={`View picture ${file.file_name}`} onClick={() => setPicture({ url: file.file_url, name: file.file_name })}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={file.file_url} alt={file.file_name} loading="lazy" />
          </button>)}</div>
          <div className="shared-task-tools">
            <button type="button" className="icon-button" disabled={locked} title="Edit task" aria-label={`Edit task for ${task.property_name}`} onClick={() => { setEditing(task.id); setPhotos([]); setForm({ listingId: task.listing_id, propertyName: task.property_name, taskText: task.task_text, assigneeName: task.assignee_name || "", createdByName: task.created_by_name || "" }); }}><Pencil size={17} /></button>
            {status === "open" && <button type="button" className="icon-button" disabled={locked} title="Mark completed" aria-label={`Complete task for ${task.property_name}`} onClick={() => void change({ action: "complete", id: task.id })}><Check size={17} /></button>}
            <button type="button" className="icon-button" disabled={locked} title="Delete task" aria-label={`Delete task for ${task.property_name}`} onClick={() => { if (window.confirm("Permanently delete this task from the shared calendar?")) void change({ action: "delete", id: task.id }); }}><Trash2 size={17} /></button>
          </div>
        </article>)}
      </div>
      {picture && <div className="shared-task-lightbox" role="region" aria-label="Task picture"><button type="button" className="icon-button" title="Close picture" aria-label="Close picture" autoFocus onClick={() => setPicture(null)}><X size={22} /></button>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={picture.url} alt={picture.name} /><p>{picture.name}</p>
      </div>}
    </dialog>, document.body)}
  </>;
}
