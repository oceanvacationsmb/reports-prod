"use client";

import { PropertyMenu } from "./PropertyMenu";
import type { PropertyLinks } from "@/lib/property-links";
import { styleReportTables } from "@/lib/reporting/sanitize";
import { PortalNotifications } from "@/components/PortalNotifications";
import { Fragment, useEffect, useId, useMemo, useRef, useState } from "react";
import type { MouseEvent } from "react";
import { CalendarDays, ChartNoAxesCombined, ChevronDown, ChevronLeft, ChevronRight, Download, FileText, House, LogOut, Mail, Menu, Moon, Printer, X } from "lucide-react";
import type { SessionUser } from "@/lib/types";
import { AnnualDocuments } from "@/components/AnnualDocuments";
import { OwnerAnnouncements } from "@/components/OwnerMessenger";
import { EmailAttachment } from "@/components/EmailAttachment";
import { OwnerInvoicePreview } from "@/components/OwnerInvoicePreview";
import { OwnerProfile } from "@/components/OwnerProfile";
import { OwnerRequestDialog } from "@/components/OwnerRequestDialog";
import { calendarCells, nyCalendarToday } from "@/lib/owner-request-dates";

const portalViews = [
  ["statements", "Statement", FileText], ["annual", "Overview", ChartNoAxesCombined],
  ["calendar", "Calendar", CalendarDays], ["1099", "Annual Report", FileText],
  ["stay", "Request A Stay", House], ["message", "Contact Us", Mail]
] as const;

type PortalView = typeof portalViews[number][0] | "profile";

function labelOwnerTables(root: ParentNode) {
  for (const table of root.querySelectorAll("table")) {
    const headers = Array.from(table.tHead?.rows[0]?.cells ?? [], (cell) => cell.textContent?.trim() || "");
    if (!headers.length) continue;
    table.classList.add("owner-mobile-table");
    const dateColumns = headers.map((header) => /^check[- ]?(in|out)$/i.test(header));
    Array.from(table.tHead?.rows[0]?.cells ?? []).forEach((cell, index) => {
      if (dateColumns[index]) cell.classList.add("owner-statement-date");
    });
    const sections = [...table.tBodies, ...(table.tFoot ? [table.tFoot] : [])];
    for (const section of sections) {
      for (const row of section.rows) {
        let column = 0;
        for (const cell of row.cells) {
          if (cell.tagName === "TD" && cell.colSpan === 1 && cell.textContent?.trim()) {
            cell.dataset.mobileLabel = headers[column] || "";
            if (dateColumns[column]) cell.classList.add("owner-statement-date");
          }
          column += cell.colSpan;
        }
      }
    }
  }
}

function ownerReportPreview(html: string) {
  const document = new DOMParser().parseFromString(styleReportTables(html), "text/html");
  labelOwnerTables(document);
  return document.body.innerHTML;
}

function statementOverview(report: PortalReport) {
  const document = new DOMParser().parseFromString(styleReportTables(report.overviewHtml), "text/html");
  labelOwnerTables(document);
  const gross = document.querySelector(".owner-statement-gross");
  const annual = document.querySelector(".statement-year-to-date");
  const grossOverview = gross?.outerHTML || "";
  gross?.remove();
  const netOverview = annual?.outerHTML || "";
  return { grossOverview, netOverview, netReviewHtml: report.netReviewHtml ? ownerReportPreview(report.netReviewHtml) : "" };
}

function OverviewCard({ html, kind, year, netReviewHtml, readOnlyOwnerId }: { html: string; kind: "gross" | "net"; year: number; netReviewHtml?: string; readOnlyOwnerId?: string }) {
  const [expanded, setExpanded] = useState(false);
  const reviewId = useId();
  const label = kind === "gross" ? "gross annual report" : "net annual report";

  return <div className="owner-portal-home-summary">
    <div className="owner-summary-content" dangerouslySetInnerHTML={{ __html: html }} />
    <div className="owner-summary-review-controls">
      <button className="icon-button owner-overview-more" type="button"
        aria-label={`${expanded ? "Hide" : "Show"} ${label}`} title={`${expanded ? "Hide" : "Show"} ${label}`}
        aria-expanded={expanded} aria-controls={reviewId} onClick={() => setExpanded((current) => !current)}>
        <ChevronDown size={16} aria-hidden="true" />
      </button>
    </div>
    <section className="owner-expanded-annual-review" id={reviewId} aria-label={label} hidden={!expanded}>
      {expanded && <>
        {kind === "gross" && <AnnualDocuments year={year} reviewKind="gross" readOnlyOwnerId={readOnlyOwnerId} />}
        {netReviewHtml ? <div dangerouslySetInnerHTML={{ __html: netReviewHtml }} /> :
          <p>No itemized expenses or recurring charges are available for this period.</p>}
      </>}
    </section>
  </div>;
}

