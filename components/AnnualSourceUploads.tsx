"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Settings } from "lucide-react";
import { annualAchEntries, annualOwnerDisplayName, buildOwnerPaymentCheck, eligibleForAnnual1099, inspectAnnualCsv, type AnnualAchEntry, type AnnualImport, type ImportOwner } from "@/lib/reporting/annual-source-import";

const money = (value: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value / 100);

type LoadedFile = { name: string; result: AnnualImport };
type ReviewSummary = Record<string, number | string>;
type Source = "ach" | "guesty";
export type AnnualPaymentSource = {
  year: string;
  account: string;
  entries: Record<string, AnnualAchEntry[]>;
  waivers: Record<string, number>;
};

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
  const browserFile = await annualPreviewStorage<File>(browserKey).catch(() => undefined);
  if (!browserFile && response && response.status !== 404) throw new Error("The saved file could not be loaded.");
  return browserFile;
}

export function AnnualSourceUploads({ year, ownerId, account, uploadTarget, paymentTarget, totalsTarget, owners, includeArchived, reviews, onProcess, processing, processed, progress, onPaymentSource }: {
  year: string; ownerId: string; account: string; owners: ImportOwner[]; reviews?: Record<string, { summary: ReviewSummary }>;
  includeArchived: boolean;
  uploadTarget: HTMLDivElement | null;
  paymentTarget: HTMLDivElement | null;
  totalsTarget: HTMLDivElement | null;
  onPaymentSource: (source: AnnualPaymentSource) => void;
  onProcess: () => void; processing: boolean; processed: boolean; progress?: ReactNode;
}) {
  const [ach, setAch] = useState<LoadedFile>();
  const [guesty, setGuesty] = useState<LoadedFile>();
  const [errors, setErrors] = useState({ ach: "", guesty: "" });
  const [restored, setRestored] = useState(false);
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

  useEffect(() => {
    if (ach) onPaymentSource({ account, year, entries: ach.result.achEntries, waivers });
  }, [account, ach, onPaymentSource, waivers, year]);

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
  const ready = Boolean(ach && guesty && owners.length);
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
    try {
      if (!/\.csv$/i.test(file.name)) throw new Error("Choose the CSV export for this comparison.");
      if (file.size > 10_000_000) throw new Error("Choose a CSV smaller than 10 MB.");
      const result = inspectAnnualCsv(await file.text(), kind, year, owners, new Date(), true);
      store({ name: file.name, result });
    } catch (error) {
      setErrors((old) => ({ ...old, [kind]: error instanceof Error ? error.message : "This export could not be read." }));
      return;
    }
    const [server, browser] = await Promise.allSettled([
      fetch(annualSourceUrl(year, kind), {
        method: "PUT", headers: { "Content-Type": "text/csv", "X-Annual-Source-Filename": encodeURIComponent(file.name) },
        body: file
      }).then((response) => {
        if (!response.ok) throw new Error("Server copy could not be saved.");
      }),
      annualPreviewStorage<File>(JSON.stringify([account, year, kind]), file)
    ]);
    if (server.status === "rejected") setErrors((old) => ({ ...old, [kind]: browser.status === "fulfilled"
      ? "The file is saved in this browser only. The server copy could not be saved."
      : "The file is loaded for this session. It could not be saved." }));
  }

  const visibleOwners = reportOwners.filter((owner) => !ownerId || owner._id === ownerId);
  const paymentChecks = processed && ach ? visibleOwners.map((owner) => ({
    id: owner._id,
    name: annualOwnerDisplayName(owner),
    directDeposit: reviews?.[owner._id]?.summary.directVrboDeposit,
    check: buildOwnerPaymentCheck(Number(year), reviews?.[owner._id]?.summary,
      annualAchEntries(owner.name, year, ach.result.achEntries[owner._id]), annualOwnerDisplayName(owner))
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
    <fieldset className="annual-upload-fields" aria-label="Annual report files" disabled={processing || !restored}>
      <div>
      <label>Guesty reservation report<input type="file" accept=".csv" onChange={(event) => void load("guesty", event.target.files?.[0])} /></label>
      {guesty && <small>{guesty.name}</small>}
      {errors.guesty && <p role="alert">{errors.guesty}</p>}
      </div>
      <div>
      <label>ACH payouts and drafts<input type="file" accept=".csv" onChange={(event) => void load("ach", event.target.files?.[0])} /></label>
      {ach && <small>{ach.name}</small>}
      {errors.ach && <p role="alert">{errors.ach}</p>}
      </div>
    </fieldset>
    <div className="tax-generate-controls tax-generate-swap">
      <button type="button" className="primary-action" data-swapped={showProgress}
        disabled={showProgress || processing || !restored || !ready} onClick={onProcess}>Generate</button>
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
    {processed && ach && !ownerId && <details className="annual-payment-review">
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
    {processed && ach && guesty && totalsTarget && createPortal(<details open className="editor-panel compact" aria-label="Statement and ACH totals">
      <summary><strong>Statement and ACH amounts</strong></summary>
      {visibleOwners.map((owner) => {
        const summary = reviews?.[owner._id]?.summary;
        const firstMonth = Number(summary?.firstStatementMonth ?? 1);
        const lastMonth = Number(summary?.lastStatementMonth ?? 12);
        const entries = [...annualAchEntries(owner.name, year, ach.result.achEntries[owner._id])].sort((a, b) => a.timestamp - b.timestamp);
        const processedEntries = entries.filter((entry) => !entry.pending && entry.timestamp >= new Date(Number(year), firstMonth, 1).getTime()
          && entry.timestamp < new Date(Number(year), lastMonth + 1, 1).getTime()
          && entry.timestamp < new Date(Number(year) + 1, 0, 1).getTime());
        const processedNet = processedEntries.reduce((sum, entry) => sum + (entry.kind === "draft" ? -entry.amount : entry.amount), 0);
        const monthAmounts = Array.from({ length: 12 }, (_, month) => summary?.[`statementMonth${month + 1}`]);
        const fullYear = typeof summary?.ownerPayout === "number" ? Math.round(summary.ownerPayout * 100) : null;
        const closedMonths = monthAmounts.slice(firstMonth - 1, Math.min(11, lastMonth));
        const closed = closedMonths.every((amount) => typeof amount === "number")
          ? closedMonths.reduce<number>((sum, amount) => sum + Math.round(Number(amount) * 100), 0) : null;
        const difference = closed !== null && processedEntries.length ? processedNet - closed : null;
        const decemberAmount = lastMonth === 12 ? monthAmounts[11] : 0;
        const annualRounding = fullYear !== null && closed !== null && typeof decemberAmount === "number"
          ? fullYear - closed - Math.round(decemberAmount * 100) : null;
        return <div key={owner._id} className="table-wrap"><table>
          {!ownerId && <caption>{annualOwnerDisplayName(owner)}</caption>}
          <thead><tr><th>Statement date</th><th>Statement amount</th><th>ACH processed</th><th>Date</th><th>Match</th><th>Difference</th></tr></thead>
          <tbody>{Array.from({ length: 12 }, (_, month) => {
            if (month + 1 < firstMonth || month + 1 > lastMonth) return null;
            const due = new Date(Number(year), month + 1, 5);
            const monthEntries = entries.filter((entry) => {
              const date = new Date(entry.timestamp);
              return date.getFullYear() === due.getFullYear() && date.getMonth() === due.getMonth();
            });
            const expected = monthAmounts[month];
            const net = monthEntries.reduce((sum, entry) => sum + (entry.kind === "draft" ? -entry.amount : entry.amount), 0);
            const pending = monthEntries.some((entry) => entry.pending) ||
              (!monthEntries.length && month === 11 && typeof expected === "number" && expected !== 0);
            const delta = !pending && typeof expected === "number" && (monthEntries.length || expected !== 0)
              ? net - Math.round(expected * 100) : null;
            return <tr key={month}>
              <td>{new Date(Number(year), month + 1, 0).toLocaleDateString("en-US")}</td>
              <td>{typeof expected === "number" ? money(Math.round(expected * 100)) : "Unavailable"}</td>
              <td>{monthEntries.length ? monthEntries.map((entry, index) => <div key={index}>
                {money(entry.amount)} {entry.kind}
              </div>) : "—"}</td>
              <td>{monthEntries.length ? monthEntries.map((entry, index) => <div key={index}>
                {entry.date}
              </div>) : "—"}</td>
              <td>{pending ? "Pending" : <PaymentMatch difference={delta !== null && Math.abs(delta) <= 1 ? 0 : delta} />}</td>
              <td>{paymentDifference(delta !== null && Math.abs(delta) <= 1 ? 0 : delta)}</td>
            </tr>;
          })}</tbody>
          <tfoot>
            {closedMonths.length > 0 && <tr><th>{lastMonth < 12 ? "Managed period total" : "Through November"}</th>
              <td>{closed === null ? "Unavailable" : money(closed)}</td>
              <td>{processedEntries.length ? money(processedNet) : "—"}</td>
              <td>—</td><td><PaymentMatch difference={difference} /></td><td>{paymentDifference(difference)}</td>
            </tr>}
            {difference !== null && difference !== 0 && closed !== null && <>
              <tr><th>ACH reconciliation adjustment</th>
                <td>{difference > 0 ? "+" : ""}{money(difference)}</td>
                <td>—</td><td colSpan={3}>Reconciliation only</td>
              </tr>
              <tr><th>Reconciled through November</th>
                <td>{money(closed + difference)}</td><td>{money(processedNet)}</td><td colSpan={3}>Matches ACH</td>
              </tr>
            </>}
            {annualRounding !== null && annualRounding !== 0 && <tr>
              <th>{Math.abs(annualRounding) <= 6 ? "Annual rounding adjustment" : "Annual statement difference"}</th>
              <td>{annualRounding > 0 ? "+" : ""}{money(annualRounding)}</td><td>—</td><td colSpan={3}>Statement only</td>
            </tr>}
            <tr><th>Full-year statement total</th>
              <td>{fullYear === null ? "Unavailable" : money(fullYear)}</td>
              <td>—</td><td colSpan={3}>Portal statement total</td>
            </tr>
          </tfoot>
        </table></div>;
      })}
    </details>, totalsTarget)}
  </>;
}

function PaymentMatch({ difference }: { difference: number | null }) {
  if (difference === null) return "—";
  const matches = difference === 0;
  return <span className={`annual-payment-label ${matches ? "matched" : "review"}`}
    role="img" aria-label={matches ? "Matches" : "Does not match"}>{matches ? "✓" : "✗"}</span>;
}

function paymentDifference(difference: number | null) {
  return difference ? <span className={`annual-payment-label ${difference > 0 ? "review" : "matched"}`}>
    {difference > 0 ? "Overpaid" : "Underpaid"} {money(Math.abs(difference))}
  </span> : "—";
}

function OwnerPaymentCheck({ owner, check, waived = false, children }: { owner: string; check: ReturnType<typeof buildOwnerPaymentCheck>; waived?: boolean; children?: ReactNode }) {
  const { annual, december, decemberPending, difference, firstMonth, lastMonth, months, processedNet } = check;
  const label = difference === null ? "Payment check unavailable" : difference === 0 ? "✓ ACH matches"
    : check.reconciled ? "✓ ACH reconciled"
      : waived ? `✓ Overpayment waived ${money(difference)}`
      : difference > 0 ? `Overpaid ${money(difference)}` : `Amount due to owner ${money(-difference)}`;
  return <details className="annual-payment-check">
    <summary className={`annual-payment-label ${waived || check.reconciled || (difference !== null && difference <= 0) ? "matched" : "review"}`}>{owner} · {label}</summary>
    <p>Portal payout {typeof annual === "number" ? money(Math.round(annual * 100)) : "—"} · ACH processed net {money(processedNet)}</p>
    {decemberPending && typeof december === "number" && december !== 0 && <p>December pending {money(Math.round(december * 100))}</p>}
    {check.decemberCredit > 0
      ? <p>Adjustment/Credit (ACH already paid) {money(check.decemberCredit)} · December payout remaining {money(Math.round(Number(december) * 100) - check.decemberCredit)}</p>
      : check.reconciled && difference !== null && <p>Approved ACH reconciliation adjustment {money(difference)}</p>}
    <ul>{months.filter(({ statement, net }, index) => index + 1 >= firstMonth && index + 1 <= lastMonth && (index !== 11 || !decemberPending) &&
      typeof statement === "number" && Math.round(statement * 100) !== net).map(({ label, statement, net, transactions, landscaping }) =>
      <li key={label}>{label} · Statement {money(Math.round(Number(statement) * 100))} · {
        transactions.some((entry) => !entry.pending)
          ? `ACH ${money(net)} (${transactions.filter((entry) => !entry.pending).map((entry) => entry.date).join(", ")})`
          : "No completed ACH"
      }{landscaping ? ` · ${money(landscaping)} landscaping on archived statement accounts for this difference` : ""}</li>)}</ul>
    {children}
  </details>;
}
