import { connectDb } from "@/lib/db";
import { Owner, Property } from "@/lib/models";
import { getGuestyReservations } from "@/lib/guesty";
import { asPlain } from "@/lib/http";
import { getSettings } from "@/lib/settings";
import { buildPropertyTaxReport } from "@/lib/reporting/report-taxes";
import { periodFromRequest } from "@/lib/reporting/reports";
import { sameProperty } from "@/lib/reporting/report-options";
import { reservationQueryForPeriod } from "@/lib/reporting/reservation-query";
import type { NormalizedReservation, OwnerLike, PropertyLike } from "@/lib/types";
import { ensurePropertyTaxSettings } from "@/lib/ensure-property-tax-settings";

export async function loadTaxReport(month: number, year: number) {
  await connectDb();
  const period = periodFromRequest({ reportKey: "statement", month, year });
  const settings = await getSettings();
  const owners = (asPlain(await Owner.find({ type: "payout", archived: { $ne: true } }).sort({ name: 1 }).lean()) as OwnerLike[])
    .filter(owner => owner.name.trim().toLowerCase() !== "all properties");
  const reservations = new Map<string, NormalizedReservation[]>();
  await Promise.all(owners.map(async owner => {
    const rows = owner.guestyReportUrl || owner.guestyAllPropertiesUrl
      ? await getGuestyReservations(owner, reservationQueryForPeriod(`${period.startDate.slice(0, 4)}-01-01`, `${period.endDate.slice(0, 4)}-12-31`)) : [];
    reservations.set(String(owner._id || owner.id || ""), rows);
  }));
  const names = [...owners.flatMap(o => o.properties || []), ...[...reservations.values()].flatMap(rows => rows.map(r => r.property))];
  await ensurePropertyTaxSettings(names);
  const catalog = asPlain(await Property.find().sort({ name: 1 }).lean()) as PropertyLike[];
  const properties = catalog.filter(p => names.some(name => sameProperty(name, p.name)));
  return { report: buildPropertyTaxReport(owners, reservations, settings, month, year, properties), properties };
}
