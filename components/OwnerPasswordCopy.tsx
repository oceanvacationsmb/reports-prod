"use client";

import { useEffect, useState } from "react";

type Login = { id: string; email?: string; username?: string; hasCopy?: boolean; password: string | null };

export function OwnerPasswordCopy({ ownerId }: { ownerId: string }) {
  const [logins, setLogins] = useState<Login[]>();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const url = `/api/owner-password-copy?ownerId=${encodeURIComponent(ownerId)}`;

  useEffect(() => {
    const controller = new AbortController();
    fetch(url, { cache: "no-store", signal: controller.signal }).then(async (response) => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      if (!controller.signal.aborted) setLogins(result.logins);
    }).catch((error) => {
      if (!controller.signal.aborted) setStatus(error.message || "Could not load owner logins.");
    });
    return () => controller.abort();
  }, [url]);

  async function save(login: Login) {
    const password = drafts[login.id];
    if (!password) return;
    setBusy(true);
    setStatus("");
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ loginId: login.id, password })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setLogins((items) => items?.map((item) => item.id === login.id ? { ...item, hasCopy: true, password: null } : item));
      setDrafts((items) => ({ ...items, [login.id]: "" }));
      setStatus("Current password saved for administrator access.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not save the password.");
    } finally {
      setBusy(false);
    }
  }

  async function reveal(login: Login) {
    if (login.password) {
      setLogins((items) => items?.map((item) => item.id === login.id ? { ...item, password: null } : item));
      return;
    }
    setBusy(true);
    setStatus("");
    try {
      const response = await fetch(`${url}&reveal=${encodeURIComponent(login.id)}`, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      const revealed = (result.logins as Login[]).find((item) => item.id === login.id)?.password;
      setLogins((items) => items?.map((item) => item.id === login.id
        ? { ...item, password: revealed || null, hasCopy: Boolean(revealed) } : item));
      if (!revealed) setStatus("The saved copy no longer matches this login.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not reveal the saved password.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <fieldset className="owner-current-logins">
      <legend>Current owner login</legend>
      {logins?.length === 0 && <p>No portal login is linked to this owner.</p>}
      {logins?.map((login) => <div key={login.id}>
        <strong>{login.email || login.username}</strong>
        {login.username && login.email && login.username !== login.email && <small>Username {login.username}</small>}
        {login.hasCopy ? <>
          <button type="button" className="secondary-action small" disabled={busy} onClick={() => void reveal(login)}>
            {login.password ? "Hide saved password" : "Show saved password"}
          </button>
          {login.password && <p>Current password <code>{login.password}</code></p>}
        </> : <>
          <label>Current password<input type="password" autoComplete="off" spellCheck={false}
            value={drafts[login.id] || ""} onChange={(event) => setDrafts((items) => ({ ...items, [login.id]: event.target.value }))} /></label>
          <button type="button" className="secondary-action small" disabled={busy || !drafts[login.id]}
            onClick={() => void save(login)}>Save current password</button>
        </>}
      </div>)}
      {status && <p role="status">{status}</p>}
    </fieldset>
  );
}
