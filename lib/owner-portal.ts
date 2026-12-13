import { ownerGrossSummaryVisible, ownerReportVisibility, ownerReservationGrossVisible } from "@/lib/owner-report-visibility";
import { ownerStatementHtml, stripReportEditControls, stripStatementOverview } from "@/lib/reporting/sanitize";
import { connectDb } from "@/lib/db";
import { getGuestyReservations } from "@/lib/guesty";
import { reservationQueryForPeriod } from "@/lib/reporting/reservation-query";
import { asPlain } from "@/lib/http";
import { Expense, Owner, Property, ReservationSeen } from "@/lib/models";
import { findFinalStatement, listFinalMonths } from "@/lib/locked-statement-store";
import { calculateReservation, ownerStayCleaningFee } from "@/lib/reporting/formulas";
import { buildOwnerReport, layoutSavedStatement, samePerformanceProperty } from "@/lib/reporting/reports";
import { ownerPortalProperties } from "@/lib/reporting/report-options";
import { getSettings } from "@/lib/settings";
import { loadAnnualAchEntries } from "@/lib/server-annual-ach";
import type { CalculatedReservation, ExpenseLike, NormalizedReservation, OwnerLike, PropertyLike } from "@/lib/types";

const NEW_RESERVATION_DAYS = 14;

function pad(value: number) {
  return String(value).padStart(2, "0");
}

export function ownerPortalPeriod(year: number, month?: number | null) {
  if (!month) {
    return {
      startDate: `${year}-01-01`,
      endDate: `${year}-12-31`
    };
  }

  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    startDate: `${year}-${pad(month)}-01`,
    endDate: `${year}-${pad(month)}-${pad(lastDay)}`
  };
}

function reservationYear(row: NormalizedReservation, fallbackYear: number) {
  const parsed = Number(row.checkIn.slice(0, 4));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallbackYear;
}

async function addFirstSeenStatus(ownerId: string, year: number, rows: NormalizedReservation[]) {
  const reservationIds = [...new Set(rows.map((row) => row.id).filter(Boolean))];
  if (!reservationIds.length) return rows;

  const existingForYear = await ReservationSeen.find({ ownerId, year }).lean() as Array<{
    reservationId: string;
    firstSeenAt: Date;
    baseline?: boolean;
  }>;
  const baselineYear = existingForYear.length === 0;
  const existingIds = new Set(existingForYear.map((entry) => entry.reservationId));
  const missing = rows.filter((row) => !existingIds.has(row.id));

  if (missing.length) {
    const now = new Date();
    await ReservationSeen.bulkWrite(
      missing.map((row) => ({
        updateOne: {
          filter: { ownerId, reservationId: row.id },
          update: {
            $setOnInsert: {
              ownerId,
              reservationId: row.id,
              year: reservationYear(row, year),
              firstSeenAt: now,
              baseline: baselineYear
            }
          },
          upsert: true
        }
      })),
      { ordered: false }
    );
  }

  const seenRows = await ReservationSeen.find({ ownerId, reservationId: { $in: reservationIds } }).lean() as Array<{
    reservationId: string;
    firstSeenAt: Date;
    baseline?: boolean;
  }>;
  const seenById = new Map(seenRows.map((entry) => [entry.reservationId, entry]));
  const recentCutoff = Date.now() - NEW_RESERVATION_DAYS * 86_400_000;

  return rows.map((row) => {
    const seen = seenById.get(row.id);
    const firstSeenAt = seen?.firstSeenAt ? new Date(seen.firstSeenAt) : null;
    return {
      ...row,
      firstSeenAt: firstSeenAt?.toISOString(),
      isNew: Boolean(firstSeenAt && !seen?.baseline && firstSeenAt.getTime() >= recentCutoff)
    };
  });
}

function propertyAddress(property: string, properties: PropertyLike[]) {
  const normalized = property.trim().toLowerCase();
  const match = properties.find((candidate) => candidate.name.trim().toLowerCase() === normalized);
  return match?.reportAddress?.trim() || property;
}

function hasStatementValue(row: CalculatedReservation) {
  return row.isOwnerStay || [row.grossPayout, row.netAccommodation, row.ownerPayoutBeforeExpenses].some((value) => Math.abs(value) >= 0.005);
}

function bookingSource(row: NormalizedReservation) {
  const source = row.source.trim().toLowerCase();
  const platform = row.platform.trim().toLowerCase();
  const combined = `${source} ${platform}`;

  if (combined.includes("airbnb")) return "Airbnb";
  if (combined.includes("vrbo") || combined.includes("homeaway")) return "VRBO";
  if (combined.includes("booking")) return "Booking.com";
  if (combined.includes("direct") || combined.includes("website") || combined.includes("manual")) return "Direct";
  return row.source || row.platform || "Reserved";
}

