"use client";
import { useEffect, useState } from "react";

type Staff = { _id: string; username: string; displayName: string };

export function ManageStaffUsers() {
  const [users, setUsers] = useState<Staff[]>([]);
  const [editing, setEditing] = useState<Staff>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  async function load() {
    const response = await fetch("/api/staff-users", { cache: "no-store" });
    if (!response.ok) throw new Error("Could not load staff users.");
    setUsers((await response.json()).users);
  }
  useEffect(() => { void load().catch((issue: Error) => setError(issue.message)); }, []);
  return <section className="editor-panel compact">
    <p>Staff can view dashboard reports. Staff accounts are managed separately from owner portal logins.</p>
    <form key={editing?._id || "create"} onSubmit={async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const data = Object.fromEntries(new FormData(form));
      setBusy(true);
      setMessage("");
      setError("");
      try {
        const response = await fetch("/api/staff-users", {
          method: editing ? "PATCH" : "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(editing ? { id: editing._id, password: data.password } : data)
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not save the staff user.");
        setMessage(editing ? "Password reset. The user must sign in again." : "Staff user created.");
        form.reset();
        setEditing(undefined);
        await load();
      } catch (issue) { setError(issue instanceof Error ? issue.message : "Could not save the staff user."); }
      finally { setBusy(false); }
    }}>
      <h2>{editing ? `Reset password for ${editing.username}` : "Create staff user"}</h2>
      {!editing && <>
        <label>Display name<input name="displayName" required maxLength={80} /></label>
        <label>Username<input name="username" required minLength={3} maxLength={40} autoComplete="off" /></label>
      </>}
      <label>{editing ? "New password" : "Password"}<input name="password" type="password" minLength={8} maxLength={72} required autoComplete="new-password" /></label>
      <div className="button-row">
        <button className="primary-action" disabled={busy}>{editing ? "Reset password" : "Create user"}</button>
        {editing && <button type="button" className="secondary-action" onClick={() => setEditing(undefined)}>Cancel</button>}
      </div>
    </form>
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
    <h2>Staff users</h2>
    {!users.length && <p>No staff users yet.</p>}
    <ul>{users.map((user) => <li key={user._id}>
      {user.displayName} ({user.username}){" "}
      <button type="button" className="secondary-action" disabled={busy} onClick={() => setEditing(user)}>Reset password</button>
    </li>)}</ul>
  </section>;
}
