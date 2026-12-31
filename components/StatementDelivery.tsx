"use client";

import { easternInput, easternInstant, easternLabel } from "@/lib/statement-time";
import { greetOwner } from "@/lib/report-email";
import { useEffect, useState } from "react";

type Template = { subject: string; message: string };
type Recipient = {
  scheduledAt?: string; greetingName?: string; digest?: string; ownerId: string; name: string; email: string; version: number; status: string; sentAt?: string; previouslyPrepared: boolean;
  attempts: { status: string; at: string; to: string; error?: string }[];
};
type Preview = { testInbox: string; configured: boolean; live: boolean; template: Template; recipients: Recipient[] };

async function deliveryRequest<T>(url: string, body?: object): Promise<T> {
  const response = await fetch(url, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined);
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || "Statement delivery request failed.");
  return payload as T;
}

export function StatementDelivery({ year, month, ownerId, onClose }: {
  year: number; month: number; ownerId?: string; onClose: () => void;
}) {
  const [preview, setPreview] = useState<Preview>();
  const [template, setTemplate] = useState<Template>({ subject: "", message: "" });
  const [selected, setSelected] = useState<string[]>(ownerId ? [ownerId] : []);
  const [confirmation, setConfirmation] = useState<{ recipients: Recipient[]; resend: boolean }>();
  const [scheduling, setScheduling] = useState(false);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const instant = easternInstant(date + "T" + time);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState(false);
  const [message, setMessage] = useState("");
  const url = `/api/statement-delivery?year=${year}&month=${month}`;
  const period = new Date(year, month - 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
  const transferDate = new Date(year, month, 5).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });

  useEffect(() => {
    let active = true;
    deliveryRequest<Preview>(url).then((data) => {
      if (!active) return;
      setPreview(data);
      setTemplate(data.template);
    }).catch((error: Error) => { if (active) setMessage(error.message); });
    return () => { active = false; };
  }, [url]);

  const recipients = preview?.recipients || [];
  const visible = ownerId ? recipients.filter((recipient) => recipient.ownerId === ownerId) : recipients;
  const scheduled = visible.filter(row => row.status === "Scheduled");
  const eligible = visible.filter((recipient) => recipient.status === "Not Sent" || (recipient.status === "Failed" && !recipient.sentAt));
  const selectedEligible = eligible.filter((recipient) => selected.includes(recipient.ownerId));
  const failed = selectedEligible.filter((recipient) => recipient.status === "Failed");
  const excluded = visible.filter((recipient) => recipient.status === "Sent" || recipient.previouslyPrepared || recipient.sentAt);
  const missing = visible.filter((recipient) => recipient.status === "Missing Email Address");
  const sample = confirmation?.recipients[0] || visible.find((recipient) => selected.includes(recipient.ownerId)) || visible[0];
  const fill = (value: string) => value.replace(/\{(owner|period|transferDate)\}/g, (_, key) =>
    key === "owner" ? sample?.name || "Sample Owner" : key === "period" ? period : transferDate);
  const templateReady = Boolean(template.subject.trim() && template.message.trim());
  const sendingEnabled = templateReady && preview?.configured && preview.live && !busy;

  const testOwner = selected.length === 1 ? visible.find(entry => entry.ownerId === selected[0]) : undefined;

  async function sendTest() {
    if (!testOwner || !preview?.configured || busy || !templateReady) return;
    if (!window.confirm(`Send ${testOwner.name}'s ${period} statement PDF and 24-hour admin link only to ${preview.testInbox}?`)) return;
    setBusy(true);
    setMessage("Preparing the test PDF and link…");
    try {
      const result = await deliveryRequest<{ to: string }>(url, { action: "test", year, month, ownerId: testOwner.ownerId, template });
      setMessage(`Test sent to ${result.to}. Owner delivery status is unchanged.`);
    } catch (error) {
      setMessage((error as Error).message || "Check the company inbox before retrying.");
    } finally {
      setBusy(false);
    }
  }

  async function review(batch: Recipient[], resend = false, auditOnly = false, scheduleAt?: Date) {
    if (busy || !batch.length) return;
    setBusy(true);
    const checked: Recipient[] = [];
    const issues: string[] = [];
    try {
      for (const recipient of batch) {
        setMessage("Checking " + recipient.name + " (" + (checked.length + issues.length + 1) + " of " + batch.length + ")");
        try {
          const { digest } = await deliveryRequest<{ digest: string }>(url, { action: "review", ownerId: recipient.ownerId, year, month });
          checked.push({ ...recipient, digest });
        } catch (error) {
          issues.push(recipient.name + " - " + (error as Error).message);
        }
      }
      setMessage(issues.length ? "Delivery on hold. " + issues.join(" | ") : checked.length + " monthly copies checked.");
      if (auditOnly || issues.length) return;
      if (!scheduleAt) {
        setConfirmation({ recipients: checked, resend });
        return;
      }
      setMessage("Saving schedule…");
      const result = await deliveryRequest<{ scheduled: number }>(url, {
        action: "schedule", year, month, template, at: scheduleAt.toISOString(),
        selected: checked.map(({ ownerId, version, digest, email }) => ({ ownerId, version, digest, email }))
      });
      setScheduling(false);
      setSelected([]);
      setMessage(`${result.scheduled} scheduled for ${easternLabel(scheduleAt)}. You can close this window.`);
      setPreview(await deliveryRequest<Preview>(url));
    } catch (error) {
      setMessage((error as Error).message + " Reopen email history to verify the schedule before retrying.");
    } finally { setBusy(false); }
  }

  async function cancelScheduled(recipient?: Recipient) {
    const batch = recipient ? [recipient] : scheduled;
    if (busy || !batch.length) return;
    const prompt = recipient
      ? `Cancel the scheduled statement for ${recipient.name} for ${period}?`
      : `Cancel all ${batch.length} scheduled statement emails for ${period}?\n\n${batch.map(row => row.name).join("\n")}\n\nEmails already sending or sent cannot be cancelled.`;
    if (!window.confirm(prompt)) return;
    setBusy(true);
    setMessage("Cancelling scheduled delivery…");
    try {
      // The server checks month, owner, status and version for each confirmed schedule.
      const results = await Promise.allSettled(batch.map(({ ownerId, version }) =>
        deliveryRequest(url, { action: "cancel", year, month, ownerId, version })));
      const unconfirmed = batch.filter((_, i) => results[i].status === "rejected");
      const refreshed = await deliveryRequest<Preview>(url);
      setPreview(refreshed);
      const remaining = refreshed.recipients.filter(row => row.status === "Scheduled").length;
      setMessage(unconfirmed.length
        ? `Cancelled ${batch.length - unconfirmed.length} of ${batch.length}. Check delivery status for ${unconfirmed.map(row => row.name).join(", ")}.`
        : recipient ? `Cancelled the scheduled email for ${recipient.name}.`
        : `Cancelled ${batch.length} scheduled emails for ${period}. ${remaining} still scheduled.`);
    } catch {
      setMessage("Could not refresh delivery status. Reopen Statement Email Delivery to check which schedules remain.");
    } finally { setBusy(false); }
  }

  async function sendConfirmed() {
    if (!confirmation || !sendingEnabled) return;
    const { recipients: batch, resend } = confirmation;
    setConfirmation(undefined);
    setBusy(true);
    let sent = 0;
    const failures: string[] = [];
    for (const recipient of batch) {
      setMessage(`Sending ${sent + failures.length + 1} of ${batch.length}…`);
      setPreview((current) => current && ({ ...current, recipients: current.recipients.map((row) =>
        row.ownerId === recipient.ownerId ? { ...row, status: "Sending" } : row) }));
      try {
        const result = await deliveryRequest<{ status: string; error?: string }>(url, {
          action: "send", digest: recipient.digest, ownerId: recipient.ownerId, version: recipient.version, resend, year, month, template
        });
        if (result.status === "Sent") sent += 1;
        else failures.push(`${recipient.name} — ${result.error || result.status}`);
      } catch (error) {
        failures.push(`${recipient.name} — ${(error as Error).message}`);
      }
    }
    try {
      const refreshed = await deliveryRequest<Preview>(url);
      setPreview(refreshed);
      setSelected(current => current.filter(id => refreshed.recipients.some(row =>
        row.ownerId === id && (row.status === "Not Sent" || (row.status === "Failed" && !row.sentAt)))));
      if (sent === batch.length) {
        onClose();
        return;
      }
      setMessage([`${sent} of ${batch.length} emails sent.`, ...failures].join("\n"));
    } catch {
      setMessage(`${sent} of ${batch.length} emails confirmed. Reopen Email History to refresh the remaining statuses.`);
    } finally {
      setBusy(false);
    }
  }

  async function saveTemplate() {
    setBusy(true);
    try {
      await deliveryRequest(url, { action: "template", template });
      setMessage("Email template saved.");
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Statement email delivery">
    <section className="editor-panel statement-delivery">
      <div className="inline-actions">
        <h2>Email statements · {period}</h2>
        <button type="button" className="secondary-action" disabled={busy} onClick={onClose}>Close</button>
      </div>
      {message && <p role="status" className="statement-delivery-message">{message}</p>}
      {!preview && !message && <p>Loading recipients…</p>}
      {preview && <>
        {!preview.configured && <p>Gmail OAuth is not configured. Preview and template editing are available.</p>}
        {preview.configured && !preview.live && <p>Gmail connected. Owner sending is disabled in this preview.</p>}
        {scheduling ? <section aria-label="Schedule automated email">
          <h3>Schedule Automated Email · {period}</h3>
          <p><strong>{selectedEligible.length} selected</strong> · {selectedEligible.map(row => row.name).join(", ")}</p>
          <div className="inline-actions">
            <label>Date<input type="date" disabled={busy} min={easternInput(new Date()).slice(0, 10)}
              value={date} onChange={event => setDate(event.target.value)} /></label>
            <label>Time (Eastern)<input type="time" disabled={busy} value={time} onChange={event => setTime(event.target.value)} /></label>
          </div>
          <p>{instant ? `Delivery starts ${easternLabel(instant)}.` : "Choose a date and time in Myrtle Beach, SC."}
            {" "}You can close the browser once scheduling is confirmed.</p>
          <p>If a statement or email address changes, that delivery will be held for review.</p>
          <div className="inline-actions">
            <button type="button" className="secondary-action" disabled={busy} onClick={() => setScheduling(false)}>Cancel</button>
            <button type="button" className="primary-action" disabled={!sendingEnabled || !selectedEligible.length || !instant}
              onClick={() => {
                if (!instant || instant.getTime() < Date.now() + 60000) return setMessage("Choose a time at least one minute from now.");
                void review(selectedEligible, false, false, instant);
              }}>Schedule Now</button>
          </div>
        </section> : <>
        <fieldset disabled={busy || Boolean(confirmation)}>
          <legend>Email template</legend>
          <label>Subject<input value={template.subject} maxLength={160} onChange={(event) => setTemplate({ ...template, subject: event.target.value })} /></label>
          <label>Message<textarea value={template.message} maxLength={5000} rows={6} onChange={(event) => setTemplate({ ...template, message: event.target.value })} /></label>
          <p>Fields: {"{firstName}"}, {"{owner}"}, {"{period}"}, {"{transferDate}"}</p>
          <div className="inline-actions">
            <button type="button" className="secondary-action" disabled={!templateReady} onClick={() => void saveTemplate()}>Save template</button>
            <button type="button" className="secondary-action" onClick={() => setHistory(!history)}>Email History</button>
          </div>
        </fieldset>
        {confirmation && <div>
          <strong>{fill(template.subject)}</strong>
          <p className="statement-delivery-message">{fill(greetOwner(template.message, sample?.name || "Sample Owner", sample?.greetingName))}</p>
        </div>}
        {!confirmation && <div className="inline-actions">
          <button type="button" className="secondary-action" disabled={busy || !testOwner || !preview.configured || !templateReady}
            onClick={() => void sendTest()}>Send Test to Myself</button>
          <span>{testOwner ? testOwner.name : "Select one owner"} · PDF and 24-hour admin link to {preview.testInbox} only</span>
        </div>}
        {!confirmation && <button type="button" className="secondary-action" disabled={busy || !visible.length}
          onClick={() => review(visible, false, true)}>Check monthly statements without sending</button>}
        {confirmation ? <section aria-label="Confirm statement emails">
          <h3>{confirmation.resend ? "Confirm resend" : "Confirm statement delivery"} · {period}</h3>
          <p>{confirmation.recipients.length} recipient(s): {confirmation.recipients.map((recipient) => recipient.name).join(", ")}</p>
          <p>Missing email: {missing.map((recipient) => recipient.name).join(", ") || "None"}</p>
          <p>Already sent or previously prepared: {excluded.map((recipient) => recipient.name).join(", ") || "None"}</p>
          <div className="inline-actions">
            <button type="button" className="secondary-action" onClick={() => setConfirmation(undefined)}>Cancel</button>
            <button type="button" className="primary-action" disabled={!sendingEnabled} onClick={() => void sendConfirmed()}>Confirm and send ({confirmation.recipients.length})</button>
          </div>
        </section> : <>
          {!ownerId && scheduled.length > 0 && <div className="inline-actions">
            <strong>{scheduled.length} scheduled for {period}</strong>
            <button type="button" className="secondary-action" disabled={busy}
              onClick={() => void cancelScheduled()}>Cancel All Scheduled Emails</button>
          </div>}
          {!ownerId && <div className="inline-actions">
            <button type="button" className="secondary-action" disabled={busy || selectedEligible.length === eligible.length}
              onClick={() => setSelected(eligible.map(row => row.ownerId))}>Select All</button>
            <button type="button" className="secondary-action" disabled={busy || !selected.length}
              onClick={() => setSelected([])}>Unselect All</button>
            <span aria-live="polite">{selectedEligible.length} of {eligible.length} eligible owners selected</span>
          </div>}
          <div className="inline-actions">
            <button type="button" className="primary-action" disabled={!sendingEnabled || !selectedEligible.length}
              onClick={() => review(selectedEligible)}>
              {ownerId ? "Email Individual Statement" : `Email Selected Statements (${selectedEligible.length})`}
            </button>
            <button type="button" className="secondary-action" disabled={!sendingEnabled || !selectedEligible.length}
              onClick={() => {
                setMessage("");
                setDate(easternInput(new Date()).slice(0, 10));
                setTime("");
                setScheduling(true);
              }}>Schedule Automated Email</button>
            {failed.length > 0 && <button type="button" className="secondary-action" disabled={!sendingEnabled}
              onClick={() => review(failed)}>Retry Selected Failed Emails ({failed.length})</button>}
          </div>
          <div className="table-wrap"><table>
            <thead><tr>{!ownerId && <th scope="col">Select</th>}<th scope="col">Owner</th><th scope="col">Email</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
            <tbody>{visible.map((recipient) => <tr key={recipient.ownerId}>
              {!ownerId && <td><input type="checkbox" aria-label={`Select ${recipient.name}`} disabled={busy || !eligible.includes(recipient)}
                checked={eligible.includes(recipient) && selected.includes(recipient.ownerId)} onChange={(event) => setSelected(event.target.checked ? [...selected, recipient.ownerId] : selected.filter((id) => id !== recipient.ownerId))} /></td>}
              <td>{recipient.name}</td><td>{recipient.email}</td><td>{recipient.status}
                {recipient.scheduledAt && <div>{easternLabel(recipient.scheduledAt)}</div>}
                {recipient.sentAt && <div>{new Date(recipient.sentAt).toLocaleString()}</div>}
                {history && recipient.attempts.map((attempt, index) => <div key={index}>
                  {new Date(attempt.at).toLocaleString()} · {attempt.status} · {attempt.to} {attempt.error || ""}
                </div>)}</td>
              <td>{recipient.status === "Scheduled" ? <button type="button" className="secondary-action" disabled={busy}
                onClick={() => void cancelScheduled(recipient)}>Cancel Schedule</button> : (eligible.includes(recipient) || (excluded.includes(recipient) && !["Missing Email Address", "Needs verification", "Sending"].includes(recipient.status))) &&
                <button type="button" className="secondary-action" disabled={!sendingEnabled}
                  onClick={() => review([recipient], !eligible.includes(recipient))}>
                  {eligible.includes(recipient) ? "Email" : "Resend"}
                </button>}</td>
            </tr>)}</tbody>
          </table></div>
        </>}
        </>}
      </>}
    </section>
  </div>;
}