export type OwnerCalendarRow = {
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


export async function loadOwnerPortal(ownerId: string, year: number, month?: number | null, overview = false) {
  await connectDb();
  const owner = asPlain(await Owner.findById(ownerId).lean()) as OwnerLike | null;
  if (!owner) throw Object.assign(new Error("Owner not found."), { status: 404 });

  // Overview and its PDF always cover the selected year, including older clients sending a month.
  if (overview) month = null;
  const fullYear = ownerPortalPeriod(year);
  const [settings, properties, expenses, fetchedRows, lockedMonths, annualAch] = await Promise.all([
    getSettings(),
    Property.find().select("-cleaningCost").lean(),
    Expense.find({ ownerId }).lean(),
    owner.guestyReportUrl || owner.guestyAllPropertiesUrl
      ? getGuestyReservations(owner, reservationQueryForPeriod(fullYear.startDate, fullYear.endDate))
      : [],
    listFinalMonths(ownerId, year),
    overview || (!month && year === 2026 && owner.type === "payout") ? loadAnnualAchEntries(year, [{ ...owner, _id: ownerId }]) : undefined
  ]);

  const propertyList = asPlain(properties) as PropertyLike[];
  const assigned = ownerPortalProperties(owner);
  const assignedName = (property: string) => assigned.find((name) => samePerformanceProperty(name, property));
  const expenseList = (asPlain(expenses) as ExpenseLike[]).filter((expense) =>
    /^(?:owner|recurring)?$/i.test(expense.property?.trim() || "") || Boolean(assignedName(expense.property)));
  const rows = await addFirstSeenStatus(ownerId, year, fetchedRows.filter((row) => Boolean(assignedName(row.property))));
  const visibility = ownerReportVisibility(owner);
  const report = buildOwnerReport(
    owner,
    rows,
    expenseList,
    settings,
    {
      reportKey: "statement",
      year,
      month: month || undefined,
      calculationSource: "reports",
      readOnly: true,
      hideZeroReservations: true,
      showAccommodationProgress: true,
      statementYearOverview: "owner",
      annualAchEntries: annualAch ? annualAch[ownerId] ?? [] : undefined,
      ownerDetailedStatement: visibility.detailedStatement,
      lockedMonths
    },
    propertyList
  );

  if (month) {
    const finalStatement = await findFinalStatement(ownerId, year, month);
    if (finalStatement?.htmlSnapshot) {
      report.html = layoutSavedStatement(finalStatement.htmlSnapshot, month, report.performanceHtml, report.yearToDateHtml, report.html);
      if (finalStatement.periodLabel) report.periodLabel = finalStatement.periodLabel;
    }
  }

  const reservationGross = ownerReservationGrossVisible(owner);
  const overviewHtml = ownerStatementHtml(report.yearToDateHtml || "", visibility.propertyProgress,
    visibility.detailedStatement, ownerGrossSummaryVisible(owner), reservationGross);
  report.html = stripReportEditControls(ownerStatementHtml(stripStatementOverview(report.html), visibility.propertyProgress, visibility.detailedStatement, false, reservationGross));
  delete report.performanceHtml;
  delete report.yearToDateHtml;
  delete report.summary.bookedNights;
  if (!reservationGross) delete report.summary.grossPayout;

  const calendarRows = rows
    .map((row) => calculateReservation(row, owner, settings, { calculationSource: "reports" }))
    .filter(hasStatementValue)
    .sort((a, b) => a.checkIn.localeCompare(b.checkIn) || a.id.localeCompare(b.id))
    .map<OwnerCalendarRow>((row) => ({
      id: row.id,
      property: assignedName(row.property) || row.property,
      propertyAddress: propertyAddress(row.property || "Unassigned", propertyList),
      guestName: row.guestName,
      checkIn: row.checkIn,
      checkOut: row.checkOut,
      sourceLabel: bookingSource(row),
      isOwnerStay: row.isOwnerStay,
      isNew: Boolean(row.isNew)
    }));

  const calendarProperties = assigned
    .map((name) => ({ name, address: propertyAddress(name, propertyList), cleaningFee: ownerStayCleaningFee(owner, name) }));

  return {
    owner: {
      id: String(owner._id || owner.id || ""),
      name: owner.name,
      hide1099: /^eran maron$/i.test(owner.name.trim()),
      greetingName: owner.portalGreetingName?.trim() || "",
      email: owner.email || "",
      cleaningFee: Math.max(0, Number(owner.cleaningFee) || 0)
    },
    report: { ...report, overviewHtml },
    calendarRows,
    calendarProperties
  };
}