function AnnualOverview({ statement, year, readOnlyOwnerId }: { statement: ReturnType<typeof statementOverview>; year: number; readOnlyOwnerId?: string }) {
  if (!statement.grossOverview && !statement.netOverview) return <p>No annual overview is available for this year.</p>;
  return <section className="owner-portal-home-overviews" aria-label="Annual overview">
    {statement.grossOverview && <OverviewCard key={`gross-${year}`} html={statement.grossOverview} kind="gross" year={year} netReviewHtml={statement.netReviewHtml} readOnlyOwnerId={readOnlyOwnerId} />}
    {statement.netOverview && <OverviewCard key={`net-${year}`} html={statement.netOverview} kind="net" year={year} netReviewHtml={statement.netReviewHtml} />}
  </section>;
}

type PortalReport = {
  title: string;
  periodLabel: string;
  html: string;
  overviewHtml: string;
  netReviewHtml?: string;
  summary: Record<string, number | string>;
};

type CalendarRow = {
  id: string;
  property: string;
  propertyAddress: string;
  guestName: string;
  checkIn: string;
  checkOut: string;
  sourceLabel: string;
  isOwnerStay: boolean;
  isNew: boolean;
};

type PortalData = {
  propertyLinks?: PropertyLinks[];
  owner: {
    hide1099?: boolean;
    greetingName?: string;
    id: string;
    name: string;
    email: string;
    cleaningFee: number;
  };
  report: PortalReport;
  calendarRows: CalendarRow[];
  calendarProperties: Array<{ name: string; address: string; cleaningFee?: number }>;
};

type CalendarPricing = {
  configured: boolean;
  connected: boolean;
  rates: Array<{ date: string; rate: number | null; currency: string; minNights?: number }>;
  cached?: boolean;
  stale?: boolean;
  throttled?: boolean;
};

const monthNames = [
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

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: init?.body instanceof FormData ? init.headers : { "Content-Type": "application/json", ...(init?.headers || {}) }
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Request failed.");
  return data as T;
}

function dateFromIso(value: string) {
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function rowCoversDate(row: CalendarRow, date: string) {
  const target = dateFromIso(date).getTime();
  const start = dateFromIso(row.checkIn).getTime();
  const end = dateFromIso(row.checkOut).getTime();
  return target >= start && target < end;
}

function rateLabel(rate: number, currency: string) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency || "USD",
    minimumFractionDigits: Number.isInteger(rate) ? 0 : 2,
    maximumFractionDigits: 2
  }).format(rate);
}

function downloadFilename(response: Response, fallback: string) {
  const disposition = response.headers.get("Content-Disposition") || "";
  const match = disposition.match(/filename="([^"]+)"/i);
  return match?.[1] || fallback;
}

function portalGreeting() {
  const hour = Number(new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", hour: "numeric", hourCycle: "h23"
  }).format());
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

