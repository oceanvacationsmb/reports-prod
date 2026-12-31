import type { AppSettings, CalculatedReservation, NormalizedReservation, OwnerLike } from "@/lib/types";
import { buildOwnerReport, ownerStatementPropertyVisible } from "./reports";
import { sameProperty } from "./report-options";

export type TraceOverride = { reservationId: string; values?: Partial<NormalizedReservation>; deleted?: boolean; manual?: boolean };

export function traceReservations(owner: OwnerLike, rows: NormalizedReservation[], overrides: TraceOverride[], settings: AppSettings, property: string, year: number) {
  const byId = new Map(overrides.map(override => [override.reservationId, override]));
  const matching = rows.filter(row => sameProperty(row.property, property) && row.checkIn.startsWith(`${year}-`));
  const effective = rows.filter(row => !byId.get(row.id)?.deleted).map(row => ({ ...row, ...byId.get(row.id)?.values }));
  const target = effective.filter(row => sameProperty(row.property, property) && row.checkIn.startsWith(`${year}-`));
  const months = Array.from({ length: 12 }, (_, index) => {
    const month = index + 1, prefix = `${year}-${String(month).padStart(2, "0")}-`;
    let statement: CalculatedReservation[] = [];
    buildOwnerReport(owner, target, [], settings, { reportKey: "statement", year, month, hideZeroReservations: true,
      captureMonth: (_totals, _figures, _expenses, reservations) => { statement = reservations; } });
    return { month, sourceCount: matching.filter(row => row.checkIn.startsWith(prefix)).length,
      afterOverrides: target.filter(row => row.checkIn.startsWith(prefix)).length, liveStatementCount: statement.length };
  });
  return { sourceRows: rows.length, propertyMatches: matching.length,
    allowedOnStatement: ownerStatementPropertyVisible(owner, property),
    relatedPropertyNames: [...new Set(rows.map(row => row.property).filter(name => name.toUpperCase().includes("400A")))], months,
    reservations: matching.map(row => ({ reservationId: row.id, confirmationCode: row.confirmationCode, guest: row.guestName,
      property: row.property, checkIn: row.checkIn, checkOut: row.checkOut, status: row.status, totalPayout: row.totalPayout,
      deletedOverride: Boolean(byId.get(row.id)?.deleted), hasEdits: Boolean(byId.get(row.id)?.values && Object.keys(byId.get(row.id)!.values!).length) })) };
}
