"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Download, ExternalLink, FileCheck2, RefreshCw, Save, X } from "lucide-react";
import type { ScPlan } from "@/lib/tax-forms/sc-online";
import { scLocationCodes } from "@/lib/tax-forms/sc-location-codes";

type Draft = { id: string; revision: number; plan: ScPlan; status: string; updatedAt: string; workbookHash: string };
const columns = [["street1", "Street 1"], ["street2", "Street 2"], ["unitType", "Unit type"], ["unit", "Unit"], ["city", "City"], ["zip", "ZIP"], ["municipalityCode", "Municipality code"]] as const;
const money = (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);

export function ScOnlineFiling({ month, year }: { month: number; year: number }) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null), [dirty, setDirty] = useState(false), [reviewed, setReviewed] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null), button = useRef<HTMLButtonElement>(null);
  const request = useCallback(async (method: string, body?: unknown) => {
    const response = await fetch(`/api/sc-online?month=${month}&year=${year}`, { method, cache: "no-store", ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Unable to prepare the SC draft.");
    return data.draft as Draft | null;
  }, [month, year]);
  useEffect(() => {
    if (!open) return;
    let active = true;
    dialog.current?.showModal(); setBusy(true); setError("");
    void request("GET").then(next => { if (active) { setDraft(next); setDirty(false); setReviewed(next?.status === "ready_for_supervised_test"); } })
      .catch(err => { if (active) setError((err as Error).message); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [open, request]);
  function close() {
    if (busy || (dirty && !window.confirm("Discard unsaved location changes?"))) return;
    setOpen(false); button.current?.focus();
  }
  async function act(prepare: boolean) {
    if (prepare && draft && !window.confirm("Prepare a new draft from the latest monthly report? The existing draft will stay in the server archive.")) return;
    setBusy(true); setError("");
    try {
      const next = await request(prepare ? "POST" : "PATCH", prepare ? { action: "prepare", month, year } : { id: draft!.id, revision: draft!.revision, locations: draft!.plan.locations, reviewed });
      setDraft(next); setDirty(false); setReviewed(next?.status === "ready_for_supervised_test");
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }
  return <>
    <button ref={button} type="button" className="secondary-action" onClick={() => setOpen(true)}><FileCheck2 size={18} />FILE SC ONLINE</button>
    {open && createPortal(<dialog ref={dialog} className="sc-filing-dialog" aria-labelledby="sc-filing-title" onCancel={event => { event.preventDefault(); close(); }}>
      <header className="filing-dialog-header"><h2 id="sc-filing-title">SC Filing · {year}-{String(month).padStart(2, "0")}</h2><button type="button" className="icon-button" disabled={busy} title="Close SC filing" aria-label="Close SC filing" onClick={close}><X size={20} /></button></header>
      <p className="sc-filing-state" role="status">{draft?.status === "ready_for_supervised_test" ? "Ready for supervised test. Not filed." : "Preparation only. Not filed."}</p>
      <div className="shared-task-tools">
        <button type="button" className="primary-action" disabled={busy} onClick={() => void act(true)}><RefreshCw size={18} />{draft ? "Prepare updated draft" : "Prepare draft"}</button>
        <a className="secondary-action" href="https://mydorway.dor.sc.gov/" target="_blank" rel="noopener noreferrer"><ExternalLink size={18} />MyDORWAY</a>
      </div>
      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">Preparing SC files...</p>}
      {draft && <>
        <p>{draft.plan.periodLabel} · Monthly report amount <strong>{money(draft.plan.reportAmount)}</strong> · {draft.plan.locations.length} locations</p>
        <small>Prepared {new Date(draft.updatedAt).toLocaleString()}</small>
        <div className="sc-location-table"><table><thead><tr><th>Property</th>{columns.map(([key, name]) => <th key={key}>{name}</th>)}<th>Net taxable sales</th></tr></thead><tbody>
          {draft.plan.locations.map((row, index) => <tr key={row.property}><th scope="row">{row.property}</th>{columns.map(([key, name]) => <td key={key}>{key === "municipalityCode" ? <select aria-label={`${row.property} ${name}`} disabled={busy} value={row[key]} onChange={e => {
            setDraft({ ...draft, status: "draft", plan: { ...draft.plan, locations: draft.plan.locations.map((location, i) => i === index ? { ...location, municipalityCode: e.target.value } : location) } }); setDirty(true); setReviewed(false);
          }}><option value="">Select municipality/county</option>{scLocationCodes.map(([code, label]) => <option key={code} value={code}>{label} ({code})</option>)}</select> : <input aria-label={`${row.property} ${name}`} disabled={busy} value={row[key]} maxLength={key === "zip" ? 10 : key === "unitType" ? 30 : key === "unit" ? 40 : key === "city" ? 100 : 200} onChange={e => {
            setDraft({ ...draft, status: "draft", plan: { ...draft.plan, locations: draft.plan.locations.map((location, i) => i === index ? { ...location, [key]: e.target.value } : location) } }); setDirty(true); setReviewed(false);
          }} />}</td>)}<td>{money(row.amount)}</td></tr>)}
        </tbody></table></div>
        {!!draft.plan.blockers.length && <ul className="sc-filing-blockers">{draft.plan.blockers.map((item, i) => <li key={i}>{item}</li>)}</ul>}
        <a href="https://dor.sc.gov/sites/dor/files/forms/ST-604.pdf" target="_blank" rel="noopener noreferrer">ST-604 municipality and county codes</a>
        <label className="sc-review-check"><input type="checkbox" checked={reviewed} disabled={busy} onChange={e => { setReviewed(e.target.checked); setDirty(true); setDraft({ ...draft, status: "draft" }); }} />I reviewed the period, all locations, addresses, codes and taxable sales for a supervised test.</label>
        <div className="shared-task-tools"><button type="button" className="primary-action" disabled={busy || !dirty} onClick={() => void act(false)}><Save size={18} />Save draft</button>
          {!dirty && [ ["locations", "Locations XLS"], ["report-pdf", "Monthly review PDF"], ["report", "Report snapshot"], ["template", "Official blank template"] ].map(([file, label]) => <a key={file} className="secondary-action" href={`/api/sc-online?id=${draft.id}&revision=${draft.revision}&file=${file}`}><Download size={16} />{label}</a>)}
        </div>
        <p className="helper-line">Portal connection and upload/submission testing are pending. No return or payment is sent from this workspace.</p>
      </>}
    </dialog>, document.body)}
  </>;
}
