"use client";

import { useEffect, useMemo, useState } from "react";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Download, FileText, FolderOpen, LogOut } from "lucide-react";
import type { SessionUser } from "@/lib/types";
import { AnnualDocuments } from "@/components/AnnualDocuments";
import { OwnerAnnouncements } from "@/components/OwnerMessenger";
import { OwnerRequestDialog } from "@/components/OwnerRequestDialog";
import { calendarCells, nyCalendarToday } from "@/lib/owner-request-dates";

type PortalReport = {
  title: string;
  periodLabel: string;
  html: string;
  performanceHtml?: string;
  yearToDateHtml?: string;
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
  owner: {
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
  rates: Array<{ date: string; rate: number; currency: string }>;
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

export function OwnerPortal({ user }: { user: SessionUser }) {
  const [currentYear, currentMonth] = nyCalendarToday().split("-").map(Number);
  const [year, setYear] = useState(currentYear);
  const [month, setMonth] = useState(String(currentMonth));
  const [calendarYear, setCalendarYear] = useState(currentYear);
  const [calendarMonth, setCalendarMonth] = useState(currentMonth);
  const [calendarProperty, setCalendarProperty] = useState("");
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [data, setData] = useState<PortalData | null>(null);
  const [calendarPricing, setCalendarPricing] = useState<CalendarPricing | null>(null);
  const [annualDocumentsOpen, setAnnualDocumentsOpen] = useState(false);
  const [rateBusy, setRateBusy] = useState(false);
  const [rateNotice, setRateNotice] = useState("");
  const [busy, setBusy] = useState(true);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [error, setError] = useState("");
  const yearOptions = Array.from({ length: Math.max(2, currentYear - 2026 + 2) }, (_, index) => 2026 + index);
  const selectedMonth = month === "full-year" ? currentMonth : Number(month);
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
    api<{ portal: PortalData }>(`/api/owner-portal?year=${year}&month=${month}`)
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
  }, [year, month]);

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
    setRateNotice("");
    const params = new URLSearchParams({
      year: String(calendarYear),
      month: String(calendarMonth),
      property: calendarProperty
    });
    api<CalendarPricing>(`/api/owner-portal/calendar?${params.toString()}`)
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
  }, [calendarOpen, calendarProperty, calendarYear, calendarMonth]);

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

  async function downloadPdf() {
    setPdfBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/owner-portal/pdf?year=${year}&month=${month}`);
      if (!response.ok) throw new Error((await response.text()) || "Unable to generate PDF.");
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = downloadFilename(response, `Owner-Statement-${year}.pdf`);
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

  const report = data?.report;
  const inlineSummary = report?.html.includes('class="report-document payout-statement"');
  const overview = inlineSummary ? "" : (report?.performanceHtml || "") + (report?.yearToDateHtml || "");
  const statementHtml = inlineSummary ? report?.html : report?.html.replace(report.performanceHtml || "", "").replace(report.yearToDateHtml || "", "");

  return (
    <main className="owner-statement-shell">
      {user.role === "owner" && <OwnerAnnouncements />}
      <header className="owner-statement-header owner-portal-centered-header">
        <h1>{portalGreeting()}{data?.owner.greetingName ? `, ${data.owner.greetingName}` : ""}</h1>
        <div className="owner-portal-toolbar">
          <div className="owner-portal-header-actions">
            {user.role === "owner" && <>
              <button className="secondary-action owner-portal-documents-toggle" type="button"
                aria-expanded={annualDocumentsOpen} aria-controls="owner-portal-documents"
                onClick={() => setAnnualDocumentsOpen((open) => !open)}>
                <FolderOpen size={18} />
                Annual documents
                {annualDocumentsOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </button>
              {data && <OwnerRequestDialog properties={data.calendarProperties} cleaningFee={data.owner.cleaningFee} />}
            </>}
          </div>
          <button className="secondary-action owner-portal-sign-out" type="button" onClick={logout}>
            <LogOut size={18} />
            Sign out
          </button>
        </div>
        {user.role === "owner" && <div id="owner-portal-documents" className="owner-portal-documents" hidden={!annualDocumentsOpen}>
          {annualDocumentsOpen && <AnnualDocuments key={year} year={year} />}
        </div>}
      </header>

      {!busy && !error && overview && <div className="report-preview owner-statement-preview owner-portal-overview">
        <section className="report-document" aria-label="Property performance and year to date"
          dangerouslySetInnerHTML={{ __html: overview }} />
      </div>}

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
        <label>
          Year
          <select value={year} onChange={(event) => setYear(Number(event.target.value))}>
            {yearOptions.map((option) => (
              <option key={option} value={option}>{option}</option>
            ))}
          </select>
        </label>
        <button className="secondary-action owner-download-action" aria-label={month === "full-year" ? "Download full-year PDF" : "Download statement PDF"} type="button" onClick={downloadPdf} disabled={busy || pdfBusy || !data}>
          <Download size={18} />
          {pdfBusy ? "Preparing PDF…" : "Download"}
        </button>
        <button
          className="secondary-action owner-calendar-toggle-action"
          type="button"
          onClick={() => setCalendarOpen((open) => !open)}
          disabled={busy || !data?.calendarProperties.length}
          aria-expanded={calendarOpen}
          aria-controls="owner-booking-calendar"
        >
          <CalendarDays size={17} />
          {calendarOpen ? "Hide calendar and rates" : "Show calendar and rates"}
          {calendarOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>
      </section>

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
              const availableRate = cell.date && !reservation && !ownerStay ? rateByDate.get(cell.date) : null;
              const title = matches.map((row) => row.isOwnerStay
                ? `Owner stay: ${row.guestName}`
                : `${row.sourceLabel}: ${row.guestName}`).join("\n");
              return (
                <div
                  className={`owner-rate-cell${reservation ? " reserved" : ""}${ownerStay ? " owner-stay" : ""}${availableRate ? " available-rate" : ""}${isNew ? " new" : ""}`}
                  key={`${cell.date || "blank"}-${index}`}
                  title={title}
                >
                  {cell.day && <strong>{cell.day}</strong>}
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

      <section className="owner-statement-stage" aria-busy={busy}>
        {busy && (
          <div className="owner-statement-status">
            <FileText size={20} />
            Loading statement...
          </div>
        )}
        {!busy && error && <div className="message error owner-statement-message">{error}</div>}
        {!busy && !error && statementHtml && (
          <div className={`report-preview owner-statement-preview${data?.calendarProperties.length === 1 ? " owner-statement-single-property" : ""}`}
            dangerouslySetInnerHTML={{ __html: statementHtml }} />
        )}
      </section>
    </main>
  );
}
