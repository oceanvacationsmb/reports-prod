export type StayDates = { checkIn: string; checkOut: string };

export function validStayDate(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const time = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date;
}

export function nyCalendarToday() {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format();
}

export function overlapsStay(request: StayDates, blocked: StayDates[]) {
  return blocked.some((stay) => stay.checkIn < request.checkOut && stay.checkOut > request.checkIn);
}

export function calendarCells(year: number, month: number) {
  const blanks = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: Array<{ day: number | null; date: string | null }> = Array.from({ length: blanks }, () => ({ day: null, date: null }));
  for (let day = 1; day <= lastDay; day++) {
    cells.push({ day, date: new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10) });
  }
  while (cells.length % 7 !== 0) cells.push({ day: null, date: null });
  return cells;
}
