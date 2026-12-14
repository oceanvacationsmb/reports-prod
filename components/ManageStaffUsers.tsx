"use client";
import { useEffect, useState } from "react";

import { staffReports, type StaffAccess, type StaffReport } from "@/lib/staff-access";

type Staff = { _id: string; username: string; displayName: string; staffAccess?: StaffAccess; staffReports: StaffReport[] };

export function ManageStaffUsers() {
  const [users, setUsers] = useState<Staff[]>([]);
  const [editing, setEditing] = useState<Staff>();
  const [mode, setMode] = useState<"access" | "password">("access");
  const [access, setAccess] = useState<StaffAccess>("user");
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
    <p>Admins can use the admin dashboard. Users can view only the reports you select.</p>
    <form key={editing ? editing._id + mode : "create"} onSubmit={async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const data = Object.fromEntries(new FormData(form));
      setBusy(true);
      setMessage("");
      setError("");
      try {
        const response = await fetch("/api/staff-users", {
          method: editing ? "PATCH" : "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(editing && mode === "password" ? { id: editing._id, password: data.password } :
            { ...data, id: editing?._id, access, reports: access === "admin" ? editing?.staffReports ?? staffReports.map(([key]) => key) : new FormData(form).getAll("report") })
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not save the staff user.");
        setMessage(editing ? "Saved. The user must sign in again." : "Staff user created.");
        form.reset();
        setEditing(undefined);
        setAccess("user");
        await load();
      } catch (issue) { setError(issue instanceof Error ? issue.message : "Could not save the staff user."); }
      finally { setBusy(false); }
    }}>
      <h2>{editing ? `${mode === "password" ? "Reset password for" : "Edit access for"} ${editing.username}` : "Create staff user"}</h2>
      {!editing && <>
        <label>Display name<input name="displayName" required maxLength={80} /></label>
        <label>Username<input name="username" required minLength={3} maxLength={40} autoComplete="off" /></label>
      </>}
      {(!editing || mode === "access") && <>
        <label>Access level<select value={access} onChange={(event) => setAccess(event.target.value as StaffAccess)}>
          <option value="user">User</option><option value="admin">Admin</option>
        </select></label>
        {access === "user" && <fieldset><legend>Allowed reports</legend>
          {staffReports.map(([key, label]) => <label key={key}><input type="checkbox" name="report" value={key}
            defaultChecked={editing ? editing.staffReports.includes(key) : key !== "statement"} /> {label}</label>)}
        </fieldset>}
      </>}
      {(!editing || mode === "password") && <label>{editing ? "New password" : "Password"}<input name="password" type="password" minLength={8} maxLength={72} required autoComplete="new-password" /></label>}
      <div className="button-row">
        <button className="primary-action" disabled={busy}>{editing ? mode === "password" ? "Reset password" : "Save permissions" : "Create user"}</button>
        {editing && <button type="button" className="secondary-action" onClick={() => { setEditing(undefined); setAccess("user"); }}>Cancel</button>}
      </div>
    </form>
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
    <h2>Staff users</h2>
    {!users.length && <p>No staff users yet.</p>}
    <ul>{users.map((user) => <li key={user._id}>
      {user.displayName} ({user.username}) · {user.staffAccess === "admin" ? "Admin" : "User"}{" "}
      <button type="button" className="secondary-action" disabled={busy} onClick={() => {
        setMode("access"); setAccess(user.staffAccess || "user"); setEditing(user);
      }}>Edit permissions</button>{" "}
      <button type="button" className="secondary-action" disabled={busy} onClick={() => { setMode("password"); setEditing(user); }}>Reset password</button>
    </li>)}</ul>
  </section>;
}
