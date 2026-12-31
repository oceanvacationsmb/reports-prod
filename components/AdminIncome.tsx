"use client";
import { reportYearChoices } from "@/lib/reporting/report-options";

import { useEffect, useRef, useState } from "react";
import { Building2 } from "lucide-react";
import type {
  AdminIncomeData,
  AdminIncomePropertyRow,
  AdminIncomeTotals
} from "@/lib/reporting/reports";

type IncomeResponse = {
  income: AdminIncomeData;
  warnings: string[];
  pafByOwner: { owner: string; amount: number }[];
  ownerOptions: { id: string; name: string; formerOwner?: boolean; archived?: boolean }[];
};

const monthLabels = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December"
];

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

function formatMoney(value: number) {
  return money.format(value || 0);
}

const incomeFields = [
  ["Gross revenue", (row: AdminIncomeTotals) => row.grossPayout],
  ["Cleaning", (row: AdminIncomeTotals) => row.cleaning],
  ["Net accommodation", (row: AdminIncomeTotals) => row.netAccommodation],
  ["PMC", (row: AdminIncomeTotals) => row.pmc]
] as const;

const propertyFields = [
  incomeFields[0], incomeFields[1], incomeFields[3], incomeFields[2],
  ["Owner net", (row: AdminIncomeTotals) => row.ownerPayout]
] as const;

type CostEdit = { property: string; year: number; value: string };
const costKey = (property: string, year: number) => JSON.stringify([property, year]);

function PropertyRows({ rows, edits, editCost, saving, year }: {
  rows: AdminIncomePropertyRow[];
  edits: Record<string, CostEdit>;
  editCost: (property: string, value: string, current: number | undefined, year: number) => void;
  saving: boolean;
  year: number;
}) {
  const rankedRows = rows.filter((row) => row.pmc > 0).sort((a, b) => b.pmc - a.pmc).slice(0, 5);
  const remainingRows = rows.filter((row) => !rankedRows.includes(row))
    .sort((a, b) => a.property.localeCompare(b.property, undefined, { numeric: true }));
  const sortedRows = [...rankedRows, ...remainingRows];
  const placeLabels = ["1st", "2nd", "3rd", "4th", "5th"];
  return (
    <table className="income-table">
      <thead>
        <tr>
          <th scope="col">Property</th>
          {propertyFields.map(([label]) => <th scope="col" key={label}>{label}</th>)}
          <th scope="col" title={`Cleaning cost for ${year - 1}`}>PREV CF</th>
          <th scope="col">Cleaning cost per stay ({year})</th><th scope="col">Cleaning gain</th>
        </tr>
      </thead>
        <tbody>
          {sortedRows.map((row, index) => {
            const place = index < rankedRows.length ? placeLabels[index] : undefined;
            return (
              <tr key={`${row.ownerId}:${row.property}`} data-pmc-place={place}>
                <td className="income-name-cell">
                  <div className="income-property-label">
                    {place && <span className="income-rank" title="Rank by PMC">{place}</span>}
                    <div><strong>{row.property}</strong>{row.ownerLabel && <small className="income-owner-label">{row.ownerLabel}</small>}</div>
                  </div>
                </td>
                {propertyFields.map(([label, amount]) => <td key={label}>{formatMoney(amount(row))}</td>)}
                <td><input aria-label={`Previous cleaning cost for ${row.property} (${year - 1})`} type="number" min="0" step="0.01"
                  max="100000" value={edits[costKey(row.property, year - 1)]?.value ?? row.previousCleaningCost ?? ""} placeholder="Enter cost"
                  disabled={saving}
                  onChange={(event) => editCost(row.property, event.currentTarget.value, row.previousCleaningCost, year - 1)} /></td>
                <td><input aria-label={`Cleaning cost for ${row.property} (${year})`} type="number" min="0" step="0.01"
                  max="100000" value={edits[costKey(row.property, year)]?.value ?? row.cleaningCost ?? ""} placeholder="Enter cost"
                  disabled={saving}
                  onChange={(event) => editCost(row.property, event.currentTarget.value, row.cleaningCost, year)} /></td>
                <td>{row.cleaningCostMissing ? "Cost needed" : formatMoney(row.cleaningGain)}</td>
              </tr>
            );
          })}
        </tbody>
    </table>
  );
}

