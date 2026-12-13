"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Settings } from "lucide-react";
import { annualAchEntries, annualOwnerDisplayName, buildOwnerPaymentCheck, eligibleForAnnual1099, inspectAnnualCsv, type AnnualImport, type ImportOwner } from "@/lib/reporting/annual-source-import";

const money = (value: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value / 100);

type LoadedFile = { name: string; result: AnnualImport };
type ReviewSummary = Record<string, number | string>;
type Source = "ach" | "guesty";

export async function annualPreviewStorage<T>(key: string, value?: T): Promise<T | undefined> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("annual-report-uploads", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("files");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction("files", value === undefined ? "readonly" : "readwrite");
      const store = transaction.objectStore("files");
      const request = value === undefined ? store.get(key) : store.put(value, key);
      transaction.oncomplete = () => resolve(value ?? request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

function annualSourceUrl(year: string, kind: Source) {
  return `/api/annual-source-files?${new URLSearchParams({ year, kind })}`;
}

export async function loadAnnualSourceFile(account: string, year: string, kind: Source) {
  const browserKey = JSON.stringify([account, year, kind]);
  const response = await fetch(annualSourceUrl(year, kind), { cache: "no-store" }).catch(() => null);
  if (response?.ok) {
    const name = decodeURIComponent(response.headers.get("x-annual-source-filename") || `${kind}.csv`);
    return new File([await response.blob()], name, { type: "text/csv" });
  }
  // ACH reconciliation must use the same source as the server-rendered owner copy.
  if (kind === "ach") {
    if (response?.status === 404) return undefined;
    throw new Error("The server ACH file could not be loaded.");
  }
  const browserFile = await annualPreviewStorage<File>(browserKey).catch(() => undefined);
  if (!browserFile && response && response.status !== 404) throw new Error("The saved file could not be loaded.");
  return browserFile;
}

export function AnnualSourceUploads({ year, ownerId, account, uploadTarget, paymentTarget, totalsTarget, owners, includeArchived, reviews, onProcess, processing, processed, progress }: {
  year: string; ownerId: string; account: string; owners: ImportOwner[]; reviews?: Record<string, { summary: ReviewSummary; achLedger?: import("@/lib/reporting/annual-source-import").AnnualAchEntry[] }>;
  includeArchived: boolean;
  uploadTarget: HTMLDivElement | null;
  paymentTarget: HTMLDivElement | null;
  totalsTarget: HTMLDivElement | null;
  onProcess: () => void; processing: boolean; processed: boolean; progress?: ReactNode;
}) {
  const [ach, setAch] = useState<LoadedFile>();
  const [guesty, setGuesty] = useState<LoadedFile>();
  const [errors, setErrors] = useState({ ach: "", guesty: "" });
  const [restored, setRestored] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [waivers, setWaivers] = useState<Record<string, number>>({});
  const [waiverMessage, setWaiverMessage] = useState("");
  const waiverKey = JSON.stringify([account, year, "ach-waivers"]);
  const uploadDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    let active = true;
    void annualPreviewStorage<Record<string, number>>(waiverKey).then((saved) => {
      if (active && saved) setWaivers(saved);
    }).catch(() => {});
    return () => { active = false; };
  }, [waiverKey]);

  async function saveWaiver(id: string, difference: number) {
    const next = { ...waivers };
    if (next[id] === difference) delete next[id];
    else next[id] = difference;
    try {
      await annualPreviewStorage(waiverKey, next);
      setWaivers(next);
      setWaiverMessage(next[id] ? "Overpayment waiver saved." : "Overpayment waiver removed.");
    } catch {
      setWaiverMessage("The waiver could not be saved.");
    }
  }
  const ranGeneration = useRef(false);
  const ownerList = useRef(owners);
  ownerList.current = owners;
  const ownersReady = owners.length > 0;
  const ready = Boolean(guesty && owners.length && !errors.ach);
  const showProgress = Boolean(progress && (processing || showDone));
  const reportOwners = owners.filter((owner) => eligibleForAnnual1099(owner.name) && (includeArchived || !owner.archived));
  const missingArchived = reportOwners.some((owner) => owner.archived && !reviews?.[owner._id]);
  const failures = processed ? reportOwners.filter((owner) => reviews?.[owner._id] &&
    typeof reviews?.[owner._id]?.summary.ownerPayout !== "number").length : 0;

  useEffect(() => {
    if (processing) ranGeneration.current = true;
    if (!processed) {
      setShowDone(false);
      return;
    }
    if (!ranGeneration.current) return;
    ranGeneration.current = false;
    if (failures) return;
    setShowDone(true);
    const timer = window.setTimeout(() => {
      setShowDone(false);
      uploadDialog.current?.close();
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [processed, processing, failures]);

  useEffect(() => {
    if (!ownersReady) return;
    let active = true;
    async function restore() {
      await Promise.all((["ach", "guesty"] as const).map(async (kind) => {
        try {
          const file = await loadAnnualSourceFile(account, year, kind);
          if (!file || !active) return;
          const result = inspectAnnualCsv(await file.text(), kind, year, ownerList.current, new Date(), true);
          if (active) (kind === "ach" ? setAch : setGuesty)({ name: file.name, result });
        } catch {
          if (active) setErrors((old) => ({ ...old, [kind]: "The saved file could not be restored." }));
        }
      }));
      if (active) setRestored(true);
    }
    void restore();
    return () => { active = false; };
  }, [account, year, ownersReady]);

  async function load(kind: Source, file?: File) {
    const store = kind === "ach" ? setAch : setGuesty;
    setErrors((old) => ({ ...old, [kind]: "" }));
    if (!file) return;
    setUploading(true);
    let result: ReturnType<typeof inspectAnnualCsv>;
    try {
      if (!/\.csv$/i.test(file.name)) throw new Error("Choose the CSV export for this comparison.");
      if (file.size > 10_000_000) throw new Error("Choose a CSV smaller than 10 MB.");
      result = inspectAnnualCsv(await file.text(), kind, year, owners, new Date(), true);
    } catch (error) {
      setUploading(false);
      setErrors((old) => ({ ...old, [kind]: error instanceof Error ? error.message : "This export could not be read." }));
      return;
    }
    try {
      const response = await fetch(annualSourceUrl(year, kind), {
        method: "PUT", headers: { "Content-Type": "text/csv", "X-Annual-Source-Filename": encodeURIComponent(file.name) },
        body: file
      });
      if (!response.ok) throw new Error("Upload failed");
      store({ name: file.name, result });
      if (kind === "guesty") void annualPreviewStorage<File>(JSON.stringify([account, year, kind]), file).catch(() => {});
      if (kind === "ach" && processed) onProcess();
    } catch {
      setErrors((old) => ({ ...old, [kind]: "Upload failed. The previous report source is still selected." }));
    } finally {
      setUploading(false);
    }
  }

  const visibleOwners = reportOwners.filter((owner) => !ownerId || owner._id === ownerId);
  const entriesFor = (owner: ImportOwner) => reviews?.[owner._id]?.achLedger ??
    (ach ? annualAchEntries(owner.name, year, ach.result.achEntries[owner._id]) : []);
  const hasAch = !!ach || reportOwners.some(owner => entriesFor(owner).length > 0);
  const paymentChecks = processed && hasAch ? visibleOwners.map((owner) => ({
    id: owner._id,
    name: annualOwnerDisplayName(owner),
    directDeposit: reviews?.[owner._id]?.summary.directVrboDeposit,
    check: buildOwnerPaymentCheck(Number(year), reviews?.[owner._id]?.summary,
      entriesFor(owner), annualOwnerDisplayName(owner))
  })) : [];
  const overpaid = paymentChecks.filter(({ id, check }) => !check.reconciled && check.difference !== null && check.difference > 0 && waivers[id] !== check.difference);
  const underpaid = paymentChecks.filter(({ check }) => !check.reconciled && check.difference !== null && check.difference < 0);
  const otherChecks = paymentChecks.filter(({ id, check }) => check.reconciled || check.difference === null || check.difference === 0 || waivers[id] === check.difference);
  return <>
    {uploadTarget && createPortal(<>
    <button type="button" className="secondary-action" aria-label="Report files" title="Report files" aria-haspopup="dialog" onClick={() => uploadDialog.current?.showModal()}>
      <Settings size={16} aria-hidden="true" />
    </button>
    <dialog ref={uploadDialog} className="annual-files-dialog editor-panel" aria-labelledby="annual-files-title">
    <h2 id="annual-files-title">Report files</h2>
    {failures > 0 && <p role="alert">{failures} owner statement(s) could not load. Try Generate again.</p>}
    <fieldset className="annual-upload-fields" aria-label="Annual report files" disabled={uploading || processing || !restored}>
      <div>
      <label>Guesty reservation report<input type="file" accept=".csv" onChange={(event) => void load("guesty", event.target.files?.[0])} /></label>
      {guesty && <small>{guesty.name}</small>}
      {errors.guesty && <p role="alert">{errors.guesty}</p>}
      </div>
      <div>
      <label>ACH payouts and drafts (optional for recorded payments)<input type="file" accept=".csv" onChange={(event) => void load("ach", event.target.files?.[0])} /></label>
      {ach && <small>{ach.name}</small>}
      {errors.ach && <p role="alert">{errors.ach}</p>}
      </div>
    </fieldset>
    <div className="tax-generate-controls tax-generate-swap">
      <button type="button" className="primary-action" data-swapped={showProgress}
        disabled={uploading || showProgress || processing || !restored || !ready} onClick={onProcess}>Generate</button>
      {showProgress && progress}
    </div>
    <button type="button" className="secondary-action" onClick={() => uploadDialog.current?.close()}>Close</button>
    </dialog>
    </>, uploadTarget)}
    {paymentTarget && createPortal(<>
    {processed && (failures ? <p role="alert" className="annual-payment-label review">{failures} owner statement(s) could not load.</p>
      : missingArchived && !ownerId ? <p role="status">Use Generate to load all archived statements.</p> : null)}
    {ownerId && paymentChecks.map(({ id, name, check, directDeposit }) => <div key={id}
      className={`annual-payment-group annual-selected-payment ${!check.reconciled && check.difference !== null && check.difference > 0 && waivers[id] !== check.difference ? "overpaid" : "underpaid"}`}>
      <OwnerPaymentCheck owner={name} check={check} waived={waivers[id] === check.difference}>
      {!check.reconciled && typeof check.difference === "number" && check.difference > 0 && <button type="button" className="secondary-action"
        onClick={() => void saveWaiver(id, Number(check.difference))}>
        {waivers[id] === check.difference ? "Undo waiver" : `Waive ${money(check.difference)}`}
      </button>}
      {waiverMessage && <p role="status">{waiverMessage}</p>}
      {typeof directDeposit === "number" && check.difference !== null && <dl className="annual-shared-charges">
        <div><dt>Net ACH received</dt><dd>{money(check.processedNet)}</dd></div>
        <div><dt>Vrbo direct deposit received</dt><dd>{money(Math.round(directDeposit * 100))}</dd></div>
        <div><dt>Total received</dt><dd>{money(check.processedNet + Math.round(directDeposit * 100))}</dd></div>
      </dl>}
      </OwnerPaymentCheck>
    </div>)}
    {processed && hasAch && !ownerId && <details className="annual-payment-review">
      <summary>Review Underpay/Over Pay <ChevronDown size={18} aria-hidden="true" /></summary>
      <div className="annual-payment-columns">
        <section className="annual-payment-group overpaid">
          <h3>Overpaid</h3>
          {overpaid.length ? overpaid.map(({ id, name, check }) => <OwnerPaymentCheck key={id} owner={name} check={check} />)
            : <p>No overpayments</p>}
        </section>
        <section className="annual-payment-group underpaid">
          <h3>Underpaid</h3>
          {underpaid.length ? underpaid.map(({ id, name, check }) => <OwnerPaymentCheck key={id} owner={name} check={check} />)
            : <p>No underpayments</p>}
        </section>
      </div>
      {otherChecks.length > 0 && <div className="annual-payment-checks">
        {otherChecks.map(({ id, name, check }) => <OwnerPaymentCheck key={id} owner={name} check={check} waived={waivers[id] === check.difference} />)}
      </div>}
    </details>}
    </>, paymentTarget)}
    {processed && hasAch && totalsTarget && createPortal(<details open className="editor-panel compact" aria-label="ACH transactions">
      <summary><strong>ACH transactions</strong></summary>
      {visibleOwners.map((owner) => {
        const summary = reviews?.[owner._id]?.summary;
        const entries = entriesFor(owner);
        const check = buildOwnerPaymentCheck(Number(year), summary, entries, owner.name);
        const transactions = check.months.slice(check.firstMonth - 1, check.lastMonth).flatMap((month) => month.transactions)
          .sort((a, b) => Number(a.pending) - Number(b.pending) || a.timestamp - b.timestamp);
        return <div key={owner._id} className="table-wrap"><table>
          {!ownerId && <caption>{annualOwnerDisplayName(owner)}</caption>}
          <thead><tr><th>Date</th><th>Transaction</th><th>Amount</th><th>Status</th></tr></thead>
          <tbody>{transactions.map((entry, index) => <tr key={index}>
            <td>{entry.date}</td><td>{entry.kind === "draft" ? "Draft" : "Payout"}</td>
            <td>{money(entry.kind === "draft" ? -entry.amount : entry.amount)}</td><td>{entry.pending ? "Pending" : "Processed"}</td>
          </tr>)}</tbody>
          <tfoot><tr><th colSpan={2}>Net ACH received</th><td>{money(check.processedNet)}</td><td>Processed only</td></tr></tfoot>
        </table></div>;
      })}
    </details>, totalsTarget)}
  </>;
}

function OwnerPaymentCheck({ owner, check, waived = false, children }: { owner: string; check: ReturnType<typeof buildOwnerPaymentCheck>; waived?: boolean; children?: ReactNode }) {
  const { annual, december, decemberPending, difference, firstMonth, lastMonth, months, processedNet } = check;
  const findings = months.flatMap(({ label, statement, net, transactions, landscaping }, index) => {
    if (index + 1 < firstMonth || index + 1 > lastMonth || typeof statement !== "number") return [];
    const expected = Math.round(statement * 100);
    const pending = transactions.filter((entry) => entry.pending);
    const pendingNet = pending.reduce((sum, entry) => sum + (entry.kind === "draft" ? -entry.amount : entry.amount), 0);
    const delta = net + pendingNet - expected;
    if (!delta && !pending.length) return [];
    if (index === 11 && decemberPending && !transactions.length) {
      return expected ? [`${label} · ${money(Math.abs(expected))} · No final ACH transaction recorded`] : [];
    }
    const reason = landscaping ? "Archived landscaping charge" : pending.length ? "Includes recorded pending ACH" :
      transactions.length ? "Processed ACH differs from the statement. Cause needs verification." : "No completed ACH located.";
    return [`${label} · ${delta ? `${money(Math.abs(delta))} ${delta > 0 ? "above" : "below"} statement` : "Matches including pending"} · ${reason}`];
  });
  const label = difference === null ? "Payment check unavailable" : difference === 0 ? "✓ ACH matches"
    : check.reconciled ? "✓ ACH reconciled"
      : waived ? `✓ Overpayment waived ${money(difference)}`
      : difference > 0 ? `Overpaid ${money(difference)}` : `Amount due to owner ${money(-difference)}`;
  return <details className="annual-payment-check">
    <summary className={`annual-payment-label ${waived || check.reconciled || (difference !== null && difference <= 0) ? "matched" : "review"}`}>{owner} · {label}</summary>
    <p>Portal payout {typeof annual === "number" ? money(Math.round(annual * 100)) : "—"} · ACH processed net {money(processedNet)}</p>
    {decemberPending && typeof december === "number" && december !== 0 && <p>December pending {money(Math.round(december * 100))}</p>}
    {check.ownerCredit > 0
      ? <p>Prior-period owner credit {money(check.ownerCredit)}</p>
      : check.reconciled && difference !== null && <p>Approved ACH reconciliation adjustment {money(difference)}</p>}
    {findings.length > 0 && <ul aria-label="Monthly reconciliation findings">
      {findings.map((finding) => <li key={finding}>{finding}</li>)}
    </ul>}
    {children}
  </details>;
}
