"use client";

import { FormEvent, useEffect, useRef, useState } from "react";

type Message = {
  _id: string;
  subject: string;
  message: string;
  kind?: "email" | "announcement";
  ownerName?: string;
  ownerId?: string;
  active?: boolean;
  test?: boolean;
  delivered?: number;
  intended?: number;
  attachmentNames?: string[];
  readAt?: string;
};

async function getMessages(signal?: AbortSignal) {
  const response = await fetch("/api/owner-messenger", { signal });
  if (!response.ok) throw new Error("Could not load messages.");
  return response.json();
}

async function saveMessage(body: Record<string, unknown>, attachments: File[] = []) {
  const form = attachments.length ? new FormData() : null;
  if (form) {
    form.append("message", JSON.stringify(body));
    for (const file of attachments) form.append("attachments", file);
  }
  const response = await fetch("/api/owner-messenger", {
    method: "POST",
    headers: form ? undefined : { "Content-Type": "application/json" },
    body: form ?? JSON.stringify(body)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Could not save the message.");
  return result;
}

export function OwnerMessenger({ owners, onUnreadChange, view }: {
  owners: { _id: string; name: string }[];
  onUnreadChange: (unread: number) => void;
  view: "requests" | "announcements" | "email";
}) {
  const [records, setRecords] = useState<Message[]>([]);
  const [incoming, setIncoming] = useState<Message[]>([]);
  const [incomingCount, setIncomingCount] = useState<number>();
  const [deletingRequest, setDeletingRequest] = useState("");
  const inboxRevision = useRef(0);
  const kind = view === "email" ? "send" : "announce";
  const [recipient, setRecipient] = useState("");
  const [recipientEmail, setRecipientEmail] = useState("");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [attachments, setAttachments] = useState<File[]>([]);
  const [editing, setEditing] = useState<Message>();
  const editor = useRef<HTMLFormElement>(null);
  const audience = useRef<HTMLSelectElement>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  useEffect(() => {
    if (!editing) return;
    editor.current?.scrollIntoView({ block: "center" });
    if (editing.kind === "announcement") audience.current?.focus({ preventScroll: true });
  }, [editing]);

  function load(data: { records: Message[]; incoming: Message[]; incomingCount: number }) {
    setRecords(data.records.filter((item) => item.kind === (view === "email" ? "email" : "announcement")));
    setIncoming(data.incoming);
    setIncomingCount(data.incomingCount);
  }

  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => {
      const currentRequest = ++inboxRevision.current;
      getMessages(controller.signal).then((data) => {
        if (!controller.signal.aborted && currentRequest === inboxRevision.current) load(data);
      }).catch(() => {
        if (!controller.signal.aborted && currentRequest === 1) setStatus("Could not load messages.");
      });
    };
    refresh();
    const interval = window.setInterval(refresh, 30_000);
    return () => {
      controller.abort();
      window.clearInterval(interval);
    };
  }, []);

  async function markRequestRead(item: Message) {
    try {
      const result = await saveMessage({ action: "readRequest", id: item._id });
      setIncoming((items) => items.map((request) => request._id === item._id
        ? { ...request, readAt: new Date().toISOString() } : request));
      onUnreadChange(Number(result.unread) || 0);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not mark the request as read.");
    }
  }

  async function deleteRequest(item: Message) {
    if (!window.confirm(`Delete this request${item.ownerName ? ` from ${item.ownerName}` : ""}?`)) return;
    setDeletingRequest(item._id);
    setStatus("");
    try {
      const result = await saveMessage({ action: "deleteRequest", id: item._id });
      const currentRequest = ++inboxRevision.current;
      setIncoming((items) => items.filter((request) => request._id !== item._id));
      setIncomingCount((count) => count === undefined ? count : Math.max(0, count - 1));
      onUnreadChange(Number(result.unread) || 0);
      setStatus("Request deleted.");
      const updated = await getMessages().catch(() => null);
      if (updated && currentRequest === inboxRevision.current) load(updated);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not delete the request.");
    } finally {
      setDeletingRequest("");
    }
  }

  async function perform(body: Record<string, unknown>, files?: File[]) {
    setBusy(true);
    setStatus("");
    try {
      const result = await saveMessage(body, files);
      setStatus(result.test ? "Test email sent to the company inbox." :
        result.delivered === undefined ? "Saved." : `Emails delivered: ${result.delivered}.`);
      const currentRequest = ++inboxRevision.current;
      const updated = await getMessages().catch(() => null);
      if (updated && currentRequest === inboxRevision.current) load(updated);
      return true;
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not save the message.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  function clear() {
    if (editing?.kind === "announcement") setRecipient("");
    setEditing(undefined);
    setSubject("");
    setMessage("");
    setAttachments([]);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const body = editing
      ? { action: "edit", id: editing._id, ownerId: editing.kind === "announcement" ? recipient : undefined, subject, message }
      : {
        action: kind, id: kind === "send" ? crypto.randomUUID() : undefined,
        ownerId: recipient === "accountant" ? "" : recipient,
        recipientEmail: recipient === "accountant" ? recipientEmail : undefined, subject, message
      };
    if (await perform(body, !editing && kind === "send" ? attachments : [])) clear();
  }

  const messageForm = (
      <form ref={editor} onSubmit={submit}>
        <fieldset disabled={busy}>
          <legend>{editing ? "Edit saved message" : "New message"}</legend>
          {(!editing || view === "announcements") && <>
            <label>{view === "announcements" ? "Audience" : "Recipient"}<select ref={audience} value={recipient} onChange={(event) => setRecipient(event.target.value)}>
              <option value="">All owners</option>
              {owners.map((owner) => <option key={owner._id} value={owner._id}>{owner.name}</option>)}
              {editing?.ownerId && !owners.some((owner) => owner._id === editing.ownerId) &&
                <option value={editing.ownerId}>Previously selected owner</option>}
              {kind === "send" && <option value="accountant">Accountant</option>}
            </select></label>
            {recipient === "accountant" && <label>Accountant email<input type="email" required value={recipientEmail} onChange={(event) => setRecipientEmail(event.target.value)} /></label>}
          </>}
          <label>Subject<input required maxLength={180} value={subject} onChange={(event) => setSubject(event.target.value)} /></label>
          <label>Message<textarea required rows={5} maxLength={8000} value={message} onChange={(event) => setMessage(event.target.value)} /></label>
          {!editing && kind === "send" && <>
            <label>Attachments
              <input type="file" multiple onChange={(event) => {
                const next = [...attachments, ...Array.from(event.target.files ?? [])];
                event.target.value = "";
                if (next.length > 10 || next.reduce((sum, file) => sum + file.size, 0) > 10 * 1024 * 1024) {
                  setStatus("Attach up to 10 files totaling 10 MB or less.");
                  return;
                }
                setStatus("");
                setAttachments(next);
              }} />
              <small>Up to 10 files, 10 MB total</small>
            </label>
            {attachments.length > 0 && <ul>{attachments.map((file, index) => (
              <li key={`${file.name}-${index}`}>{file.name}{" "}
                <button type="button" className="secondary-action small"
                  aria-label={`Remove ${file.name}`}
                  onClick={() => setAttachments((files) => files.filter((_, position) => position !== index))}>Remove</button>
              </li>
            ))}</ul>}
          </>}
          <button className="primary-action" type="submit">{editing ? "Save changes" : kind === "send" ? "Send email" : "Publish announcement"}</button>
          {editing && <button className="secondary-action" type="button" onClick={clear}>Cancel</button>}
        </fieldset>
      </form>
  );

  return (
    <section className="panel owner-messenger">
      {view !== "requests" && !editing && messageForm}
      {status && <p role="status">{status}</p>}
      {view === "requests" ? <>
      <h2>Inbox{incomingCount !== undefined && ` (${incomingCount})`}</h2>
      {incomingCount === 0 && <p>No owner requests yet.</p>}
      {incoming.map((item) => <div className="messenger-inbox-request" key={item._id}>
        <details onToggle={(event) => {
          if (event.currentTarget.open && !item.readAt && !deletingRequest) void markRequestRead(item);
        }}>
          <summary>
            {!item.readAt && <span className="messenger-unread-dot" role="img" aria-label="Unread" />}
            {item.subject} {item.ownerName && `· ${item.ownerName}`}
          </summary>
          <p>{item.message}</p>
        </details>
        <button type="button" className="secondary-action small" disabled={!!deletingRequest}
          aria-label={`Delete ${item.subject}${item.ownerName ? ` from ${item.ownerName}` : ""}`}
          onClick={() => void deleteRequest(item)}>{deletingRequest === item._id ? "Deleting…" : "Delete"}</button>
      </div>)}
      </> : <>
      <h2>{view === "email" ? "Email history" : "Announcements"}</h2>
      {records.length === 0 && <p>No saved messages yet.</p>}
      {records.map((item) => <details key={item._id}>
        <summary>{item.subject} · {item.kind === "announcement" ? item.active ? "Active" : "Inactive" :
          `${item.test ? "Test email" : "Email"} · ${item.delivered ?? 0}/${item.intended ?? 0} delivered`}</summary>
        {item.kind === "announcement" && <p>Audience: {item.ownerId
          ? owners.find((owner) => owner._id === item.ownerId)?.name || "Selected owner"
          : "All owners"}</p>}
        <p>{item.message}</p>
        {!!item.attachmentNames?.length && <p>Attachments: {item.attachmentNames.join(", ")}</p>}
        {editing?._id === item._id ? messageForm : <button type="button" disabled={busy} className="secondary-action" onClick={() => {
          setEditing(item);
          setSubject(item.subject);
          setMessage(item.message);
          if (item.kind === "announcement") setRecipient(item.ownerId ?? "");
        }}>Edit saved copy</button>}
        {item.kind === "announcement" && <button disabled={busy} className="secondary-action"
          onClick={() => void perform({ action: item.active ? "deactivate" : "reactivate", id: item._id })}>
          {item.active ? "Deactivate" : "Reactivate"}
        </button>}
        <button disabled={busy} className="secondary-action" onClick={() => {
          if (window.confirm("Delete this saved message?")) void perform({ action: "delete", id: item._id });
        }}>Delete</button>
      </details>)}
      </>}
    </section>
  );
}

export function OwnerAnnouncements() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [announcements, setAnnouncements] = useState<Message[]>([]);
  const [hide, setHide] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const current = announcements[0];

  useEffect(() => {
    const controller = new AbortController();
    getMessages(controller.signal).then((data) => setAnnouncements(data.announcements ?? [])).catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (current && !dialog.current?.open) dialog.current?.showModal();
  }, [current]);

  async function close() {
    if (saving) return;
    if (hide) {
      setSaving(true);
      try {
        await saveMessage({ action: "dismiss", id: current._id });
      } catch {
        setError("Could not save your preference. Uncheck the box to close.");
        return;
      } finally {
        setSaving(false);
      }
    }
    dialog.current?.close();
    setAnnouncements((items) => items.slice(1));
    setHide(false);
    setError("");
  }

  if (!current) return null;
  return (
    <dialog ref={dialog} className="panel owner-announcement" aria-labelledby="owner-announcement-title"
      onCancel={(event) => { event.preventDefault(); void close(); }}>
      <h2 id="owner-announcement-title">{current.subject}</h2>
      <p>{current.message}</p>
      <label><input type="checkbox" checked={hide} onChange={(event) => setHide(event.target.checked)} /> Do not show again</label>
      {error && <p role="alert">{error}</p>}
      <button className="primary-action" type="button" disabled={saving} onClick={() => void close()}>Close</button>
    </dialog>
  );
}