export function AdminIncome() {
  const { years, defaultYear } = reportYearChoices();
  const [period, setPeriod] = useState("full-year");
  const [year, setYear] = useState(defaultYear);
  const [includeArchived, setIncludeArchived] = useState(true);
  const [ownerId, setOwnerId] = useState("");
  const [ownerOptions, setOwnerOptions] = useState<IncomeResponse["ownerOptions"]>([]);
  const [data, setData] = useState<AdminIncomeData | null>(null);
  const [pafByOwner, setPafByOwner] = useState<IncomeResponse["pafByOwner"]>([]);
  const [revision, setRevision] = useState(0);
  const [edits, setEdits] = useState<Record<string, CostEdit>>({});
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState("");
  const previousQuery = useRef("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const search = new URLSearchParams({ year });
    if (includeArchived) search.set("includeArchived", "true");
    if (period !== "full-year") search.set("month", period);
    if (ownerId) search.set("ownerId", ownerId);
    const query = search.toString();
    if (previousQuery.current !== query) {
      previousQuery.current = query;
      setData(null);
      setWarnings([]);
    }
    setLoading(true);
    setError("");

    fetch(`/api/admin-income?${query}`, { signal: controller.signal })
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || "Income data could not be loaded.");
        return payload as IncomeResponse;
      })
      .then((payload) => {
        if (controller.signal.aborted) return;
        setOwnerOptions(payload.ownerOptions);
        setData(payload.income);
        setPafByOwner(payload.pafByOwner);
        setWarnings(payload.warnings || []);
      })
      .catch((requestError) => {
        if (requestError instanceof DOMException && requestError.name === "AbortError") return;
        setError(requestError instanceof Error ? requestError.message : "Income data could not be loaded.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [ownerId, period, year, includeArchived, revision]);

  function editCost(property: string, value: string, current: number | undefined, year: number) {
    setSaveMessage("");
    setEdits((draft) => {
      const next = { ...draft };
      const key = costKey(property, year);
      if (value === String(current ?? "")) delete next[key];
      else next[key] = { property, value, year };
      return next;
    });
  }

  const pendingCosts = Object.values(edits).map(edit => ({ ...edit, cleaningCost: Number(edit.value) }));
  const costsValid = pendingCosts.every(({ value, cleaningCost }) =>
    /^\d+(?:\.\d{1,2})?$/.test(value) && cleaningCost <= 100000);

  async function saveCosts() {
    if (saving || !pendingCosts.length || !costsValid) return;
    setSaving(true);
    setError("");
    setSaveMessage("");
    try {
      const changes = pendingCosts.map(({ property, year, cleaningCost }) => ({ property, year, cleaningCost }));
      const response = await fetch("/api/admin-income", { method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ changes }) });
      if (!response.ok) throw new Error("Could not save the cleaning costs. Your edits are still here.");
      setEdits({});
      setSaveMessage("Cleaning costs saved.");
      setRevision((current) => current + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the cleaning costs.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="income-page">
      <section className="income-controls">
        <div className="income-filter-grid">
          <label>
            Owner
            <select value={ownerId} onChange={(event) => setOwnerId(event.target.value)}>
              <option value="">All owners</option>
              <optgroup label="Active owners">{ownerOptions.filter((owner) => !owner.archived).map((owner) =>
                <option key={owner.id} value={owner.id} className="annual-owner-active">{owner.name}</option>)}</optgroup>
              {includeArchived && <optgroup label="Archived properties">{ownerOptions.filter((owner) => owner.archived).map((owner) =>
                <option key={owner.id} value={owner.id} className="annual-owner-archived">{owner.name} — {owner.formerOwner ? "Former owner" : "Archived"}</option>)}</optgroup>}
            </select>
          </label>
          <label>
            Period
            <select value={period} onChange={(event) => setPeriod(event.target.value)}>
              <option value="full-year">Full year</option>
              {monthLabels.map((month, index) => <option key={month} value={index + 1}>{month}</option>)}
            </select>
          </label>
          <label>
            Year
            <select value={year} onChange={(event) => setYear(event.target.value)}>
              {years.map((option) => <option key={option} value={option}>{option}</option>)}
            </select>
          </label>
        </div>
        <label className="annual-archive-toggle"><input type="checkbox" checked={includeArchived} onChange={(event) => {
          const show = event.target.checked;
          setIncludeArchived(show);
          if (!show && ownerOptions.some((owner) => owner.id === ownerId && owner.archived)) setOwnerId("");
        }} /> Show archived properties</label>
      </section>

      {error && <div className="message error">{error}</div>}
      {warnings.length > 0 && (
        <details className="income-warning">
          <summary>{warnings.length} owner feed{warnings.length === 1 ? "" : "s"} need attention</summary>
          <ul>{warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
        </details>
      )}

      {loading && !data && <div className="income-loading">Loading portfolio income...</div>}

      {data && (
        <>
          <section className="income-ledger-section" aria-label="Income totals" aria-busy={loading}>
            <dl className="income-totals">
              {incomeFields.map(([label, amount]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{formatMoney(amount(data.summary))}</dd>
                </div>
              ))}
              {period === "full-year" && <div><dt>PAF</dt>
                <dd>{formatMoney(pafByOwner.reduce((sum, row) => sum + Math.round(row.amount * 100), 0) / 100)}</dd></div>}
              <div><dt>Cleaning Gain</dt><dd>{formatMoney(data.summary.cleaningGain)}</dd></div>
            </dl>
            {!!data.summary.cleaningCostMissing && <p>{data.summary.cleaningCostMissing} stays are missing a cleaning cost and are excluded from cleaning gain.</p>}
            {pafByOwner.length > 0 && <details><summary>PAF by owner</summary><dl>{pafByOwner.map((row) =>
              <div key={row.owner}><dt>{row.owner}</dt><dd>{formatMoney(row.amount)}</dd></div>)}</dl></details>}
          </section>
          {data.properties.length > 0 && <section className="income-ledger-section">
            <div className="income-section-heading">
              <Building2 size={20} />
              <h2>Totals by property</h2>
              <button type="button" className="secondary-action" disabled={saving || !pendingCosts.length || !costsValid}
                onClick={() => void saveCosts()}>{saving ? "Saving…" : "Save Cleaning Costs"}</button>
            </div>
            {saveMessage && <p role="status">{saveMessage}</p>}
            {pendingCosts.length > 0 && !costsValid && <p role="status">Enter a valid cleaning cost with up to two decimal places.</p>}
            <div className="income-table-wrap">
              <PropertyRows rows={data.properties} edits={edits} editCost={editCost} saving={saving} year={Number(year)} />
            </div>
          </section>}
        </>
      )}
    </section>
  );
}