export function OwnerPortal({ user, readOnlyOwnerId }: { user: SessionUser; readOnlyOwnerId?: string }) {
  const [currentYear, currentMonth] = nyCalendarToday().split("-").map(Number);
  const [year, setYear] = useState(currentYear);
  const [month, setMonth] = useState(String(currentMonth));
  const [annualYear, setAnnualYear] = useState(currentYear);
  const [annualOverview, setAnnualOverview] = useState<{ year: number; report: PortalReport }>();
  const [annualError, setAnnualError] = useState("");
  const [invoices, setInvoices] = useState<string[]>([]);
  const [invoiceIndex, setInvoiceIndex] = useState(0);
  const invoiceDialog = useRef<HTMLDialogElement>(null);
  const currentInvoice = invoices[invoiceIndex];
  const [invoiceDownloadBusy, setInvoiceDownloadBusy] = useState(false);
  const [invoiceDownloadError, setInvoiceDownloadError] = useState("");

  async function downloadInvoice(url: string) {
    setInvoiceDownloadBusy(true);
    setInvoiceDownloadError("");
    try {
      const source = new URL(url);
      if (source.origin === window.location.origin && /^\/api\/invoices\//.test(source.pathname)) {
        source.searchParams.set("download", "1");
      }
      const response = await fetch(source);
      if (!response.ok) throw new Error("Invoice unavailable");
      const file = await response.blob();
      const filename = downloadFilename(response, decodeURIComponent(source.pathname.split("/").pop() || "invoice"));
      const objectUrl = URL.createObjectURL(file);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
    } catch {
      setInvoiceDownloadError("This invoice could not be downloaded here. Open it in a new tab to save it.");
    } finally {
      setInvoiceDownloadBusy(false);
    }
  }

  const [calendarYear, setCalendarYear] = useState(currentYear);
  const [calendarMonth, setCalendarMonth] = useState(currentMonth);
  const [calendarProperty, setCalendarProperty] = useState("");
  const [view, setView] = useState<PortalView>("annual");
  const [menuOpen, setMenuOpen] = useState(false);
  const calendarOpen = view === "calendar";
  const [data, setData] = useState<PortalData | null>(null);
  const [calendarPricing, setCalendarPricing] = useState<CalendarPricing | null>(null);
  const [rateBusy, setRateBusy] = useState(false);
  const [rateNotice, setRateNotice] = useState("");
  const [busy, setBusy] = useState(true);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [error, setError] = useState("");
  const yearOptions = Array.from({ length: Math.max(2, currentYear - 2026 + 2) }, (_, index) => 2026 + index);
  const selectedMonth = month === "full-year" ? currentMonth : Number(month);
  const ownerQuery = readOnlyOwnerId ? `&ownerId=${encodeURIComponent(readOnlyOwnerId)}` : "";
  const statementParams = `year=${year}&month=${month}${ownerQuery}`;
  const overviewParams = `year=${annualYear}&month=full-year&overview=1${ownerQuery}`;
  const overviewPdfUrl = `/api/owner-portal/pdf?${overviewParams}`;

  function openInvoice(event: MouseEvent<HTMLElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const clicked = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
    const isInvoice = (link: HTMLAnchorElement) =>
      /^https?:$/.test(link.protocol) && (link.hasAttribute("data-invoice-link") || (link.target === "_blank" && link.textContent?.trim() === "Invoice") ||
        (link.origin === window.location.origin && /^\/api\/invoices\/[a-f0-9]{24}$/i.test(link.pathname)));
    if (!clicked || !isInvoice(clicked)) return;
    const links = [...event.currentTarget.querySelectorAll<HTMLAnchorElement>("a[href]")]
      .filter((link) => isInvoice(link) && link.getClientRects().length > 0);
    const urls = [...new Set(links.map((link) => link.href))];
    const index = urls.indexOf(clicked.href);
    if (index < 0 || !invoiceDialog.current) return;
    event.preventDefault();
    setInvoices(urls);
    setInvoiceIndex(index);
  }

  useEffect(() => {
    const dialog = invoiceDialog.current;
    if (currentInvoice && dialog && !dialog.open) dialog.showModal();
  }, [currentInvoice]);

  function navigate(next: PortalView) {
    setMenuOpen(false);
    setView(next);
    window.scrollTo({ top: 0 });
  }

  function stepStatementMonth(offset: number) {
    const next = new Date(Date.UTC(year, selectedMonth - 1 + offset, 1));
    if (!yearOptions.includes(next.getUTCFullYear())) return;
    setYear(next.getUTCFullYear());
    setMonth(String(next.getUTCMonth() + 1));
  }

  useEffect(() => {
    let active = true;
    setBusy(true);
    setError("");
    api<{ portal: PortalData }>(`/api/owner-portal?${statementParams}`)
      .then((response) => {
        if (active) setData(response.portal);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Unable to load your statement.");
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [statementParams]);

  useEffect(() => {
    if (view !== "annual") return;
    const controller = new AbortController();
    setAnnualError("");
    setAnnualOverview(undefined);
    api<{ portal: PortalData }>(`/api/owner-portal?${overviewParams}`,
      { signal: controller.signal })
      .then(({ portal }) => { if (!controller.signal.aborted) setAnnualOverview({ year: annualYear, report: portal.report }); })
      .catch((err: Error) => { if (!controller.signal.aborted) setAnnualError(err.message); });
    return () => controller.abort();
  }, [annualYear, overviewParams, view]);

  useEffect(() => {
    setCalendarYear(year);
    if (month !== "full-year") setCalendarMonth(Number(month));
  }, [month, year]);

  useEffect(() => {
    const properties = data?.calendarProperties || [];
    if (!properties.some((property) => property.name === calendarProperty)) {
      setCalendarProperty(properties[0]?.name || "");
    }
  }, [data, calendarProperty]);

  useEffect(() => {
    if (!calendarOpen || !calendarProperty) {
      setCalendarPricing(null);
      setRateNotice("");
      return;
    }

    let active = true;
    setRateBusy(true);
    setCalendarPricing(null);
    setRateNotice("");
    const params = new URLSearchParams({
      year: String(calendarYear),
      month: String(calendarMonth),
      property: calendarProperty
    });
    api<CalendarPricing>(`/api/owner-portal/calendar?${params.toString()}${ownerQuery}`)
      .then((response) => {
        if (!active) return;
        setCalendarPricing(response);
        if (!response.configured && !response.rates.length) {
          setRateNotice("Available rates need the Guesty pricing connection.");
        } else if (!response.connected) {
          setRateNotice("Available rates are not connected for this property yet.");
        } else if (response.stale) {
          setRateNotice("Showing the last saved rates while Guesty refreshes.");
        } else if (response.throttled) {
          setRateNotice("Guesty is temporarily limiting requests. Rates will refresh automatically.");
        }
      })
      .catch(() => {
        if (active) {
          setCalendarPricing(null);
          setRateNotice("Available rates could not be loaded.");
        }
      })
      .finally(() => {
        if (active) setRateBusy(false);
      });

    return () => {
      active = false;
    };
  }, [calendarOpen, calendarProperty, calendarYear, calendarMonth, ownerQuery]);

  const propertyRows = useMemo(
    () => (data?.calendarRows || []).filter((row) => row.property === calendarProperty),
    [data, calendarProperty]
  );
  const cells = useMemo(() => calendarCells(calendarYear, calendarMonth), [calendarYear, calendarMonth]);
  const rateByDate = useMemo(
    () => new Map((calendarPricing?.rates || []).map((rate) => [rate.date, rate])),
    [calendarPricing]
  );

  async function logout() {
    await api("/api/auth/logout", { method: "POST" });
    window.location.href = "/login";
  }

  async function downloadPdf(overview = false) {
    setPdfBusy(true);
    setError("");
    try {
      const downloadYear = overview ? annualYear : year;
      const response = await fetch(overview ? overviewPdfUrl : `/api/owner-portal/pdf?${statementParams}`);
      if (!response.ok) throw new Error((await response.text()) || "Unable to generate PDF.");
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = downloadFilename(response, `Owner-${overview ? "Financial-Overview" : "Statement"}-${downloadYear}.pdf`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to download your statement.");
    } finally {
      setPdfBusy(false);
    }
  }

  function moveCalendar(delta: number) {
    const next = new Date(Date.UTC(calendarYear, calendarMonth - 1 + delta, 1));
    setCalendarYear(next.getUTCFullYear());
    setCalendarMonth(next.getUTCMonth() + 1);
  }

  const selectedProperty = data?.calendarProperties.find((property) => property.name === calendarProperty);

  const statementPreview = useMemo(() => data && view === "statements" ? ownerReportPreview(data.report.html) : "", [data, view]);
  const archivedOverview = useMemo(() => annualOverview ? statementOverview(annualOverview.report) : null, [annualOverview]);
  const selectedOverview = annualOverview?.year === annualYear ? archivedOverview : null;
  const profileName = data?.owner.greetingName || (data?.owner.name || user.displayName || "").trim().split(/\s+/)[0] || "Guest";
  const initials = (data?.owner.name || user.displayName || user.email).trim().split(/\s+/)
    .filter(Boolean).filter((_, index, words) => index === 0 || index === words.length - 1)
    .map((part) => part[0]).join("").toUpperCase();

  return (
    <main className={`owner-statement-shell owner-portal-workspace${view === "annual" ? " owner-overview-print-page" : ""}`}>
      <div className="owner-portal-layout">
        <div className="owner-portal-mobile-bar">
          <button type="button" className="icon-button" aria-expanded={menuOpen} aria-controls="owner-portal-menu"
            aria-label={menuOpen ? "Close navigation menu" : "Open navigation menu"} onClick={() => setMenuOpen((open) => !open)}>
            {menuOpen ? <X size={22} aria-hidden="true" /> : <Menu size={22} aria-hidden="true" />}
          </button>
          <strong>{view === "profile" ? "Profile" : portalViews.find(([key]) => key === view)?.[1]}</strong>
        </div>
        <aside id="owner-portal-menu" className="side-nav admin-side-nav compact-dashboard-nav owner-portal-sidebar" data-mobile-open={menuOpen}>
          {readOnlyOwnerId && <p className="owner-portal-sidebar-greeting">{portalGreeting()}</p>}
          {!readOnlyOwnerId && <button className="nav-brand owner-portal-profile" type="button"
            aria-current={view === "profile" ? "page" : undefined} onClick={() => navigate("profile")}>
            <span className="owner-portal-initials" aria-hidden="true">{initials}</span>
            <span className="owner-portal-welcome">{portalGreeting()}, <strong>{profileName}</strong></span>
          </button>}
          <nav className="dashboard-navigation" aria-label="Owner portal">
            {portalViews.filter(([key]) => (!readOnlyOwnerId || (key !== "stay" && key !== "message")) &&
              (key !== "1099" || (data && !data.owner.hide1099))).map(([key, label, Icon]) => (
                <Fragment key={key}>
                  <div className={`dashboard-nav-group${key === "stay" ? " owner-nav-divider" : ""}`}>
                    <button type="button" className={view === key ? "active" : ""} aria-current={view === key ? "page" : undefined}
                      onClick={() => navigate(key)}><Icon size={18} /><span>{label}</span></button>
                  </div>
                  {key === "statements" && !readOnlyOwnerId && user.role === "owner" && data?.propertyLinks?.length ?
                    <PropertyMenu properties={data.propertyLinks} /> : null}
                </Fragment>
              ))}
          </nav>
          {!readOnlyOwnerId && <button className="logout-button" type="button" onClick={logout}><LogOut size={18} /><span>Sign Out</span></button>}
        </aside>
        <div className="owner-portal-content">
          {!readOnlyOwnerId && user.role === "owner" && <><PortalNotifications /><OwnerAnnouncements /></>}
        <section className="owner-portal-frame" key={view} onClick={openInvoice}>
          {error && <div className="message error" role="alert">{error}</div>}
          {(view === "annual" || view === "1099") && <section>
            <div className="owner-annual-controls">
              <label>Report Year<select value={annualYear} onChange={(event) => setAnnualYear(Number(event.target.value))}>
                {yearOptions.map((option) => <option key={option}>{option}</option>)}
              </select></label>
              {view === "annual" && <div className="owner-statement-export">
                {!readOnlyOwnerId && selectedOverview && (selectedOverview.grossOverview || selectedOverview.netOverview) &&
                  <EmailAttachment key={overviewPdfUrl} url={overviewPdfUrl} filename={`Financial-Overview-${annualYear}.pdf`} subject={`Financial Overview ${annualYear}`} />}
                <button className="icon-button" type="button" aria-label="Download Financial Overview" title="Download Financial Overview"
                  disabled={pdfBusy || !selectedOverview || !(selectedOverview.grossOverview || selectedOverview.netOverview)}
                  onClick={() => void downloadPdf(true)}><Download size={20} /></button>
                <button className="icon-button owner-annual-print" type="button"
                aria-label="Print Overview" title="Print Overview" disabled={!selectedOverview || !(selectedOverview.grossOverview || selectedOverview.netOverview)}
                onClick={() => window.open(`${overviewPdfUrl}&inline=1`, "_blank", "noopener")}><Printer size={20} /></button>
              </div>}
            </div>
            {view === "annual" ? (
              <>
                <div className="report-document owner-overview-document">
                  {selectedOverview ? <AnnualOverview statement={selectedOverview} year={annualYear} readOnlyOwnerId={readOnlyOwnerId} /> :
                    annualError ? <p role="alert">{annualError}</p> : <p role="status">Loading annual overview…</p>}
                </div>
              </>
            ) : <AnnualDocuments key={annualYear} year={annualYear} inlineReport={ownerReportPreview} readOnlyOwnerId={readOnlyOwnerId} />}
          </section>}
          {view === "profile" && <OwnerProfile />}
          {!data && busy && (view === "calendar" || view === "stay" || view === "message") && <p role="status">Loading property details…</p>}
          {view === "calendar" && data && !data.calendarProperties.length && <p>No properties are available on your calendar.</p>}
          {data && (view === "stay" || view === "message") && <OwnerRequestDialog key={view}
            kind={view === "stay" ? "stay" : "general"} properties={data.calendarProperties} cleaningFee={data.owner.cleaningFee} />}
          {view === "statements" && <>
            <section className="control-grid owner-statement-controls">
              <div className="owner-statement-period">
                <label>
                  Period
                  <select value={month} onChange={(event) => setMonth(event.target.value)}>
                    <option value="full-year">Full year</option>
                    {monthNames.map((name, index) => (
                      <option key={name} value={String(index + 1)}>{name}</option>
                    ))}
                  </select>
                </label>
                <div className="owner-statement-month-arrows">
                  <button type="button" className="icon-button" aria-label="Previous statement month" title="Previous month"
                    disabled={year === yearOptions[0] && selectedMonth === 1} onClick={() => stepStatementMonth(-1)}><ChevronLeft size={18} /></button>
                  <button type="button" className="icon-button" aria-label="Next statement month" title="Next month"
                    disabled={year === yearOptions.at(-1) && selectedMonth === 12} onClick={() => stepStatementMonth(1)}><ChevronRight size={18} /></button>
                </div>
              </div>
              <div className="owner-statement-year-actions">
                <label>
                  Year
                  <select value={year} onChange={(event) => setYear(Number(event.target.value))}>
                    {yearOptions.map((option) => <option key={option} value={option}>{option}</option>)}
                  </select>
                </label>
                <div className="owner-statement-export">
                  {!readOnlyOwnerId && !busy && data && <EmailAttachment key={`${year}-${month}`}
                    url={`/api/owner-portal/pdf?${statementParams}`}
                    filename={`Statement-${year}-${month}.pdf`} subject={`Owner statement ${year}`} />}
                  <button className="icon-button" aria-label="Download statement PDF" title="Download statement PDF"
                    type="button" onClick={() => void downloadPdf()} disabled={busy || pdfBusy || !data}><Download size={20} /></button>
                  <a className="icon-button" aria-label="Print statement" title="Print statement" target="_blank" rel="noopener"
                    aria-disabled={busy || !data} href={!busy && data ? `/api/owner-portal/pdf?${statementParams}&inline=1` : undefined}><Printer size={20} /></a>
                </div>
              </div>
            </section>
            <section className="owner-statement-stage" aria-busy={busy}>
              {busy && <div className="owner-statement-status"><FileText size={20} /> Loading statement…</div>}
              {!busy && statementPreview && <div className="report-preview statement-report-preview"
                dangerouslySetInnerHTML={{ __html: statementPreview }} />}
            </section>
          </>}

      {!busy && !error && data && data.calendarProperties.length > 0 && calendarOpen && (
        <section className="owner-calendar-panel" id="owner-booking-calendar">
          <div className="owner-calendar-panel-header">
            <div>
              <span>Booking calendar</span>
              <h2>{monthNames[calendarMonth - 1]} {calendarYear}</h2>
              <p>{selectedProperty?.address || calendarProperty}</p>
            </div>
            <div className="owner-calendar-tools">
              {data.calendarProperties.length > 1 && (
                <label>
                  Property
                  <select value={calendarProperty} onChange={(event) => setCalendarProperty(event.target.value)}>
                    {data.calendarProperties.map((property) => (
                      <option key={property.name} value={property.name}>{property.name}</option>
                    ))}
                  </select>
                </label>
              )}
              <div className="owner-calendar-nav">
                <button type="button" onClick={() => moveCalendar(-1)} aria-label="Previous month"><ChevronLeft size={20} /></button>
                <button type="button" onClick={() => moveCalendar(1)} aria-label="Next month"><ChevronRight size={20} /></button>
              </div>
            </div>
          </div>
          <div className="owner-rate-calendar-grid owner-rate-weekdays">
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day) => <span key={day}>{day}</span>)}
          </div>
          <div className="owner-rate-calendar-grid">
            {cells.map((cell, index) => {
              const matches = cell.date ? propertyRows.filter((row) => rowCoversDate(row, cell.date || "")) : [];
              const reservation = matches.find((row) => !row.isOwnerStay);
              const ownerStay = matches.some((row) => row.isOwnerStay);
              const isNew = matches.some((row) => row.isNew);
              const dayPricing = cell.date ? rateByDate.get(cell.date) : undefined;
              const availableRate = !reservation && !ownerStay && dayPricing?.rate != null
                ? { rate: dayPricing.rate, currency: dayPricing.currency } : null;
              const minimum = dayPricing?.minNights;
              const title = matches.map((row) => row.isOwnerStay
                ? `Owner stay: ${row.guestName}`
                : `${row.sourceLabel}: ${row.guestName}`).join("\n");
              return (
                <div
                  className={`owner-rate-cell${reservation ? " reserved" : ""}${ownerStay ? " owner-stay" : ""}${availableRate ? " available-rate" : ""}${isNew ? " new" : ""}`}
                  key={`${cell.date || "blank"}-${index}`}
                  title={title}
                >
                  {cell.day && <div className="owner-calendar-cell-top">
                    <strong>{cell.day}</strong>
                    {minimum !== undefined && <span className="owner-calendar-minimum"
                      aria-label={`Minimum ${minimum} ${minimum === 1 ? "night" : "nights"}`}>
                      Min {minimum} <Moon size={11} aria-hidden="true" />
                    </span>}
                  </div>}
                  {reservation && <span>{reservation.sourceLabel}</span>}
                  {ownerStay && !reservation && <span>Owner</span>}
                  {availableRate && <span>{rateLabel(availableRate.rate, availableRate.currency)}</span>}
                  {isNew && <em>New</em>}
                </div>
              );
            })}
          </div>
          <div className="owner-rate-legend">
            <span><i className="rate-available-dot" /> Available nightly rate</span>
            <span><i className="rate-reservation-dot" /> Booked dates show source</span>
            <span><i className="rate-owner-dot" /> Owner stay</span>
            <span><i className="rate-new-dot" /> Newly added</span>
            {rateBusy && <span>Loading available rates...</span>}
            {!rateBusy && rateNotice && <span className="owner-rate-notice">{rateNotice}</span>}
          </div>
        </section>
      )}

        </section>
        </div>
      </div>
      <dialog ref={invoiceDialog} className="owner-invoice-dialog" aria-labelledby="owner-invoice-title"
        onClose={() => { setInvoices([]); setInvoiceDownloadError(""); }}
        onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
        {currentInvoice && <div className="owner-invoice-content">
          <header>
            <h2 id="owner-invoice-title">Invoice {invoiceIndex + 1} of {invoices.length}</h2>
            <a href={currentInvoice} target="_blank" rel="noopener noreferrer">Open in new tab</a>
            {!readOnlyOwnerId && <EmailAttachment key={currentInvoice} url={currentInvoice} filename="Invoice" subject="Property invoice" />}
            <button type="button" className="icon-button" disabled={invoiceDownloadBusy}
              onClick={() => void downloadInvoice(currentInvoice)} aria-label="Download invoice" title="Download invoice">
              <Download size={20} />
            </button>
            <button type="button" className="icon-button" aria-label="Close invoice" onClick={() => invoiceDialog.current?.close()}>
              <X size={20} />
            </button>
          </header>
          <div className="owner-invoice-body">
            {invoiceDownloadError && <p role="alert" className="owner-invoice-error">{invoiceDownloadError}</p>}
            <OwnerInvoicePreview key={currentInvoice} url={currentInvoice} />
          </div>
          <footer>
            <button type="button" className="secondary-action" disabled={invoiceIndex === 0}
              onClick={() => { setInvoiceDownloadError(""); setInvoiceIndex(invoiceIndex - 1); }}><ChevronLeft size={18} /> Previous</button>
            <button type="button" className="secondary-action" disabled={invoiceIndex === invoices.length - 1}
              onClick={() => { setInvoiceDownloadError(""); setInvoiceIndex(invoiceIndex + 1); }}>Next <ChevronRight size={18} /></button>
          </footer>
        </div>}
      </dialog>
    </main>
  );
}
