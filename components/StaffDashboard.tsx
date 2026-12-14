"use client";
import { styleReportTables } from "@/lib/reporting/sanitize";
import { useEffect, useState } from "react";
import type { SessionUser } from "@/lib/types";
import { reportYearChoices } from "@/lib/reporting/report-options";

import { staffReports, type StaffReport } from "@/lib/staff-access";
import { BarChart3, FileText, Building, CalendarDays } from "lucide-react";

const icons = { statement: FileText, income: BarChart3, gri: Building, "1099": CalendarDays };
type Owner = { _id: string; name: string; properties?: string[] };

export function StaffDashboard({ user }: { user: SessionUser }) {
  const [owners, setOwners] = useState<Owner[]>([]);
  const [ownerId, setOwnerId] = useState("");
  const [key, setKey] = useState<StaffReport>();
  const [permissions, setPermissions] = useState<StaffReport[] | null>(null);
  const reports = staffReports.filter(([value]) => permissions?.includes(value));
  const [year, setYear] = useState(reportYearChoices().defaultYear);
  const [month, setMonth] = useState(String(new Date().getMonth() + 1));
  const [property, setProperty] = useState("");
  const [html, setHtml] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/staff-users?owners=1", { signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error("Could not load owners. Sign in again if your session expired.");
      const result = await response.json();
      setOwners(result.owners);
      setPermissions(result.permissions);
      setKey(staffReports.find(([value]) => result.permissions.includes(value))?.[0]);
      setOwnerId(result.owners[0]?._id ?? "");
    }).catch((issue: Error) => { if (!controller.signal.aborted) setError(issue.message); });
    return () => controller.abort();
  }, []);
  return <main className="app-shell admin-workspace">
    <div className="admin-mobile-bar"><button type="button" className="icon-button" aria-label="Navigation" aria-expanded={menuOpen}
      onClick={() => setMenuOpen(!menuOpen)}>☰</button><strong>Dashboard</strong></div>
    <aside className="side-nav admin-side-nav compact-dashboard-nav staff-sidebar" data-mobile-open={menuOpen}>
      <strong className="nav-brand">Hi {user.displayName}</strong>
      <nav className="dashboard-navigation" aria-label="Dashboard reports">{reports.map(([value, label]) => { const Icon = icons[value]; return <div className="dashboard-nav-group" key={value}><button type="button" aria-current={key === value ? "page" : undefined}
          disabled={busy} onClick={() => { setKey(value); setHtml(""); setMenuOpen(false); }}><Icon size={18} aria-hidden="true" /><span>{label}</span></button></div>; })}</nav>
      <button type="button" className="logout-button" onClick={async () => {
        await fetch("/api/auth/logout", { method: "POST" });
        window.location.assign("/login");
      }}>Sign out</button>
    </aside>
    <section className="workspace">
      <h1>{reports.find(([value]) => value === key)?.[1]}</h1>
      {permissions?.length === 0 && <p>No report permissions have been assigned.</p>}
      {key && <form className="report-filters" onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        setHtml("");
        setError("");
        try {
          const response = await fetch("/api/reports", { method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ reportKey: key, ownerId, year, ...(key === "statement" ? { month } : {}),
              ...(key === "gri" ? { property } : {}), ...(key === "1099" ? { current1099: true } : {}) }) });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || "Could not load the report.");
          setHtml(styleReportTables(result.report.html));
        } catch (issue) { setError(issue instanceof Error ? issue.message : "Could not load the report."); }
        finally { setBusy(false); }
      }}>
        <label>Owner<select value={ownerId} onChange={(event) => { setOwnerId(event.target.value); setProperty(""); setHtml(""); }}>
          {owners.map((owner) => <option key={owner._id} value={owner._id}>{owner.name}</option>)}
        </select></label>
        <label>Year<select value={year} onChange={(event) => { setYear(event.target.value); setHtml(""); }}>
          {reportYearChoices().years.map((item) => <option key={item}>{item}</option>)}
        </select></label>
        {key === "statement" && <label>Month<select value={month} onChange={(event) => { setMonth(event.target.value); setHtml(""); }}>
          {Array.from({ length: 12 }, (_, index) => <option value={index + 1} key={index}>{new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" }).format(Date.UTC(2026, index, 1))}</option>)}
        </select></label>}
        {key === "gri" && <label>Property<select required value={property} onChange={(event) => { setProperty(event.target.value); setHtml(""); }}>
          <option value="">Choose a property</option>
          {owners.find((owner) => owner._id === ownerId)?.properties?.map((item) => <option key={item}>{item}</option>)}
        </select></label>}
        <button className="primary-action" disabled={busy || !ownerId}>{busy ? "Loading…" : "View report"}</button>
      </form>}
      {error && <p role="alert">{error}</p>}
      {html && <div className="report-preview statement-report-preview" dangerouslySetInnerHTML={{ __html: html }} />}
    </section>
  </main>;
}
