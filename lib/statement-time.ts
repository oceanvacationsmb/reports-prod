const zone = "America/New_York";
const parts = new Intl.DateTimeFormat("en-US", {
  timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23"
});

export function easternInput(date: Date) {
  const p = Object.fromEntries(parts.formatToParts(date).map(part => [part.type, part.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

// Check both Eastern offsets by round trip. Reject skipped or repeated DST minutes.
export function easternInstant(input: string) {
  const matches = ["-04:00", "-05:00"].map(offset => new Date(input + offset))
    .filter(date => Number.isFinite(date.getTime()) && easternInput(date) === input);
  return matches.length === 1 ? matches[0] : undefined;
}

export function easternLabel(instant: string | Date) {
  return new Date(instant).toLocaleString("en-US", {
    timeZone: zone, dateStyle: "medium", timeStyle: "short"
  }) + " ET";
}

export function queueDelay(when: Date, now = Date.now()) {
  return Math.min(5 * 86400, Math.max(0, Math.ceil((when.getTime() - now) / 1000)));
}
