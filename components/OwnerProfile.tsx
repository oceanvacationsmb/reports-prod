"use client";

import { useEffect, useState, type FormEvent } from "react";

type Profile = { email: string; phone: string; mailingAddress: string; einLast4: string };

export function OwnerProfile() {
  const [profile, setProfile] = useState<Profile>();
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState("");
  const [ein, setEin] = useState("");
  const [changePassword, setChangePassword] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/owner-portal/profile", { signal: controller.signal }).then(async (response) => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setProfile(result);
      setEmail(result.email);
    }).catch((err: Error) => {
      if (err.name !== "AbortError") setError(err.message);
    });
    return () => controller.abort();
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setStatus("");
    setError("");
    try {
      const response = await fetch("/api/owner-portal/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.fromEntries(new FormData(form)))
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setProfile((current) => current && { ...current, email: email.trim().toLowerCase(), einLast4: result.einLast4 || current.einLast4 });
      for (const input of form.querySelectorAll<HTMLInputElement>('input[type="password"]')) input.value = "";
      setEin("");
      setChangePassword(false);
      setStatus(result.managementEmailSent ? "Profile saved." : "Profile saved. Management was notified in the dashboard. Email delivery could not be verified.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save your profile.");
    } finally {
      setBusy(false);
    }
  }

  return <form className="editor-panel owner-portal-form" onSubmit={save}>
    <h2>Profile</h2>
    {error && <p className="message error" role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
    {profile && <fieldset disabled={busy}>
      <label>Email<input type="email" name="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required maxLength={254} /></label>
      <label>Phone Number<input type="tel" name="phone" autoComplete="tel" defaultValue={profile.phone} maxLength={40} /></label>
      <label>Mailing Address<textarea name="mailingAddress" autoComplete="street-address" defaultValue={profile.mailingAddress} rows={3} maxLength={500} /></label>
      <label>EIN{profile.einLast4 && ` (ending in ${profile.einLast4})`}<input name="ein" maxLength={10} value={ein} onChange={(event) => setEin(event.target.value)} placeholder="Leave blank to keep your saved tax ID" /></label>
      <button className="secondary-action" type="button" aria-expanded={changePassword}
        onClick={() => setChangePassword((current) => !current)}>{changePassword ? "Cancel Password Change" : "Change Password"}</button>
      {changePassword && <label>New Password<input name="password" type="password" autoComplete="new-password" minLength={10} required /></label>}
      {(changePassword || Boolean(ein.trim()) || email.trim().toLowerCase() !== profile.email) &&
        <label>Current Password<input name="currentPassword" type="password" autoComplete="current-password" required /></label>}
      <button className="primary-action" type="submit">{busy ? "Saving…" : "Save Profile"}</button>
    </fieldset>}
  </form>;
}
