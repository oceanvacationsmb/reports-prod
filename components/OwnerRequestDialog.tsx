"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Send } from "lucide-react";
import { calendarCells, nyCalendarToday, overlapsStay, type StayDates } from "@/lib/owner-request-dates";

type Props = {
  properties: { name: string; address: string; cleaningFee?: number }[];
  cleaningFee: number;
};

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "The request could not be completed.");
  return result;
}

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const dayLabel = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const monthLabel = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const shortDate = (value: string) => dayLabel.format(new Date(`${value}T00:00:00Z`));
const weekdays = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

export function OwnerRequestDialog({ properties, cleaningFee }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const requestId = useRef("");
  const today = nyCalendarToday();
  const currentMonth = today.slice(0, 7);
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<"general" | "stay">("general");
  const [message, setMessage] = useState("");
  const [property, setProperty] = useState("");
  const [dates, setDates] = useState<StayDates>({ checkIn: "", checkOut: "" });
  const [agreed, setAgreed] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [month, setMonth] = useState(currentMonth);
  const [years, setYears] = useState<Record<number, StayDates[]>>({});
  const [availabilityError, setAvailabilityError] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<{ test: boolean }>();
  const quotedFee = properties.find((item) => item.name === property)?.cleaningFee ?? cleaningFee;
  const [yearNumber, monthNumber] = month.split("-").map(Number);
  const blocked = years[yearNumber];

  useEffect(() => {
    if (!open || !calendarOpen || !property || blocked) return;
    let active = true;
    setAvailabilityError("");
    const query = new URLSearchParams({ year: String(yearNumber), property });
    void requestJson<{ blocked: StayDates[] }>(`/api/owner-portal/requests?${query}`).then((result) => {
      if (active) setYears((previous) => ({ ...previous, [yearNumber]: result.blocked }));
    }).catch((error: Error) => {
      if (active) setAvailabilityError(error.message);
    });
    return () => { active = false; };
  }, [open, calendarOpen, property, yearNumber, blocked]);

  function show() {
    requestId.current = crypto.randomUUID();
    setKind("general");
    setMessage("");
    setProperty(properties[0]?.name ?? "");
    setDates({ checkIn: "", checkOut: "" });
    setAgreed(false);
    setCalendarOpen(false);
    setYears({});
    setMonth(currentMonth);
    setSubmitError("");
    setSent(undefined);
    setOpen(true);
    dialog.current?.showModal();
  }

  function shiftMonth(offset: number) {
    setMonth(new Date(Date.UTC(yearNumber, monthNumber - 1 + offset, 1)).toISOString().slice(0, 7));
  }

  function selectable(date: string) {
    if (!blocked || date < today) return false;
    if (dates.checkIn && !dates.checkOut) {
      if (date <= dates.checkIn) return false;
      return !overlapsStay({ checkIn: dates.checkIn, checkOut: date }, Object.values(years).flat());
    }
    return !blocked.some((stay) => stay.checkIn <= date && stay.checkOut > date);
  }

  function pick(date: string) {
    setAgreed(false);
    if (dates.checkIn && !dates.checkOut) {
      setDates({ ...dates, checkOut: date });
      setCalendarOpen(false);
    } else {
      setDates({ checkIn: date, checkOut: "" });
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    setSending(true);
    setSubmitError("");
    try {
      const details = kind === "general" ? { message } : {
        property, ...dates, agreed, cleaningFeeCents: Math.round(quotedFee * 100)
      };
      setSent(await requestJson<{ test: boolean }>("/api/owner-portal/requests", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, id: requestId.current, ...details })
      }));
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : "The request could not be sent.");
    } finally {
      setSending(false);
    }
  }

  return <>
    <button type="button" className="primary-action" onClick={show}><Send size={16} /> Send a request</button>
    <dialog ref={dialog} className="owner-request-dialog" aria-labelledby="owner-request-title"
      onClose={() => setOpen(false)} onCancel={(event) => { if (sending) event.preventDefault(); }}>
      <form className="editor-panel" onSubmit={submit}>
        <h2 id="owner-request-title">Send a request</h2>
        {sent ? <p role="status">{sent.test ? "Test request sent to Ocean Vacations." : "Your request was sent to Ocean Vacations."}</p> : <>
          <label>
            Request type
            <select value={kind} onChange={(event) => {
              setKind(event.target.value === "stay" ? "stay" : "general");
              setCalendarOpen(false);
              setSubmitError("");
            }}>
              <option value="general">General</option>
              <option value="stay" disabled={!properties.length}>Owner Stay Request</option>
            </select>
          </label>
          {kind === "general" ? <label>
            Message
            <textarea rows={5} maxLength={4000} required value={message} onChange={(event) => setMessage(event.target.value)} />
          </label> : <>
            {properties.length > 1 && <label>
              Property
              <select value={property} onChange={(event) => {
                setProperty(event.target.value);
                setYears({});
                setDates({ checkIn: "", checkOut: "" });
                setAgreed(false);
              }}>
                {properties.map(({ name }) => <option key={name} value={name}>{name}</option>)}
              </select>
            </label>}
            <button type="button" className="secondary-action" aria-expanded={calendarOpen} onClick={() => {
              if (!calendarOpen && dates.checkOut) {
                setDates({ checkIn: "", checkOut: "" });
                setAgreed(false);
              }
              setCalendarOpen(!calendarOpen);
            }}><CalendarDays size={16} /> {dates.checkIn && dates.checkOut
              ? `${shortDate(dates.checkIn)} – ${shortDate(dates.checkOut)}` : "Choose check-in and checkout"}</button>
            {calendarOpen && <div className="owner-request-picker">
              <p role="status">{dates.checkIn ? `Check-in ${shortDate(dates.checkIn)}. Choose checkout.` : "Choose check-in."}</p>
              {dates.checkIn && <button type="button" className="text-action" onClick={() => {
                setDates({ checkIn: "", checkOut: "" });
                setAgreed(false);
              }}>Clear dates</button>}
              <div className="owner-request-month">
                <button type="button" className="icon-button" aria-label="Previous month" disabled={month <= currentMonth} onClick={() => shiftMonth(-1)}><ChevronLeft size={18} /></button>
                <strong>{monthLabel.format(new Date(Date.UTC(yearNumber, monthNumber - 1, 1)))}</strong>
                <button type="button" className="icon-button" aria-label="Next month" onClick={() => shiftMonth(1)}><ChevronRight size={18} /></button>
              </div>
              {availabilityError ? <p role="alert">{availabilityError}</p> : !blocked && <p role="status">Checking availability…</p>}
              <div className="owner-request-days">
                {weekdays.map((day) => <span key={day}>{day}</span>)}
                {calendarCells(yearNumber, monthNumber).map(({ day, date }, index) => date
                  ? <button key={date} type="button" aria-label={shortDate(date)} aria-pressed={date === dates.checkIn}
                    disabled={!selectable(date)} onClick={() => pick(date)}>{day}</button> : <span key={index} />)}
              </div>
            </div>}
            <label className="owner-request-agreement">
              <input type="checkbox" checked={agreed} required onChange={(event) => setAgreed(event.target.checked)} />
              I agree to the {money.format(quotedFee)} cleaning fee if my stay is approved.
            </label>
          </>}
          {submitError && <p role="alert" className="message error">{submitError}</p>}
        </>}
        <div className="owner-request-actions">
          <button type="button" className="secondary-action" disabled={sending} onClick={() => dialog.current?.close()}>{sent ? "Close" : "Cancel"}</button>
          {!sent && <button type="submit" className="primary-action"
            disabled={sending || (kind === "general" ? !message.trim() : !property || !dates.checkOut || !agreed)}>
            {sending ? "Sending…" : "Send request"}
          </button>}
        </div>
      </form>
    </dialog>
  </>;
}
