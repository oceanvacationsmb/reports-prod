"use client";

import { useEffect, useRef, useState } from "react";
import { Pencil, Plus, Save, Trash2, X } from "lucide-react";

type Note = { _id: string; text: string; createdAt: string; updatedAt: string };

export function AdminNotes() {
  const [notes, setNotes] = useState<Note[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const epoch = useRef(0);
  const editor = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    const version = ++epoch.current;
    setLoading(true);
    fetch("/api/admin/notes", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not load your notes.");
        return response.json();
      })
      .then((data) => { if (version === epoch.current) { setNotes(data.notes); setError(""); } })
      .catch(() => { if (!controller.signal.aborted && version === epoch.current) setError("Could not load your notes."); })
      .finally(() => { if (!controller.signal.aborted && version === epoch.current) setLoading(false); });
    return () => controller.abort();
  }, [reload]);

  useEffect(() => { if (editing !== null) editor.current?.focus(); }, [editing]);
  useEffect(() => {
    const refresh = () => setReload((value) => value + 1);
    window.addEventListener("admin-notes-updated", refresh);
    return () => window.removeEventListener("admin-notes-updated", refresh);
  }, []);

  async function save() {
    if (!draft.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/notes", {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...(editing ? { id: editing } : {}), text: draft })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not save the note.");
      setNotes((current) => editing ? current.map((note) => note._id === editing ? data.note : note) : [data.note, ...current]);
      setEditing(null);
      setDraft("");
      window.dispatchEvent(new Event("admin-notes-updated"));
    } catch (error) { setError(error instanceof Error ? error.message : "Could not save the note."); }
    finally { setBusy(false); }
  }

  async function remove(note: Note) {
    if (busy || !window.confirm("Remove this note?")) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/notes?id=${encodeURIComponent(note._id)}`, { method: "DELETE" });
      if (!response.ok) throw new Error("Could not remove the note.");
      setNotes((current) => current.filter((item) => item._id !== note._id));
      if (editing === note._id) { setEditing(null); setDraft(""); }
      window.dispatchEvent(new Event("admin-notes-updated"));
    } catch { setError("Could not remove the note."); }
    finally { setBusy(false); }
  }

  return <div className="admin-notes">
    <div className="admin-notes-toolbar">
      <button type="button" className="secondary-action" disabled={loading || busy || editing !== null}
        onClick={() => { setDraft(""); setEditing(""); }}><Plus size={17} /> Add note</button>
    </div>
    {error && <div className="admin-notes-error" role="alert">{error}
      {!loading && <button type="button" className="text-action" disabled={busy || editing !== null} onClick={() => setReload((value) => value + 1)}>Retry</button>}
    </div>}
    {loading && <p role="status">Loading notes...</p>}
    {editing !== null && <form className="admin-note-editor" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <label htmlFor="admin-note-text">{editing ? "Edit note" : "New note"}</label>
      <textarea ref={editor} id="admin-note-text" value={draft} maxLength={2000} rows={3} required disabled={busy}
        onChange={(event) => setDraft(event.target.value)} />
      <div className="admin-note-actions">
        <button className="primary-action" disabled={busy || !draft.trim()}><Save size={17} />{busy ? "Saving..." : "Save note"}</button>
        <button type="button" className="secondary-action" disabled={busy} onClick={() => { setEditing(null); setDraft(""); }}><X size={17} /> Cancel</button>
      </div>
    </form>}
    <ul aria-label="Your notes">
      {notes.map((note) => <li key={note._id}>
        <span className="admin-note-text">{note.text}</span>
        <div className="admin-note-actions">
          <button type="button" className="icon-button" title="Edit note" aria-label={`Edit note: ${note.text.slice(0, 80)}`} disabled={busy || editing !== null}
            onClick={() => { setDraft(note.text); setEditing(note._id); }}><Pencil size={16} /></button>
          <button type="button" className="icon-button" title="Remove note" aria-label={`Remove note: ${note.text.slice(0, 80)}`} disabled={busy || editing !== null}
            onClick={() => void remove(note)}><Trash2 size={16} /></button>
        </div>
      </li>)}
    </ul>
  </div>;
}
