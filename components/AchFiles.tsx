"use client";

import { useEffect, useRef, useState } from "react";
import { keyOf, periodKey, type Instruction, type Review } from "@/lib/reporting/ach-records";
import { bankFields, bankFile, hold, maxBytes, parseRecipients, recipientTemplate, type Recipient, type Separator } from "@/lib/reporting/ach-files";

const money = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

function download(text: string, name: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

export function AchFiles({ review, close }: { review: Review; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [recipients, setRecipients] = useState(new Map<string, Recipient>());
  const [keys, setKeys] = useState<string[]>([]);
  const [kind, setKind] = useState<Instruction["kind"]>("draft");
  const [separator, setSeparator] = useState<Separator>(",");
  const [header, setHeader] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const period = periodKey(review.year, review.month);
  const lines = review.lines.filter(line => line.kind === kind);
  const selected = lines.filter(line => keys.includes(keyOf(line)));
  const total = selected.reduce((sum, line) => sum + line.amount, 0);
  useEffect(() => { dialog.current?.showModal(); }, []);

  async function load(file: File) {
    setRecipients(new Map()); setKeys([]); setMessage(""); setError(""); setBusy(true);
    try {
      if (file.size > maxBytes) throw new Error("Choose a CSV file up to 3 MB.");
      const data = parseRecipients(await file.text());
      setRecipients(data);
      setMessage(data.size + " recipients loaded. Check the matches below.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to read the template.");
    } finally { setBusy(false); }
  }

  async function prepare() {
    setError(""); setMessage(""); setBusy(true);
    try {
      // Only send report filters. Account and routing numbers stay on this device.
      const response = await fetch("/api/reports", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reportKey: "summary", summaryView: "ach", month: review.month, year: review.year })
      });
      const latest: Review | undefined = response.ok ? (await response.json()).report?.achReview : undefined;
      if (!latest || latest.year !== review.year || latest.month !== review.month) throw new Error("Unable to verify current ACH instructions. Refresh and retry.");
      const file = bankFile(latest, selected, recipients, kind, separator, header);
      download(file, "ACH-" + kind + "s-" + period + (separator === "," ? ".csv" : ".txt"));
      setMessage("Prepared " + selected.length + " " + kind + "(s) for " + money(total) + ". Check for duplicates before importing at the bank.");
      setKeys([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to prepare the bank file.");
    } finally { setBusy(false); }
  }

  return <dialog className="annual-files-dialog editor-panel ach-files" ref={dialog} aria-labelledby="ach-files-heading"
    onCancel={event => { if (busy) event.preventDefault(); }} onClose={close}>
    <div className="closeout-heading">
      <h2 id="ach-files-heading">ACH bank files · {period}</h2>
      <button type="button" className="secondary-action" disabled={busy} onClick={close}>Close</button>
    </div>
    <p>Fill the last five columns of the template. Use Checking or Savings and keep account, ID and routing columns as text to preserve leading zeros. Leave unused rows blank.</p>
    <fieldset disabled={busy}>
      <div className="inline-actions">
        <button type="button" className="secondary-action" onClick={() => {
          try { download(recipientTemplate(review.lines), "ACH-recipients-" + period + ".csv"); }
          catch { setError("Check owner names for unsupported characters."); }
        }}>Download recipient template</button>
        <label>Upload completed CSV<input type="file" accept=".csv,text/csv" onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void load(file);
        }} /></label>
      </div>
      <p>Reuse the completed file each month. Bank details stay in this window until you close it. Protect downloaded files.</p>
      <div className="inline-actions">
        <label>Batch<select value={kind} onChange={e => {
          setKind(e.target.value as Instruction["kind"]); setKeys([]); setError(""); setMessage("");
        }}>
          <option value="draft">Drafts (DR)</option><option value="payout">Payouts (CR)</option>
        </select></label>
        <label>Delimiter<select value={separator} onChange={e => setSeparator(e.target.value as Separator)}>
          <option value=",">Comma</option><option value={"\t"}>Tab</option><option value="|">Pipe</option>
        </select></label>
        <label><input type="checkbox" checked={header} onChange={e => setHeader(e.target.checked)} /> Include header</label>
      </div>
      {period === "2026-12" && <p role="alert">Verify Yen and GTI with the bank. Earlier December amounts differed.</p>}
      {lines.length ? <div className="table-wrap"><table>
        <thead><tr><th>Owner / split</th><th>Recipient / account</th><th>Amount</th></tr></thead>
        <tbody>{lines.map(line => {
          const key = keyOf(line);
          const r = recipients.get(key);
          const reason = hold(line, r);
          return <tr key={key}><td><label><input type="checkbox" disabled={!!reason} checked={keys.includes(key)}
            onChange={e => setKeys(e.target.checked ? [...keys, key] : keys.filter(k => k !== key))} />
            {" "}{line.name} {line.account}</label></td>
            <td>{reason || (r && <>{r.name} · {r.type} ••••{r.account.slice(-4)}</>)}</td>
            <td>{money(line.amount)}</td></tr>;
        })}</tbody>
      </table></div> : <p>No {kind}s this month.</p>}
      <p><strong>{selected.length} of {lines.length} selected · {money(total)}</strong></p>
      <p>File columns in order — {bankFields.join(", ")}. The bank format is unverified. Use Import Recipients → Delimited and verify mappings, holds, amounts and totals before approving anything.</p>
      <p>Downloading does not send money or record payments.</p>
      <button className="primary-action" type="button" disabled={!selected.length} onClick={() => void prepare()}>
        Download {kind === "draft" ? "drafts" : "payouts"}
      </button>
    </fieldset>
    {error && <p role="alert" className="message error">{error}</p>}
    <p role="status">{busy ? "Checking file and instructions…" : message}</p>
  </dialog>;
}
