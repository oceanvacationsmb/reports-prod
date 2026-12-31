import { statementChargesHeading, explainNetAccommodation, inlineSavedNetExplanation, stripStatementOverview } from "@/lib/reporting/sanitize";
import { hasFullYearPropertyProgress, ownerGrossSummaryVisible, ownerReservationGrossVisible } from "@/lib/owner-report-visibility";
import crypto from "crypto";
import { isLora12014, isMike20427, isMikePestRange, ownerSchedule } from "@/lib/reporting/owner-schedule";
import type { AppSettings, CalculatedReservation, ExpenseLike, NormalizedReservation, OwnerLike, PropertyLike, ReportKey } from "@/lib/types";
import { calculateReservation, usesPayoutNet, pmcPercent, pmcRateLabel } from "@/lib/reporting/formulas";
import { datedCleaningCost } from "@/lib/reporting/cleaning-costs";
import { griAssignedProperties, ownerPortalProperties, ownerStatementAssignedProperties, reportPropertyChoices, sameProperty } from "@/lib/reporting/report-options";
import { creditedLock, creditedRecurring } from "./approved-closeouts";
import { type FinalMonthInput, type StatementProperty } from "@/lib/locked-statements";
import { localityLine, postalAddressFromProperty, singleLineAddress } from "@/lib/reporting/property-address";
import { buildAnnual1099, buildOwner1099, normalizeBasis, propertySplitsFromSnapshot, renderAnnual1099 } from "@/lib/reporting/ten-ninety-nine";
import { cleaningPaymentKey, confirmedCleaningPayment, usesEranCleaningSplit, type CleaningPaymentSplit } from "@/lib/eran-cleaning";
import type { TenNinetyNineBasis } from "@/lib/types";
import { annualOwnerDisplayName, annualOwnerPickerLabel, archivedManagementMonths, buildOwnerPaymentCheck, eligibleForAnnual1099, showsAnnualDirectVrbo, dateValue, isFormer11315Owner, type AnnualAchEntry } from "@/lib/reporting/annual-source-import";

import { annualPaymentReceiptHtml } from "@/lib/reporting/annual-payment-receipt";
import { stripAnnualCreditDetails } from "@/lib/reporting/sanitize";

export type ReportRequest = {
  reportKey: ReportKey;
  ownerId?: string | null;
  startDate?: string;
  endDate?: string;
  month?: number;
  year?: number;
  summaryView?: "ach";
  current1099?: boolean;
  annualRecipientCopy?: boolean;
  annualAchEntries?: Omit<AnnualAchEntry, "timestamp">[];
  annualAchWaiver?: number;
  annualOwnerTaxId?: { type: "EIN" | "SSN"; value: string } | null;
  captureAccountantPage?: (page: import("./accountant-pdf").AccountantPage) => void;
  captureMonth?: (values: Record<string, number>, figures: StatementProperty[], expenses: ExpenseLike[], reservations: CalculatedReservation[]) => void;
  statementAmounts?: Map<string, number>;
  statementSnapshots?: Map<string, string>;
  property?: string;
  calculationSource?: "reports" | "portal";
  readOnly?: boolean;
  hideZeroReservations?: boolean;
  showAccommodationProgress?: boolean;
  ownerDetailedStatement?: boolean;
  statementYearOverview?: "admin" | "owner";
  overviewThroughMonth?: number;
  recurringOverride?: { label: string; amount: number }[];
  lockedMonths?: FinalMonthInput[];
  tenNinetyNineBasis?: TenNinetyNineBasis;
};

export function annualAchHistoryHtml(
  entries: Omit<AnnualAchEntry, "timestamp">[] = [],
  year: number,
  summary: Record<string, number | string>,
  ownerName?: string
) {
  const transactions = entries.map((entry) => ({ ...entry, timestamp: dateValue(entry.date) }))
    .sort((a, b) => a.timestamp - b.timestamp);
  const payment = buildOwnerPaymentCheck(year, summary, transactions, ownerName);
  const completedNet = payment.processedNet;
  const included = payment.months.slice(payment.firstMonth - 1, payment.lastMonth).flatMap((month) => month.transactions);
  const prior = transactions.filter(e => e.statementPeriod && !e.statementPeriod.startsWith(year + "-") &&
    new Date(e.timestamp).getFullYear() === year);
  const carry = prior.length ? '<section class="report-document annual-ach-section"><h3>Prior-year ACH processed in ' + year +
    '</h3><p>Included in the original statement year. Excluded from this year\'s net ACH.</p>' +
    prior.map(e => '<p>' + escapeHtml(e.date) + ' - ' + escapeHtml(e.statementPeriod!) + ' - ' +
      (e.kind === "draft" ? "Draft " : "Payout ") + formatMoney(e.amount / 100) + (e.returned ? ' - Returned ' + escapeHtml(e.returned) : '') + '</p>').join("") + '</section>' : "";
  if (!included.length) return carry || '<section class="report-document annual-ach-section"><h3>ACH transactions</h3><p>No ACH transactions on file for this period.</p></section>';
  const rows = [...included].sort((a, b) => a.timestamp - b.timestamp)
    .map((entry) => `<tr><td>${escapeHtml(entry.date)}</td><td>${entry.cleaningSplit ? "Mid-month cleaning draft" : entry.kind === "draft" ? "Draft" : "Payout"}</td>
      <td>${formatMoney((entry.kind === "draft" ? -entry.amount : entry.amount) / 100)}</td>
      <td>${entry.returned ? "Returned " + escapeHtml(entry.returned) : entry.pending ? "Pending" : "Processed"}</td></tr>`).join("");
  return `<section class="report-document annual-ach-section"><h3>ACH transactions</h3><div class="table-wrap"><table>
    <thead><tr><th>Date</th><th>Transaction</th><th>Amount</th><th>Status</th></tr></thead>
    <tbody>${rows}</tbody>
    <tfoot><tr><th colspan="2">Net ACH received</th><td>${formatMoney(completedNet / 100)}</td><td></td></tr></tfoot>
    </table></div></section>` + carry;
}

type ReportResult = {
  instructions?: import("./ach-records").Instruction[];
  internalPaf?: number;
  performanceHtml?: string;
  yearToDateHtml?: string;
  netReviewHtml?: string;
  cleaningSplit?: CleaningPaymentSplit;
  title: string;
  periodLabel: string;
  html: string;
  summary: Record<string, number | string>;
};

export type AdminIncomeTotals = {
  companyIncome: number;
  cleaningGain: number;
  cleaningCostMissing: number;
  grossPayout: number;
  cleaning: number;
  netAccommodation: number;
  pmc: number;
  websiteVrboFee: number;
  taxes: number;
  cardFees: number;
  expenses: number;
  recurringCharges: number;
  ownerPayout: number;
  bookedNights: number;
  stays: number;
};

export type AdminIncomeOwnerRow = AdminIncomeTotals & {
  ownerId: string;
  owner: string;
  ownerType: OwnerLike["type"];
  properties: number;
};

export type AdminIncomePropertyRow = AdminIncomeTotals & {
  ownerId: string;
  owner: string;
  ownerLabel?: string;
  cleaningCost?: number;
  previousCleaningCost?: number;
  property: string;
  address: string;
  area: string;
};

export type AdminIncomeMonthRow = AdminIncomeTotals & {
  month: number;
  label: string;
};

export type AdminIncomeData = {
  periodLabel: string;
  summary: AdminIncomeTotals;
  monthly: AdminIncomeMonthRow[];
  owners: AdminIncomeOwnerRow[];
  properties: AdminIncomePropertyRow[];
};

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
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

export function formatMoney(value: number) {
  return money.format(value || 0);
}

function formatShortDate(value?: string) {
  const date = parseDate(value);
  if (!date) return value || "";
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  const year = date.getUTCFullYear();
  return `${month}-${day}-${year}`;
}

function escapeHtml(value: unknown) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function safeHttpUrl(value: unknown) {
  const text = String(value || "").trim();
  if (!text) return "";
  if (/^\/api\/invoices\/[a-f0-9]{24}$/i.test(text)) return text;
  try {
    const url = new URL(text);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : "";
  } catch {
    return "";
  }
}

function parseDate(value?: string) {
  if (!value) return null;
  const text = value.trim();
  const usDate = text.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  const normalized = usDate
    ? `${usDate[3]}-${usDate[1].padStart(2, "0")}-${usDate[2].padStart(2, "0")}`
    : text;
  const date = new Date(`${normalized}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function periodFromRequest(request: ReportRequest) {
  if (request.reportKey === "splitCleaning") {
    const startDate = request.startDate || `${request.year || new Date().getUTCFullYear()}-01-01`;
    const endDate = request.endDate || `${request.year || new Date().getUTCFullYear()}-12-31`;
    return { startDate, endDate, label: `${formatShortDate(startDate)} - ${formatShortDate(endDate)}` };
  }

  if (request.startDate && request.endDate) {
    return { startDate: request.startDate, endDate: request.endDate, label: `${request.startDate} to ${request.endDate}` };
  }

  const year = request.year || new Date().getUTCFullYear();
  if (request.reportKey === "1099") {
    return { startDate: `${year}-01-01`, endDate: `${year}-12-31`, label: String(year) };
  }

  if (request.month) {
    const start = new Date(Date.UTC(year, request.month - 1, 1));
    const end = new Date(Date.UTC(year, request.month, 0));
    const startLabel = start.toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
    const endLabel = end.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
    return {
      startDate: start.toISOString().slice(0, 10),
      endDate: end.toISOString().slice(0, 10),
      label: `${startLabel} - ${endLabel}`
    };
  }

  return { startDate: `${year}-01-01`, endDate: `${year}-12-31`, label: String(year) };
}

function inPeriod(row: NormalizedReservation, startDate: string, endDate: string) {
  const date = parseDate(row.checkIn);
  const start = parseDate(startDate);
  const end = parseDate(endDate);
  if (!start || !end) return true;
  if (!date) return false;
  return date >= start && date <= end;
}

function expenseInPeriod(expense: ExpenseLike, startDate: string, endDate: string) {
  const date = new Date(Date.UTC(expense.year, expense.month - 1, 1));
  const start = parseDate(startDate);
  const end = parseDate(endDate);
  if (!start || !end) return true;
  return date >= new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1)) && date <= end;
}

function overlaps(startA: string, endA: string, startB: string, endB: string) {
  const a1 = parseDate(startA);
  const a2 = parseDate(endA);
  const b1 = parseDate(startB);
  const b2 = parseDate(endB);
  if (!a1 || !a2 || !b1 || !b2) return false;
  return a1 <= b2 && b1 <= a2;
}

export function recurringExpenses(owner: OwnerLike, startDate: string, endDate: string, applyStatementOverrides = false) {
  return recurringResult(owner, startDate, endDate, applyStatementOverrides).lines;
}

function recurringResult(owner: OwnerLike, startDate: string, endDate: string, applyStatementOverrides: boolean) {
  const { startMonth, ranges } = ownerSchedule(owner);
  const omittedMonths = new Set<number>();
  if (startMonth && startDate < `${startMonth}-01`) {
    startDate = `${startMonth}-01`;
    if (startDate > endDate) return { lines: [], omittedMonths };
  }
  const charges: ExpenseLike[] = [];
  const start = parseDate(startDate);
  const end = parseDate(endDate);
  const year = start?.getUTCFullYear() || new Date().getUTCFullYear();
  const month = start ? start.getUTCMonth() + 1 : 1;
  const recurringMonths: Array<{ month: number; year: number }> = [];

  if (start && end) {
    const cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
    const last = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1));
    while (cursor <= last) {
      recurringMonths.push({ month: cursor.getUTCMonth() + 1, year: cursor.getUTCFullYear() });
      cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }
  } else {
    recurringMonths.push({ month, year });
  }

  for (const [index, charge] of (owner.recurringCharges || []).entries()) {
    for (const periodMonth of recurringMonths) {
      charges.push({
        _id: `recurringCharges:${index}:${periodMonth.year}-${periodMonth.month}`,
        ownerId: String(owner._id || owner.id || ""),
        property: "Recurring",
        type: charge.label,
        amount: charge.amount,
        month: periodMonth.month,
        year: periodMonth.year,
        vendor: "Recurring",
        notes: "Base recurring charge"
      });
    }
  }

  for (const [index, charge] of (owner.monthlyRecurringCharges || []).entries()) {
    for (const periodMonth of recurringMonths) {
      charges.push({
        _id: `monthlyRecurringCharges:${index}:${periodMonth.year}-${periodMonth.month}`,
        ownerId: String(owner._id || owner.id || ""),
        property: "Recurring",
        type: charge.label,
        amount: charge.amount,
        month: periodMonth.month,
        year: periodMonth.year,
        vendor: "Recurring",
        notes: "Monthly recurring charge"
      });
    }
  }

  for (const [index, charge] of (owner.specificDateRecurringCharges || []).entries()) {
    const chargeDate = new Date(Date.UTC(year, charge.month - 1, charge.day));
    if (start && end && (chargeDate < start || chargeDate > end)) continue;
    charges.push({
      _id: `specificDateRecurringCharges:${index}`,
      ownerId: String(owner._id || owner.id || ""),
      property: "Recurring",
      type: charge.label,
      amount: charge.amount,
      month: charge.month,
      year,
      vendor: "Recurring",
      notes: `Recurring on ${charge.month}/${charge.day}`
    });
  }

  for (const [index, charge] of ranges.entries()) {
    for (const period of charge.schedule ? recurringMonths : [{ year, month }]) {
      const monthStart = new Date(Date.UTC(period.year, period.month - 1, 1)).toISOString().slice(0, 10);
      const monthEnd = new Date(Date.UTC(period.year, period.month, 0)).toISOString().slice(0, 10);
      const periodStart = charge.schedule && monthStart > startDate ? monthStart : startDate;
      const periodEnd = charge.schedule && monthEnd < endDate ? monthEnd : endDate;
      const from = Number(charge.startDate.slice(5, 7));
      const through = Number(charge.endDate.slice(5, 7));
      const applies = charge.schedule === "annual"
        ? from <= through
          ? from <= period.month && period.month <= through
          : from <= period.month || period.month <= through
        : overlaps(charge.startDate, charge.endDate, periodStart, periodEnd);
      if (!applies) continue;
      charges.push({
        _id: `dateRangeRecurringCharges:${index}`,
        ownerId: String(owner._id || owner.id || ""),
        property: "Recurring",
        type: charge.label,
        amount: charge.amount,
        ...period,
        vendor: "Recurring",
        notes: charge.schedule === "annual" ? `${monthLabels[from - 1]} to ${monthLabels[through - 1]} each year` : `${charge.startDate} to ${charge.endDate}`
      });
    }
  }

  // Keep the original rule indices and dated override keys. A deleted monthly service
  // must not suppress the remaining dated service, and vice versa.
  const mike = isMike20427(owner.name);
  const monthly = new Set<number>();
  const dated = new Set<ExpenseLike>();
  function track(line: ExpenseLike, source: string) {
    if (mike && line.year === 2026 && line.amount === 45 && line.type.trim().toLowerCase() === "pest control") {
      const [kind, index] = source.split(":");
      if (kind === "monthlyRecurringCharges") monthly.add(line.month);
      if (kind === "dateRangeRecurringCharges" && isMikePestRange(ranges[Number(index)])) dated.add(line);
    }
    return line;
  }

  const rules = {
    recurringCharges: owner.recurringCharges || [],
    monthlyRecurringCharges: owner.monthlyRecurringCharges || [],
    specificDateRecurringCharges: owner.specificDateRecurringCharges || [],
    dateRangeRecurringCharges: ranges
  };
  const adjusted = charges.flatMap((charge) => {
    if (!applyStatementOverrides) return [track(charge, charge._id!)];
    const [kind, index] = charge._id!.split(":");
    const items = rules[kind as keyof typeof rules];
    const signature = (item: (typeof items)[number]) => JSON.stringify([
      item.label, item.amount, "month" in item ? item.month : null, "day" in item ? item.day : null,
      "startDate" in item ? [item.startDate, item.endDate, item.schedule] : null
    ]);
    const identity = signature(items[Number(index)]);
    const duplicate = items.slice(0, Number(index)).filter((item) => signature(item) === identity).length;
    const hash = crypto.createHash("sha256").update(JSON.stringify([kind, identity, duplicate])).digest("hex");
    const key = `${charge.year}-${charge.month}-${hash}`;
    const adjustment = owner.recurringStatementOverrides?.[key];
    if (adjustment?.deleted) return [];
    return [track({
      ...charge,
      _id: `recurring:${key}`,
      type: adjustment?.type ?? charge.type,
      amount: adjustment?.amount ?? charge.amount,
      notes: adjustment?.notes ?? charge.notes
    }, charge._id!)];
  });
  const unique = adjusted.filter(line => {
    if (!dated.has(line) || !monthly.has(line.month)) return true;
    omittedMonths.add(line.month);
    return false;
  });
  const lines = applyStatementOverrides && recurringMonths.length === 1
    ? creditedRecurring(owner.name, year, month, unique) : unique;
  return { lines, omittedMonths };
}

// Reconcile only the existing owner credits that offset this exact duplicate.
// Work on report copies so the saved expense, ACH history and locked copies stay intact.
function reconcilePestCredits(owner: OwnerLike, expenses: ExpenseLike[], applyOverrides: boolean) {
  if (!isMike20427(owner.name)) return expenses;
  const matched = expenses.filter(expense => {
    if (expense.year !== 2026 || expense.month < 7 || expense.month > 11 ||
        expense.property.trim().toLowerCase() !== "owner" || expense.type.trim().toLowerCase() !== "credit" ||
        !/^owner credit for verified 2026 net ACH overpayment\b/i.test(expense.notes?.trim() ?? "") ||
        !(expense.amount === -45 || (expense.month === 10 && expense.amount === -145))) return false;
    return true;
  });
  return expenses.flatMap(expense => {
    if (!matched.includes(expense) || matched.filter(line => line.month === expense.month).length !== 1) return [expense];
    const period = periodFromRequest({ reportKey: "statement", year: expense.year, month: expense.month });
    if (!recurringResult(owner, period.startDate, period.endDate, applyOverrides).omittedMonths.has(expense.month))
      return [expense];
    if (expense.amount === -45) return [];
    return [{ ...expense, _id: undefined, amount: expense.amount + 45,
      notes: "Remaining owner credit after removing duplicate $45 pest control charge" }];
  });
}

function matchesGriListing(listing: string, selectedProperty: string) {
  return sameProperty(listing, selectedProperty) ||
    (sameProperty(selectedProperty, "MB - Tuscan C") && sameProperty(listing, "MB-TUS-CR")) ||
    (sameProperty(selectedProperty, "NMB - 1704") && sameProperty(listing, "NMB - 1704 Perrin")) ||
    (sameProperty(selectedProperty, "NMB - 1705") && sameProperty(listing, "NMB - 1705 Holly"));
}

export function samePerformanceProperty(left: string, right: string) {
  return matchesGriListing(left, right) || matchesGriListing(right, left);
}

function performanceListings(owner: OwnerLike, observed: string[]) {
  const assigned = reportPropertyChoices(griAssignedProperties(owner));
  if (owner.name.trim().toUpperCase() === "ERAN MARON") {
    for (const historical of ownerStatementAssignedProperties(owner)) {
      if (observed.some(listing => samePerformanceProperty(listing, historical)) &&
          !assigned.some(listing => samePerformanceProperty(listing, historical))) assigned.push(historical);
    }
  }
  const listings = assigned.length ? assigned : reportPropertyChoices(observed);
  return listings.filter((listing, index) => !listings.slice(0, index).some((earlier) => samePerformanceProperty(earlier, listing)));
}

export function ownerStatementPropertyVisible(owner: OwnerLike, property: string) {
  if (owner.name.trim().toUpperCase() !== "ERAN MARON" || !owner.properties?.length) return true;
  return ownerStatementAssignedProperties(owner).some((active) => samePerformanceProperty(property, active));
}

function propertyRevenueTarget(owner: OwnerLike, property: string) {
  return owner.propertyRevenueProjections?.find((target) => samePerformanceProperty(target.property, property))?.amount ?? 0;
}

function filterRows(rows: NormalizedReservation[], request: ReportRequest, startDate: string, endDate: string) {
  return rows
    .filter((row) => {
      const propertyOk = !request.property || (request.reportKey === "gri" ? matchesGriListing(row.property, request.property) : row.property === request.property);
      return propertyOk && inPeriod(row, startDate, endDate);
    })
    .sort((a, b) => {
      const aTime = parseDate(a.checkIn)?.getTime() ?? Number.MAX_SAFE_INTEGER;
      const bTime = parseDate(b.checkIn)?.getTime() ?? Number.MAX_SAFE_INTEGER;
      return aTime - bTime || a.checkOut.localeCompare(b.checkOut) || a.id.localeCompare(b.id);
    });
}

function filterExpenses(expenses: ExpenseLike[], request: ReportRequest, startDate: string, endDate: string) {
  return expenses.filter((expense) => {
    const propertyOk = !request.property || expense.property === request.property || expense.property === "Recurring";
    return propertyOk && expenseInPeriod(expense, startDate, endDate);
  });
}

function editActions(
  kind: "reservation" | "expense" | "recurring",
  id?: string,
  options: { allowDelete?: boolean; readOnly?: boolean } = {}
) {
  if (!id || options.readOnly) return "";
  return `
    <td class="row-actions">
      <button type="button" data-report-action="edit" data-report-kind="${kind}" data-report-id="${escapeHtml(id)}">Edit</button>
      ${options.allowDelete === false ? "" : `<button type="button" data-report-action="delete" data-report-kind="${kind}" data-report-id="${escapeHtml(id)}">Delete</button>`}
    </td>
  `;
}

function totals(
  rows: CalculatedReservation[],
  expenses: ExpenseLike[],
  recurring: ExpenseLike[] = [],
  ownerStayTotal = 0
) {
  const expenseTotal = expenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
  const recurringTotal = recurring.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
  const chargeTotal = expenseTotal + recurringTotal;
  const guestRows = rows.filter((row) => !row.isOwnerStay);
  const ownerPayoutBeforeCharges = guestRows.reduce((sum, row) => sum + row.ownerPayoutBeforeExpenses, 0);
  return {
    reservations: rows.length,
    bookedNights: rows.reduce((sum, row) => sum + row.nights, 0),
    grossPayout: rows.reduce((sum, row) => sum + row.grossPayout, 0),
    netAccommodation: rows.reduce((sum, row) => sum + row.netAccommodation, 0),
    cleaning: rows.reduce((sum, row) => sum + row.cleaning, 0),
    taxes: rows.reduce((sum, row) => sum + row.taxes, 0),
    websiteVrboFee: rows.reduce((sum, row) => sum + row.websiteVrboFee, 0),
    pmc: rows.reduce((sum, row) => sum + row.pmc, 0),
    ownerPayout: ownerPayoutBeforeCharges - chargeTotal - ownerStayTotal,
    expenses: expenseTotal,
    recurringCharges: recurringTotal,
    draftDue: guestRows.reduce((sum, row) => sum + (row.manualAmountDue ?? row.pmc + row.cleaning + row.websiteVrboFee), 0) + chargeTotal + ownerStayTotal
  };
}

type PropertyPerformance = {
  property?: string;
  gross: number;
  directVrboDeposit?: number;
  directVrboNetAfterCleaning?: number;
  projected: number;
  accommodation?: { current: number | null; yearToDate: number | null };
};

function propertyPerformanceTotals(items: PropertyPerformance[]) {
  const sum = (key: "gross" | "projected") => items.reduce((total, item) => total + Math.round(item[key] * 100), 0) / 100;
  return { gross: sum("gross"), projected: sum("projected"), comparable: items.every((item) => item.projected > 0) };
}

function propertyPerformanceHtml(items: PropertyPerformance[], accommodationMonth?: string, address?: string, fullYear = false) {
  const total = propertyPerformanceTotals(items);
  const grossLabel = fullYear ? "Full-Year Gross Rental" : "Gross Rental So Far";
  const showAccommodation = items.some((item) => item.accommodation);
  const accommodationAmounts = (amounts?: PropertyPerformance["accommodation"]) => {
    const value = (amount: number | null | undefined) => typeof amount === "number" ? formatMoney(amount) : "—";
    return `<span class="accommodation-current">${accommodationMonth ? `${escapeHtml(accommodationMonth)} ` : ""}<strong>${value(amounts?.current)}</strong></span>
      ${accommodationMonth ? `<small>Year to date ${value(amounts?.yearToDate)}</small>` : ""}`;
  };
  const sumAccommodation = (key: "current" | "yearToDate") => {
    const amounts = items.map((item) => item.accommodation?.[key]);
    return amounts.every((amount) => typeof amount === "number")
      ? amounts.reduce<number>((sum, amount) => sum + Math.round(Number(amount) * 100), 0) / 100 : null;
  };
  const target = (gross: number, projected: number) => {
    if (projected <= 0) return "";
    const difference = Math.round((gross - projected) * 100) / 100;
    if (difference > 0 && !showAccommodation) return "";
    const status = difference === 0 ? "✓ Target reached"
      : showAccommodation ? `${difference > 0 ? "+" : "-"}${formatMoney(Math.abs(difference))}`
      : `${formatMoney(-difference)} below target`;
    return `<small class="property-target-status${difference >= 0 ? " reached" : ""}">${status}</small>`;
  };
  const compactOverage = (amount: number) => amount >= 1000
    ? `+${Number((amount / 1000).toFixed(1))}k` : `+${formatMoney(amount)}`;
  const progress = (gross: number, projected: number) => {
    if (projected <= 0) return "";
    const max = Math.max(projected, gross);
    const overage = Math.round((gross - projected) * 100) / 100;
    const hasOverage = overage > 0;
    const overageLabel = compactOverage(overage);
    const label = projected % 1000 === 0 ? `${projected / 1000}k` : formatMoney(projected);
    return `<div class="gross-progress${hasOverage ? " has-overage" : ""}" style="--gross-target-position:${projected / max * 100}%">
      <div class="gross-progress-track">
        <progress aria-label="Gross revenue progress" aria-valuetext="${formatMoney(gross)} against a target of ${formatMoney(projected)}" max="${max}" value="${Math.max(0, gross)}"></progress>
        ${hasOverage ? '<span class="gross-progress-overage" aria-hidden="true"></span>' : ""}
        <span class="gross-progress-target" aria-hidden="true"></span>
      </div>
      <div class="gross-progress-label-row">
        <small class="gross-progress-label">${label}</small>
        ${hasOverage ? `<div class="gross-progress-overage-label-area">
          <small class="gross-progress-overage-label" aria-label="+${formatMoney(overage)} above projection" title="+${formatMoney(overage)}">${overageLabel}</small>
        </div>` : ""}
      </div>
    </div>`;
  };
  const content = items.some((item) => item.property) ? `<div class="table-wrap property-performance-table"><table>
    <thead><tr><th>Property</th><th>Projected Gross</th><th>${grossLabel}</th>${showAccommodation ? "<th>Net Accommodation</th>" : ""}</tr></thead>
    <tbody>${items.map(({ property, gross, projected, accommodation }) => `<tr>
      <th scope="row">${escapeHtml(property)}</th><td>${projected > 0 ? formatMoney(projected) : "—"}</td>
      <td><strong>${formatMoney(gross)}</strong>${target(gross, projected)}${progress(gross, projected)}</td>
      ${showAccommodation ? `<td>${accommodationAmounts(accommodation)}</td>` : ""}
    </tr>`).join("")}</tbody>
    <tfoot><tr><th scope="row">Total</th><td>${total.projected > 0 ? formatMoney(total.projected) : "—"}</td>
      <td><strong>${formatMoney(total.gross)}</strong>${total.comparable ? target(total.gross, total.projected) + progress(total.gross, total.projected) : ""}</td>
      ${showAccommodation ? `<td>${accommodationAmounts({ current: sumAccommodation("current"), yearToDate: sumAccommodation("yearToDate") })}</td>` : ""}
    </tr></tfoot></table></div>` : items.map(({ gross, projected, accommodation, directVrboDeposit, directVrboNetAfterCleaning }) => {
    const recordedNet = accommodation?.yearToDate;
    const directVrboNetNote = directVrboNetAfterCleaning === undefined ? "" :
      `<small class="property-direct-vrbo-note">+${formatMoney(directVrboNetAfterCleaning)} Vrbo paid to owner after cleaning</small>${typeof recordedNet === "number"
        ? `<small>Year to date with direct Vrbo ${formatMoney(recordedNet + directVrboNetAfterCleaning)}</small>` : ""}`;
    return `
    <div class="metric-grid">
      <div class="metric"><span>Projected Gross Revenue</span><strong>${projected > 0 ? formatMoney(projected) : "—"}</strong></div>
      <div class="metric"><span>${grossLabel}</span><strong>${formatMoney(gross)}</strong>${target(gross, projected)}${directVrboDeposit ? `<small class="property-direct-vrbo-note">Includes ${formatMoney(directVrboDeposit)} Vrbo paid to owner</small>` : ""}</div>
      ${showAccommodation ? `<div class="metric"><span>Net Accommodation</span>${accommodationAmounts(accommodation)}${directVrboNetNote}</div>` : ""}
    </div>
    ${progress(gross, projected)}`;
  }).join("");
  return `<section id="property-performance" class="property-performance"${showAccommodation ? ' data-accommodation-progress="true"' : ""} aria-label="Property performance">
    <h2>Property Performance</h2>
    ${address ? `<p class="property-performance-address">${escapeHtml(address)}</p>` : ""}
    ${content}
    <small>Gross rental includes applicable taxes, fees, and booking channel commissions before deductions.</small>
  </section>`;
}

function eranCleaningSplitHtml(split: CleaningPaymentSplit) {
  const amount = (cents: number) => formatMoney(cents / 100);
  const balance = split.monthTotalCents - (split.confirmedCents ?? 0);
  return `<section class="property-section cleaning-payment-split" aria-label="Cleaning payment schedule">
    <h2>Cleaning Payment Schedule</h2>
    <div class="table-wrap"><table><thead><tr><th>Cleaning payment</th><th>Due / processed date</th><th>Amount</th></tr></thead>
    <tbody>
      <tr><th scope="row">Check-ins from the 1st through the 15th</th><td>${formatShortDate(split.midMonthDueDate)}</td><td>${amount(split.firstPaymentCents)}</td></tr>
      <tr><th scope="row">Confirmed mid-month payment</th><td>${split.processed ? formatShortDate(split.processed) : ""}</td><td>${split.confirmedCents === null ? "Pending confirmation" : amount(split.confirmedCents)}</td></tr>
      <tr><th scope="row">Remaining cleaning balance in next draft</th><td>${formatShortDate(split.finalDueDate)}</td><td><strong>${amount(balance)}</strong></td></tr>
    </tbody></table></div>
  </section>`;
}

export function statementSummaryHeading(month?: number) {
  return `<h2 class="statement-month-summary">${monthLabels[(month ?? 0) - 1] || "Full Year"} Summary</h2>`;
}

function ownerMailingAddressHtml(owner: Pick<OwnerLike, "mailingAddress">) {
  const address = owner.mailingAddress?.trim();
  return address ? `<address class="annual-owner-mailing-address" aria-label="Owner mailing address">${address.split(/\r?\n/).map(escapeHtml).join("<br>")}</address>` : "";
}

function positionStatementNetNote(html: string, payout: boolean) {
  const clean = html.replace(/<div class="net-accommodation-note">[\s\S]*?<\/div>/g, "");
  return payout ? clean.replace(/<dl class="payout-statement-lines payout-monthly-lines"[^>]*>[\s\S]*?<\/dl>/,
    explainNetAccommodation) : clean;
}

const propertyPerformanceBox = /<!-- owner-statement-gross-start -->[\s\S]*?<!-- owner-statement-gross-end -->/;
const adminYearGrossSection = /<!-- admin-year-gross-start -->[\s\S]*?<!-- admin-year-gross-end -->/;

function visitStatementExpenses(html: string, rowLink: (fields: string[], property: string, id: string, link: string) => string) {
  const parts = /<section class="property-section"[^>]*>|<h2[^>]*>[^<]*<\/h2>|<summary[^>]*>[\s\S]*?<\/summary>|<table\b[^>]*>[\s\S]*?<\/table>/gi;
  let property = "";
  let recurring = false;
  return html.replace(parts, (part) => {
    if (part.startsWith("<section")) { property = ""; recurring = false; }
    if (part.startsWith("<h2")) property = part.replace(/<[^>]+>/g, "").trim();
    if (part.startsWith("<summary")) recurring = />Recurring Charges\s*</i.test(part);
    if (recurring || !part.startsWith("<table")) return part;
    const head = part.match(/<thead>[^]*?<\/thead>/)?.[0] || "";
    if (!["Type", "Note", "Vendor", "Amount"].every((name) => head.includes(`<th>${name}</th>`))) return part;

    const hasProperty = head.includes("<th>Property</th>");
    const hasInvoice = head.includes("<th>Invoice</th>");
    const invoiceIndex = hasProperty ? 5 : 4;
    const hasActions = head.includes("<th>Actions</th>");
    let restored = false;
    const updated = part.replace(/<tbody>[^]*?<\/tbody>/g, (body) =>
      body.replace(/<tr\b[^>]*>([^]*?)<\/tr>/g, (row, content: string) => {
        const cells = Array.from(content.matchAll(/<td\b[^>]*>([^]*?)<\/td>/g));
        if (cells.length !== invoiceIndex + Number(hasInvoice) + Number(hasActions)) return row;
        const fields = cells.slice(0, invoiceIndex).map((cell) => cell[1].trim());
        const rowProperty = hasProperty ? fields.shift()! : property;
        const id = row.match(/(?:data-expense-id|data-report-id)="([a-f0-9]{24})"/i)?.[1] || "";
        const existing = hasInvoice ? cells[invoiceIndex][1] : "";
        const link = rowLink(fields, rowProperty, id, existing);
        if ((!link && hasInvoice) || existing.trim()) return row;
        restored ||= Boolean(link);
        if (hasInvoice) {
          const cell = cells[invoiceIndex];
          const index = cell.index!;
          return row.replace(content, () => content.slice(0, index) + `<td>${link}</td>` + content.slice(index + cell[0].length));
        }
        return hasActions ? row.replace(cells.at(-1)![0], (actions) => `<td>${link}</td>${actions}`) :
          row.replace("</tr>", `<td>${link}</td></tr>`);
      }));
    if (!restored) return part;
    if (hasInvoice) return updated;
    return updated.replace("<th>Amount</th>", "<th>Amount</th><th>Invoice</th>")
      .replace(/(<tfoot>[^]*?)(<td><\/td>)?(<\/tr><\/tfoot>)/, (_footer, start, actions, end) =>
        `${start}<td></td>${actions || ""}${end}`);
  });
}

// Restore attachment links without rebuilding the historical expense rows or totals.
export function restoreStatementInvoiceLinks(saved: string, current: string) {
  const byId = new Map<string, string>();
  const byRow = new Map<string, Array<{ property: string; link: string }>>();

  visitStatementExpenses(current, (fields, property, id, link) => {
    const key = JSON.stringify(fields);
    if (!link.trim()) return "";
    if (id) byId.set(id, link);
    const matching = byRow.get(key) ?? [];
    matching.push({ property, link });
    byRow.set(key, matching);
    return "";
  });
  return visitStatementExpenses(saved, (fields, property, id) => {
    const key = JSON.stringify(fields);
    const exact = byId.get(id);
    if (exact) return exact;
    const candidates = (byRow.get(key) || []).filter((entry) =>
      entry.property === property || Boolean(entry.property && property && samePerformanceProperty(entry.property, property)));
    const matching = [...new Set(candidates.map((entry) => entry.link))];
    return matching.length === 1 ? matching[0] : "";
  });
}

function statementSnapshotExpenses(html: string, year: number, month: number): ExpenseLike[] {
  const rows: ExpenseLike[] = [];
  const decode = (value: string) => value.replace(/&(amp|lt|gt|quot|#39|#x27);/gi, (entity) =>
    ({ "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&#x27;": "'" })[entity.toLowerCase()] || entity);
  visitStatementExpenses(html, ([type, notes, vendor, amount], property, _id, link) => {
    if (!/^[-−]?\$[\d,.]+$/.test(amount)) return "";
    const url = link.match(/\bhref=["']([^"']+)["']/i)?.[1];
    rows.push({
      ownerId: "", year, month, property: decode(property), type: decode(type), notes: decode(notes),
      vendor: decode(vendor), amount: Number(amount.replace(/[−]/g, "-").replace(/[$,]/g, "")),
      invoiceUrl: url ? safeHttpUrl(decode(url).replace(/^(\/api\/invoices\/[a-f0-9]{24})[?#].*$/i, "$1")) : ""
    });
    return "";
  });
  return rows;
}

const statementPropertyAddressList = /<div class="payout-property-details">(?:<div><div><strong>Property ID:<\/strong> [^<]+<\/div>\s*(?:<div><strong>Property Address:<\/strong><br>[^<]+<\/div>)?<\/div>)*<\/div>/;

export function layoutSavedStatement(html: string, month: number, performance?: string, _yearToDate = "", currentStatementHtml?: string) {
  // Suppress the obsolete paired display rows in old rendered copies without rewriting history.
  if (month === 12) {
    html = html.replace(/<div><dt>Adjustment\/Credit \(ACH Already Paid\)<\/dt><dd>-\$287\.95<\/dd><\/div>\s*<div><dt>Payout Remaining<\/dt><dd>\$2,480\.89<\/dd><\/div>/gi, "");
  }
  const performanceSection = /<section id="property-performance" class="property-performance"[\s\S]*?<\/section>/;
  const summaryHeading = /<h2 class="statement-month-summary">[\s\S]*?<\/h2>/;
  const period = /<span class="statement-period">([^<]*)<\/span>/;
  const savedPerformance = html.match(performanceSection)?.[0] ?? "";
  const monthlyLines = currentStatementHtml?.match(/<dl class="payout-statement-lines payout-monthly-lines"[^>]*>[\s\S]*?<\/dl>/)?.[0];
  const hero = /<header class="report-hero[^"]*"[^>]*>[\s\S]*?<\/header>/;
  const currentHeader = currentStatementHtml ? stripStatementOverview(currentStatementHtml).match(hero)?.[0] : undefined;
  const intro = performance ?? savedPerformance;
  const headerAndSummary = (header: string) => {
    const headerPeriod = /(<p>[^<]*<\/p>\s*)<span(?: class="statement-period")?>([^<]*)<\/span>/;
    const date = currentStatementHtml?.match(period)?.[1] ?? header.match(headerPeriod)?.[2] ?? html.match(period)?.[1];
    const statementHeader = header.replace(headerPeriod, "$1").replace(propertyPerformanceBox, "")
      .replace(statementPropertyAddressList, "")
      .replace(/<div class="net-accommodation-note">[\s\S]*?<\/div>/g, "")
      .replace(/<header\b([^>]*)>/, (opening, attributes: string) =>
        attributes.includes("data-monthly-statement") ? opening : `<header${attributes} data-monthly-statement>`)
      .replace(/(<p>[^<]*<\/p>)/, (_paragraph, company: string) =>
        company + (date ? `<span class="statement-period">${date}</span>` : ""));
    return statementHeader + intro + statementSummaryHeading(month);
  };
  let body = stripStatementOverview(currentStatementHtml ? restoreStatementInvoiceLinks(html, currentStatementHtml) : html).replace(/<details class="statement-details">/g, '<details class="statement-details" open>').replace(/<button\b[^>]*data-report-action="add-expense"[^>]*>[\s\S]*?<\/button>/gi, "").replace(performanceSection, "").replace(summaryHeading, "")
    .replace(/(<header class="report-hero[^"]*"[^>]*>[\s\S]*?<h1[^>]*>)[^<]*(<\/h1>)/,
      (_match, start: string, end: string) => `${start}Statement${end}`);
  if (monthlyLines || /<div class="metric"><span>(?:Owner Payout|Draft Due)<\/span>/i.test(body)) {
    body = body.replace(/<article class="report-document">/, '<article class="report-document payout-statement">');
    body = body.replace(/<section class="metric-grid">([\s\S]*?)<\/section>/, (grid, metrics: string) => {
      const saved = [...metrics.matchAll(/<div class="metric"><span>([^<]+)<\/span><strong>([^<]+)<\/strong><\/div>/g)];
      if (!saved.some(([, label]) => /^(?:owner payout|draft due)$/i.test(label)) && !monthlyLines?.includes("<dt>Draft Due</dt>")) return grid;
      const labels = new Map([
        ["gross payout", "Gross Payout"], ["cleaning", "Cleaning fees"], ["website vrbo fee", "VRBO/Website Fee"],
        ["net accommodation", "Net Accommodation"], ["pmc", monthlyLines?.match(/<dt>(Property Management Commission \(PMC\) [^<]+)<\/dt>/)?.[1] || "PMC"],
        ["recurring charges", "Recurring charges"], ["expenses", "Management Reimbursements"],
        ["owner stay", "Owner stay cleaning"], ["owner payout", "Net To Owner"], ["draft due", "Draft Due"], ["booked nights", "Booked nights"]
      ]);
      return `<dl class="payout-statement-lines payout-monthly-lines">${[...labels].flatMap(([key, label]) => {
        const value = saved.find(([, savedLabel]) => savedLabel.toLowerCase() === key)?.[2];
        if (value === undefined) return [];
        const deduction = ["cleaning", "website vrbo fee", "pmc", "recurring charges", "expenses", "owner stay"].includes(key);
        const amount = deduction && /^-?\$[\d,]+\.\d{2}$/.test(value)
          ? formatMoney(-Number(value.replace(/[$,]/g, ""))) : value;
        return [`<div><dt>${label}</dt><dd>${amount}</dd></div>`];
      }).join("")}</dl>`;
    });
  }
  if (monthlyLines || body.includes('class="report-document payout-statement"')) {
    body = body.replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, (table) => {
      if (/<tfoot\b/i.test(table)) return table;
      const columns = [...(table.match(/<thead>[\s\S]*?<\/thead>/i)?.[0] || "")
        .matchAll(/<th(?:\s[^>]*)?>([^<]+)<\/th>/gi)].map(([, label]) => label.trim());
      const isExpenseTable = columns.includes("Type") && columns.includes("Amount");
      if (!isExpenseTable && (!columns.includes("Net Acc.") || !columns.includes("PMC"))) return table;
      const data = [...(table.match(/<tbody>[\s\S]*?<\/tbody>/i)?.[0] || "")
        .matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(([, row]) =>
          [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(([, amount]) => amount.trim()));
      const reservationRows = data.filter((row) => row.length >= columns.length - 1 && row.length > 1);
      if (!reservationRows.length) return table;
      const moneyColumns = new Set(["Amount", "Net Acc.", "PMC", "Owner Payout", "Gross Payout", "Cleaning Fee", "VRBO/Website Fee", "Amount Due"]);
      const totals = columns.slice(1).map((label, index) => {
        if (!moneyColumns.has(label)) return "<td></td>";
        const amounts = reservationRows.map((row) => row[index + 1]?.match(/^(-?)\$([\d,]+)\.(\d{2})$/));
        if (amounts.some((amount) => !amount)) return "<td></td>";
        const cents = amounts.reduce((sum, amount) => amount ? sum + (amount[1] ? -1 : 1) *
          (Number(amount[2].replaceAll(",", "")) * 100 + Number(amount[3])) : sum, 0);
        return `<td>${formatMoney(cents / 100)}</td>`;
      });
      return table.replace(/<\/table>$/i, () => `<tfoot><tr><th scope="row">Totals</th>${totals.join("")}</tr></tfoot></table>`);
    });
  }
  const addressByProperty = new Map<string, string>();
  const storedAddresses = html.match(statementPropertyAddressList)?.[0] || "";
  for (const [, property, address] of storedAddresses.matchAll(/<strong>Property ID:<\/strong> ([^<]+)<\/div>\s*<div><strong>Property Address:<\/strong><br>([^<]+)<\/div>/g)) {
    addressByProperty.set(property.trim(), address);
  }
  const propertyHeader = /<header class="property-header">[\s\S]*?<\/header>/g;
  const headings = currentStatementHtml?.match(propertyHeader) || [];
  for (const heading of headings) {
    const info = heading.match(/<h2>([^<]+)<\/h2>\s*<p class="property-address">([^<]+)<\/p>/);
    if (info) addressByProperty.set(info[1].trim(), info[2]);
  }
  body = body.replace(propertyHeader, (heading) => {
    if (heading.includes('class="property-address"')) return heading;
    const title = heading.match(/<h2>([^<]+)<\/h2>/);
    const address = title && addressByProperty.get(title[1].trim());
    return title && address ? heading.replace(title[0], () => `${title[0]}<p class="property-address">${address}</p>`) : heading;
  });
  if (headings.length && !body.includes('class="property-header"')) {
    const properties = headings.filter((heading) => heading.includes('class="property-address"'));
    if (properties.length) body = body.replace("</article>", () =>
      properties.map((heading) => `<section class="property-section">${heading}</section>`).join("") + "</article>");
  }
  const legacy = /<article class="report-sheet">\s*<h1>([^<]*) Statement<\/h1>\s*<p>([^<]*)<\/p>/;
  if (legacy.test(body)) body = body.replace(legacy, (_match, owner: string, period: string) =>
    `<article class="report-document${monthlyLines ? " payout-statement" : ""}">${headerAndSummary(currentHeader || `<header class="report-hero annual-report-hero"><h1>Statement</h1>
      <p>Ocean Vacations Inc</p><span>${period}</span><div class="annual-owner-details"><strong>${owner}</strong></div></header>`)}`);
  else if (hero.test(body)) body = body.replace(hero, (savedHeader) => headerAndSummary(currentHeader || savedHeader));
  else body = body.includes("</header>") ? body.replace("</header>", () => `</header>${intro}${statementSummaryHeading(month)}`) : intro + statementSummaryHeading(month) + body;
  const canRecoverReservations = currentStatementHtml?.includes("<!-- reconciled-saved-reservations -->");
  if (currentStatementHtml) {
    body = body.replace(/<section class="property-section">[^]*?<\/section>/g, (section) => {
      if (/<summary>Reservations<\/summary>|<h[23]>Reservations<\/h[23]>/i.test(section)) return section;
      const property = section.match(/<h2>([^<]+)<\/h2>/)?.[1];
      if (!property) return section;
      const source = [...currentStatementHtml.matchAll(/<section class="property-section">[^]*?<\/section>/g)]
        .find(([candidate]) => candidate.match(/<h2>([^<]+)<\/h2>/)?.[1] === property)?.[0];
      const table = source?.match(/<details class="statement-details" open><summary>Reservations<\/summary>[^]*?<\/details>/)?.[0];
      if (!table || (!canRecoverReservations && !table.includes("No reservations found."))) return section;
      return section.replace("</header>", () => "</header>" + table);
    });
  }
  const payout = body.includes('class="payout-statement-lines payout-monthly-lines"') && !/Eran Maron/i.test(body.match(hero)?.[0] || "");
  let arranged = positionStatementNetNote(body, payout);
  const present = [...arranged.matchAll(/<header class="property-header">[^]*?<h2>([^<]+)<\/h2>/g)].map(([, property]) => property);
  const missing = [...(currentStatementHtml || "").matchAll(/<section class="property-section">[^]*?<\/section>/g)]
    .filter(([section]) => {
      const property = section.match(/<h2>([^<]+)<\/h2>/)?.[1];
      return property && (canRecoverReservations || section.includes("No reservations found.")) && !present.some((name) => samePerformanceProperty(name, property));
    });
  if (missing.length) arranged = arranged.replace("</article>", () => missing.map(([section]) => section.slice(0, section.indexOf("</details>") + "</details>".length) + "</section>").join("") + "</article>");
  const breakdown = /<!-- statement-property-breakdown-start -->[\s\S]*?<!-- statement-property-breakdown-end -->/;
  const eran = /Eran Maron/i.test(body.match(hero)?.[0] || "");
  const savedProperties = [...arranged.matchAll(/<header class="property-header">[^]*?<h2>([^<]+)<\/h2>/g)].map(([, property]) => property);
  const currentBreakdown = currentStatementHtml?.match(breakdown)?.[0] ||
    (eran && savedProperties.length > 1 && !breakdown.test(arranged)
      ? eranPropertyBreakdown(0, month, savedProperties, [], statementSnapshotExpenses(arranged, 0, month), arranged) : "");
  if (currentStatementHtml && !currentStatementHtml.includes("statement-property-breakdown-start")) return arranged.replace(breakdown, "");
  if (!currentBreakdown) {
    return savedProperties.length === 1 ? arranged.replace(breakdown, "") : arranged;
  }
  if (breakdown.test(arranged)) return arranged.replace(breakdown, () => currentBreakdown);
  const monthlySummary = /(?:<dl class="payout-statement-lines payout-monthly-lines"[^>]*>[\s\S]*?<\/dl>(?:<div class="net-accommodation-note">[\s\S]*?<\/div>)?|<section class="metric-grid">[\s\S]*?<\/section>)/;
  const summaryHeadingIndex = arranged.indexOf(statementSummaryHeading(month));
  if (summaryHeadingIndex < 0) return arranged;
  return arranged.slice(0, summaryHeadingIndex) + arranged.slice(summaryHeadingIndex)
    .replace(monthlySummary, (summary) => summary + currentBreakdown);
}

export function layoutSavedMonthlyReport(html: string, periodLabel: string) {
  const month = monthLabels.findIndex((label) => periodLabel.startsWith(`${label} `)) + 1;
  return month ? layoutSavedStatement(html, month) : html;
}

function lower(value: string | undefined) {
  return (value || "").toLowerCase();
}

function isTaxReportableReservation(row: CalculatedReservation) {
  const source = lower(row.source).replace(/[\s-]+/g, "_");
  const platform = lower(row.platform);
  return (
    platform.includes("homeaway") ||
    platform.includes("vrbo") ||
    source.includes("vrbo") ||
    source.includes("direct") ||
    source.includes("website")
  );
}

function taxReportingTotal(owner: OwnerLike, rows: CalculatedReservation[]) {
  if (owner.type !== "payout") return 0;
  return rows.reduce((sum, row) => (isTaxReportableReservation(row) ? sum + row.taxes : sum), 0);
}

function payoutAmountToReport(row: CalculatedReservation) {
  if (row.taxes <= 0) return 0;
  return Math.max(0, row.grossPayout - row.taxes);
}

function amountToReportTotal(owner: OwnerLike, rows: CalculatedReservation[]) {
  if (owner.type !== "payout") return 0;
  return rows.reduce((sum, row) => sum + payoutAmountToReport(row), 0);
}

function taxFlagLabel(flag: string) {
  const labels: Record<string, string> = {
    SC: "SC",
    MB: "Myrtle Beach",
    NMB: "North Myrtle Beach",
    SSB: "Surfside Beach",
    HC: "Horry County",
    GTC: "GTC"
  };
  return labels[flag] || flag;
}

function taxDestination(propertyName: string, properties: PropertyLike[], owner: OwnerLike) {
  const property = properties.find((item) => item.name.trim().toLowerCase() === propertyName.trim().toLowerCase());
  if (property?.municipality?.trim()) return property.municipality.trim();
  const propertyFlags = property?.taxFlags || {};
  const hasPropertyFlags = Object.values(propertyFlags).some(Boolean);
  const flagsSource = hasPropertyFlags ? propertyFlags : owner.type === "payout" ? owner.taxFlags || {} : {};
  const flags = Object.entries(flagsSource)
    .filter(([, enabled]) => enabled)
    .map(([flag]) => taxFlagLabel(flag));
  return flags.length ? flags.join(", ") : "Set in property settings";
}

function propertyReportAddress(propertyName: string, properties: PropertyLike[]) {
  const property = properties.find((item) => item.name.trim().toLowerCase() === propertyName.trim().toLowerCase());
  return property?.reportAddress?.trim() || propertyName;
}

function propertyOfficialAddress(propertyName: string, properties: PropertyLike[]) {
  const property = properties.find((item) => item.name.trim().toLowerCase() === propertyName.trim().toLowerCase());
  return property?.reportAddress?.trim() || "";
}

function savedReportAddress(propertyName: string, properties: PropertyLike[]) {
  const matches = properties.filter((item) => sameProperty(item.name, propertyName));
  const exactName = propertyName.trim().toLowerCase();
  const ordered = [
    ...matches.filter((item) => item.name.trim().toLowerCase() === exactName),
    ...matches.filter((item) => item.name.trim().toLowerCase() !== exactName)
  ];
  return ordered.map((item) => item.reportAddress?.trim() || "").find(Boolean) || "";
}

function griStoredProperty(propertyName: string, properties: PropertyLike[]) {
  const matches = properties.filter((item) => sameProperty(item.name, propertyName));
  const exactName = propertyName.trim().toLowerCase();
  const ordered = [
    ...matches.filter((item) => item.name.trim().toLowerCase() === exactName),
    ...matches.filter((item) => item.name.trim().toLowerCase() !== exactName)
  ];
  return ordered.find((item) => item.street || item.city || item.state || item.postalCode || item.reportAddress?.trim()) || ordered[0];
}

function withoutGriCountry(address: string) {
  return address.trim().replace(/(?:,\s*|\s+)United States(?: of America)?\.?$/i, "");
}

export function griPropertyAddress(
  propertyName: string,
  properties: PropertyLike[],
  rows: Array<{ property?: string; listingAddress?: string }>
) {
  const official = savedReportAddress(propertyName, properties);
  if (official) return withoutGriCountry(official);
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (!sameProperty(row.property, propertyName)) continue;
    const address = withoutGriCountry(row.listingAddress || "");
    if (!address) continue;
    counts.set(address, (counts.get(address) || 0) + 1);
  }
  return [...counts.entries()].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))[0]?.[0] || "";
}

function statementPropertyAddress(property: string, properties: PropertyLike[], rows: CalculatedReservation[]) {
  return griPropertyAddress(property, properties, rows) || singleLineAddress(postalAddressFromProperty(griStoredProperty(property, properties)));
}

function reportTaxRows(owner: OwnerLike, rows: CalculatedReservation[], properties: PropertyLike[]) {
  if (owner.type !== "payout") return [];
  const grouped = new Map<string, { property: string; amountToReport: number; totalTax: number }>();

  for (const row of rows) {
    const amount = payoutAmountToReport(row);
    if (amount <= 0) continue;
    const property = row.property || "Unassigned";
    const current = grouped.get(property) || { property, amountToReport: 0, totalTax: 0 };
    current.amountToReport += amount;
    current.totalTax += row.taxes;
    grouped.set(property, current);
  }

  return Array.from(grouped.values())
    .sort((a, b) => a.property.localeCompare(b.property))
    .map((row) => ({ ...row, destination: taxDestination(row.property, properties, owner) }));
}

function line(label: string, value: number, options: { strong?: boolean; negative?: boolean } = {}) {
  const amount = options.negative ? -Math.abs(value) : value;
  return `
    <div class="statement-summary-line${options.strong ? " strong" : ""}">
      <span>${escapeHtml(label)}</span>
      <strong>${formatMoney(amount)}</strong>
    </div>
  `;
}

function statementSummarySections(
  owner: OwnerLike,
  total: ReturnType<typeof totals>,
  rows: CalculatedReservation[],
  properties: PropertyLike[],
  options: { includePmcTransferSection?: boolean; rateLabel?: string } = {}
) {
  const taxReporting = taxReportingTotal(owner, rows);
  const salesFeePercent = Number(owner.salesFeePercent || 0);
  const pmcRate = options.rateLabel || `${(pmcPercent(owner) * 100).toFixed(2)}%`;
  const commissionDue = total.pmc * (salesFeePercent / 100);
  const transferExpenses = total.expenses + total.recurringCharges;
  const transferTotal = total.cleaning + transferExpenses + taxReporting;
  const taxRows = reportTaxRows(owner, rows, properties);
  const taxBody = taxRows.length
    ? taxRows
        .map(
          (row) => `
          <tr>
            <td>${escapeHtml(row.property)}</td>
            <td>${escapeHtml(row.destination)}</td>
            <td>${formatMoney(row.amountToReport)}</td>
            <td>${formatMoney(row.totalTax)}</td>
          </tr>`
        )
        .join("")
    : '<tr><td colspan="4" class="empty-tax-row">No taxes collected for this period</td></tr>';

  return `
    <section class="statement-summary-stack">
      <div class="statement-summary-card">
        <div class="statement-summary-lines">
          ${line("Total net accommodation", total.netAccommodation)}
          ${line("Minus PMC", total.pmc, { negative: true })}
          ${line("Minus expenses", total.expenses, { negative: true })}
          ${line("Minus recurring charges", total.recurringCharges, { negative: true })}
          ${line("Total taxes collected", taxReporting)}
          ${line(owner.type === "draft" ? "Draft due" : "Owner payout", owner.type === "draft" ? total.draftDue : total.ownerPayout, { strong: true })}
        </div>
      </div>

      <div class="statement-summary-card">
        <h2>Sales Commission</h2>
        <div class="statement-summary-lines">
          ${line("Net accommodation", total.netAccommodation)}
          ${line("PMC collected", total.pmc)}
          ${line(`Commission fee (${salesFeePercent.toFixed(2).replace(/\.00$/, "")}%)`, commissionDue)}
          ${line("Commission due", commissionDue, { strong: true })}
        </div>
      </div>

      ${options.includePmcTransferSection
        ? `
      <div class="statement-summary-card">
        <h2>Transfer PMC From Trust To PMC Account</h2>
        <div class="statement-summary-lines">
          ${line("Total net accommodation", total.netAccommodation)}
          ${line(`PMC (${pmcRate})`, total.pmc, { strong: true })}
        </div>
      </div>`
        : ""}

      <div class="statement-summary-card">
        <h2>Report Taxes</h2>
        <div class="table-wrap compact-table">
          <table>
            <thead><tr><th>Property Name</th><th>Report Tax To</th><th>Amount To Report</th><th>Total Tax</th></tr></thead>
            <tbody>${taxBody}</tbody>
          </table>
        </div>
      </div>

      <div class="statement-summary-card">
        <h2>Transfer Expenses From Trust To Operation Account</h2>
        <div class="statement-summary-lines">
          ${line("Total cleaning", total.cleaning)}
          ${line("Total expenses", transferExpenses)}
          ${line("Taxes collected", taxReporting)}
          ${line("Total transfer", transferTotal, { strong: true })}
        </div>
      </div>
    </section>
  `;
}

function reportSummaryMetrics(summary: Record<string, number | string>) {
  const countKeys = new Set(["reservations", "bookedNights", "owners"]);
  return Object.entries(summary)
    .map(([key, value]) => {
      const displayValue = typeof value === "number" && !countKeys.has(key) ? formatMoney(value) : value;
      return `<div class="metric"><span>${escapeHtml(key.replace(/([A-Z])/g, " $1").replace(/^./, (char) => char.toUpperCase()))}</span><strong>${escapeHtml(displayValue)}</strong></div>`;
    })
    .join("");
}

function totalWithDirectVrbo(ownerPayout: number, deposit: number) {
  return (Math.round(ownerPayout * 100) + Math.round(deposit * 100)) / 100;
}

const vrboCleaningPaymentNote = '<div class="vrbo-cleaning-payment-note">Vrbo Cleaning was already deducted from the Ocean Vacations payout.</div>';

function statementGrossSummaryHtml(year: number, figures: PropertyPerformance[], guests: CalculatedReservation[], netAccommodation: number) {
  const { projected, gross, comparable } = propertyPerformanceTotals(figures);
  const directCleaning = figures.reduce((sum, figure) => sum +
    (figure.directVrboNetAfterCleaning === undefined ? 0 : Math.round((figure.directVrboDeposit! - figure.directVrboNetAfterCleaning) * 100)), 0);
  const cleaning = Math.round(guests.reduce((sum, row) => sum + row.cleaning, 0) * 100) + directCleaning;
  const net = Math.round(netAccommodation * 100) + figures.reduce((sum, figure) =>
    sum + Math.round((figure.directVrboNetAfterCleaning ?? figure.directVrboDeposit ?? 0) * 100), 0);
  const feesAndAdjustments = Math.round(gross * 100) - cleaning - net;
  const variance = Math.round(gross * 100) - Math.round(projected * 100);
  const comparison = variance > 0 ? "Above Projection" : variance < 0 ? "Below Projection" : "At Projection";
  const direction = variance > 0 ? "up" : variance < 0 ? "down" : "even";
  const arrow = variance > 0 ? "▲" : variance < 0 ? "▼" : "";
  return `<!-- owner-statement-gross-start --><section class="owner-statement-gross"><h3>${year} Gross Revenue Summary</h3><dl>
    <div><dt>Projected Gross Revenue</dt><dd>${comparable ? formatMoney(projected) : "—"}</dd></div>
    <div><dt>Actual Gross Rentals (Incl. taxes, fees, booking fees)</dt><dd>${formatMoney(gross)}</dd></div>
    ${comparable ? `<div class="gross-projection-comparison ${direction}"><dt>${comparison}</dt><dd>${arrow ? `<span aria-hidden="true">${arrow}</span> ` : ""}${formatMoney(Math.abs(variance) / 100)}</dd></div>` : ""}
    <div><dt>Guest Cleaning Fees</dt><dd>${formatMoney(-cleaning / 100)}</dd></div>
    <div><dt>Taxes, Channel Fees, Processing Fees, and Other Adjustments</dt><dd>${formatMoney(-feesAndAdjustments / 100)}</dd></div>
    <div><dt>Net Accommodation${figures.some((figure) => figure.directVrboDeposit) ? " (Incl. Vrbo)" : ""}</dt><dd>${formatMoney(net / 100)}</dd></div>
    </dl><div class="net-accommodation-note"><strong>Note:</strong> Gross Revenue includes cleaning fees, taxes, channel fees, credit card processing fees, damage insurance, and booking fees.</div></section><!-- owner-statement-gross-end -->`;
}

function eranMonthlyLines(rows: CalculatedReservation[], summary: Record<string, string | number>, rate: string, paid: number) {
  const guests = rows.filter(row => !row.isOwnerStay);
  // Use displayed cents so the owner can reproduce both subtotals by hand.
  const cents = (amount: number) => Number(formatMoney(amount).replace(/[$,.]/g, ""));
  const sum = (field: (row: CalculatedReservation) => number) =>
    cents(guests.reduce((total, row) => total + field(row), 0));
  const line = (label: string, amount: number, subtotal = false) =>
    `<div${subtotal ? ' class="statement-monthly-total"' : ""}><dt>${label}</dt><dd>${Object.is(amount, -0) ? "-$0.00" : formatMoney(amount / 100)}</dd></div>`;
  const gross = sum(row => row.grossPayout);
  const cleaning = sum(row => row.cleaning);
  const taxes = sum(row => row.taxes);
  const booking = sum(row => row.websiteVrboFee);
  const cards = sum(row => row.feeCreditCard);
  const net = gross - cleaning - taxes - booking - cards;
  const pmc = cents(Number(summary.pmc));
  const expenses = cents(Number(summary.expenses));
  const recurring = cents(Number(summary.recurringCharges));
  const stays = cents(Number(summary.ownerStay));
  const draft = cents(Number(summary.draftDue));
  const difference = draft - (pmc + cleaning + booking + expenses + recurring + stays - cents(paid));
  const adjustmentLine = (label: string, value: number) => value
    ? line(Math.abs(value) === 1 ? "Rounding adjustment" : label, value) : "";
  return '<dl class="payout-statement-lines">' +
    line("Gross Payout", gross) +
    line("Cleaning Deduction", -cleaning) +
    line("Accommodation Taxes", -taxes) +
    line("Vrbo / Direct Booking Fees", -booking) +
    line("Credit Card Processing Fees", -cards) +
    line("Net Accommodation", net, true) +
    statementChargesHeading +
    line(`Property Management Commission (PMC) ${rate}`, -pmc) +
    line("Cleaning Charged to Owner", -cleaning) +
    (booking ? line("Vrbo / Direct Fees Charged to Owner", -booking) : "") +
    line("Management Reimbursements", -expenses) +
    (recurring ? line("Recurring Charges", -recurring) : "") +
    line("Owner Stay Cleaning", -stays) +
    (paid ? line("Cleaning Payment Already Received", cents(paid)) : "") +
    adjustmentLine("Draft adjustments", -difference) +
    line("Draft Due", draft, true) + "</dl>";
}

function payoutStatementLines(summary: Record<string, number | string>, percent: number, rateLabel?: string) {
  const rate = rateLabel || new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 4 }).format(percent);
  const labels = {
    grossPayout: "Gross Payout", cleaning: "Cleaning Fee", websiteVrboFee: "VRBO/Website Fee",
    netAccommodation: typeof summary.directVrboDeposit === "number" ? "Net Accommodation (Ocean Vacations)" : "Net Accommodation",
    directVrboDeposit: "Vrbo Direct Deposit Paid To Owner",
    directVrboCleaning: "Vrbo Cleaning",
    directVrboAccommodation: "Net Accommodation (Vrbo)",
    combinedNetAccommodation: "Net Accommodation (Incl. Vrbo)",
    pmc: `Property Management Commission (PMC) ${rate}`, directVrboPmc: `Vrbo Property Management Commission (PMC) ${rate}`,
    recurringCharges: "Recurring Charges",
    expenses: "Management Reimbursements", ownerStay: "Owner Stay Cleaning",
    ownerPayout: typeof summary.directVrboPayment === "number" ? "Net To Owner From Ocean Vacations" : "Net To Owner",
    directVrboPayment: "Vrbo Direct Deposit Paid To Owner",
    combinedOwnerNet: "Total Net To Owner (incl. VRBO)",
    draftDue: "Draft Due",
    annualAdjustment: "Agreed Payout Adjustment", bookedNights: "Booked Nights"
  };
  const deductions = new Set(["cleaning", "websiteVrboFee", "pmc", "directVrboPmc", "directVrboCleaning", "recurringCharges", "expenses", "ownerStay"]);
  return `<dl class="payout-statement-lines">${Object.entries(labels).flatMap(([key, label]) => {
    const value = summary[key];
    const divider = key === "combinedNetAccommodation" || key === "combinedOwnerNet" ||
      (key === "ownerPayout" && typeof summary.directVrboPayment === "number");
    return typeof value === "number" ? [`<div${divider ? ' class="statement-vrbo-total"' : ""}><dt>${label}</dt><dd>${key === "bookedNights" ? value : formatMoney(deductions.has(key) && value !== 0 ? -value : value)}</dd></div>`] : [];
  }).join("")}</dl>`;
}

function reportShell(title: string, period: string, body: string, summary: Record<string, number | string>, headerDetails = "", heading?: string, summaryIntro = "", summaryLines?: string, headerOverview = "", showNetNote = false) {
  const summaryRows = reportSummaryMetrics(summary);
  const monthlyStatement = heading === "Statement";
  const periodDisplay = monthlyStatement && /^\d{4}$/.test(period)
    ? `Period: 01/01/${period} - 12/31/${period}`
    : (monthlyStatement || summaryLines !== undefined) ? period.replace(
    /^([A-Za-z]+) (\d{1,2}) [-–] ([A-Za-z]+) (\d{1,2}), (\d{4})$/,
    (_label, firstMonth: string, firstDay: string, lastMonth: string, lastDay: string, year: string) => {
      const date = (month: string, day: string) => `${String(monthLabels.indexOf(month) + 1).padStart(2, "0")}/${day.padStart(2, "0")}/${year}`;
      return `Period: ${date(firstMonth, firstDay)} - ${date(lastMonth, lastDay)}`;
    }
  ) : period;
  const html = `
    <article class="report-document${summaryLines !== undefined ? " payout-statement" : ""}">
      <header class="report-hero${heading ? " annual-report-hero" : ""}"${monthlyStatement ? " data-monthly-statement" : ""}${headerOverview ? (monthlyStatement ? " data-annual-summary-in-header" : " data-annual-receipt-in-header") : ""}>
        ${heading ? `<h1>${escapeHtml(heading)}</h1>` : ""}
        <p>${heading ? "Ocean Vacations Inc" : "Ocean Vacations"}</p>
        ${heading ? "" : `<h1>${escapeHtml(title)}</h1>`}
        ${monthlyStatement ? `<span class="statement-period">${escapeHtml(periodDisplay)}</span>` : `<span>${escapeHtml(periodDisplay)}</span>`}
        ${headerDetails}
        ${headerOverview.replace(adminYearGrossSection, "").replace(propertyPerformanceBox, "")}
      </header>
      ${monthlyStatement ? summaryIntro.replace(propertyPerformanceBox, "") : summaryIntro}
      ${summaryLines ?? (summaryRows ? `<section class="metric-grid">${summaryRows}</section>` : "")}
      ${body}
    </article>
  `;
  return monthlyStatement ? positionStatementNetNote(html, showNetNote) : html;
}

function statementReservationTable(rows: CalculatedReservation[], owner: OwnerLike, readOnly = false, detailed = false) {
  const isDraft = owner.type === "draft";
  const body = rows
    .map(
      (row) => isDraft
        ? `
        <tr${row.isNew ? ' class="new-reservation-row"' : ""}>
          <td>${escapeHtml(row.confirmationCode || row.id)}${row.isNew ? '<span class="new-reservation-badge">New</span>' : ""}</td>
          <td>${escapeHtml(formatShortDate(row.checkIn))}</td>
          <td>${escapeHtml(formatShortDate(row.checkOut))}</td>
          <td>${row.nights}</td>
          <td>${formatMoney(row.grossPayout)}</td>
          <td>${formatMoney(row.cleaning)}</td>
          <td>${formatMoney(row.netAccommodation)}</td>
          <td>${formatMoney(row.websiteVrboFee)}</td>
          <td>${formatMoney(row.pmc)}</td>
          <td>${formatMoney(row.manualAmountDue != null ? row.manualAmountDue : row.pmc + row.cleaning + row.websiteVrboFee)}</td>
          ${editActions("reservation", row.id, { allowDelete: false, readOnly })}
        </tr>`
        : `
        <tr${row.isNew ? ' class="new-reservation-row"' : ""}>
          <td>${escapeHtml(row.guestName)}${row.isNew ? '<span class="new-reservation-badge">New</span>' : ""}</td>
          <td>${escapeHtml(formatShortDate(row.checkIn))}</td>
          <td>${escapeHtml(formatShortDate(row.checkOut))}</td>
          <td>${row.nights}</td>
          ${detailed ? `<td>${formatMoney(row.grossPayout)}</td><td>${formatMoney(row.cleaning)}</td><td>${formatMoney(row.taxes)}</td>` : ""}
          <td>${formatMoney(row.netAccommodation)}</td>
          <td>${formatMoney(row.pmc)}</td>
          <td>${formatMoney(row.ownerPayoutBeforeExpenses)}</td>
          <td>${escapeHtml(row.isOwnerStay ? "" : formatShortDate(row.expectedPayoutDate))}</td>
          ${editActions("reservation", row.id, { allowDelete: false, readOnly })}
        </tr>`
    )
    .join("");

  const header = isDraft
    ? `<th>Reservation Code</th><th>Check In</th><th>Check Out</th><th>Nights</th><th>Gross Payout</th><th>Cleaning Fee</th><th>Net Acc.</th><th>VRBO/Website Fee</th><th>PMC</th><th>Amount Due</th>${readOnly ? "" : "<th>Actions</th>"}`
    : `<th>Guest Name</th><th>Check In</th><th>Check Out</th><th>Nights</th>${detailed ? "<th data-statement-detail>Gross Payout</th><th data-statement-detail>Cleaning Fee</th><th data-statement-detail>Accommodation taxes</th>" : ""}<th>Net Acc.</th><th>PMC</th><th>Owner Payout</th><th>Expected Payout</th>${readOnly ? "" : "<th>Actions</th>"}`;
  const colspan = isDraft ? (readOnly ? 10 : 11) : (readOnly ? 8 : 9) + (detailed ? 3 : 0);
  const showTotals = owner.type === "payout" || /^eran maron$/i.test(owner.name.trim());
  const total = (value: (row: CalculatedReservation) => number) =>
    formatMoney(rows.reduce((sum, row) => sum + Math.round(value(row) * 100), 0) / 100);
  const footer = showTotals && rows.length ? `<tfoot><tr><th scope="row">Totals</th><td></td><td></td><td></td>
    ${isDraft ? `<td>${total((row) => row.grossPayout)}</td><td>${total((row) => row.cleaning)}</td>
      <td>${total((row) => row.netAccommodation)}</td><td>${total((row) => row.websiteVrboFee)}</td>
      <td>${total((row) => row.pmc)}</td><td>${total((row) => row.manualAmountDue ?? row.pmc + row.cleaning + row.websiteVrboFee)}</td>`
      : `${detailed ? "<td></td><td></td><td></td>" : ""}<td>${total((row) => row.netAccommodation)}</td>
        <td>${total((row) => row.pmc)}</td><td>${total((row) => row.ownerPayoutBeforeExpenses)}</td><td></td>`}
    ${readOnly ? "" : "<td></td>"}</tr></tfoot>` : "";

  return `
    <div class="table-wrap">
      <table>
        <thead><tr>${header}</tr></thead>
        <tbody>${body || `<tr><td colspan="${colspan}">No reservations found.</td></tr>`}</tbody>
        ${footer}
      </table>
    </div>
  `;
}

function ownerStayCharge(row: CalculatedReservation) {
  return row.manualAmountDue != null ? row.manualAmountDue : Math.abs(row.ownerPayoutBeforeExpenses || row.cleaning);
}

function ownerStayTable(rows: CalculatedReservation[], readOnly = false) {
  const body = rows
    .map(
      (row) => `
      <tr>
        <td>${escapeHtml(row.guestName)}</td>
        <td>${escapeHtml(formatShortDate(row.checkIn))}</td>
        <td>${escapeHtml(formatShortDate(row.checkOut))}</td>
        <td>${formatMoney(ownerStayCharge(row))}</td>
        ${editActions("reservation", row.id, { allowDelete: false, readOnly })}
      </tr>`
    )
    .join("");

  return `
    <div class="table-wrap">
      <table>
        <thead><tr><th>Guest Name</th><th>Check In</th><th>Check Out</th><th>Owner Stay</th>${readOnly ? "" : "<th>Actions</th>"}</tr></thead>
        <tbody>${body || `<tr><td colspan="${readOnly ? 4 : 5}">No owner stays found.</td></tr>`}</tbody>
      </table>
    </div>
  `;
}


function reservationTable(rows: CalculatedReservation[], includeOwnerPayout = true) {
  const ownerColumn = includeOwnerPayout ? "<th>Owner Payout</th>" : "";
  const body = rows
    .map(
      (row) => `
      <tr>
        <td>${escapeHtml(row.property)}</td>
        <td>${escapeHtml(row.guestName)}</td>
        <td>${escapeHtml(formatShortDate(row.checkIn))}</td>
        <td>${escapeHtml(formatShortDate(row.checkOut))}</td>
        <td>${row.nights}</td>
        <td>${escapeHtml(row.source || row.platform)}</td>
        <td>${formatMoney(row.grossPayout)}</td>
        <td>${formatMoney(row.netAccommodation)}</td>
        <td>${formatMoney(row.cleaning)}</td>
        <td>${formatMoney(row.pmc)}</td>
        ${includeOwnerPayout ? `<td>${formatMoney(row.ownerPayoutBeforeExpenses)}</td>` : ""}
      </tr>`
    )
    .join("");

  return `
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Property</th><th>Guest</th><th>Check In</th><th>Check Out</th><th>Nights</th>
            <th>Source</th><th>Gross</th><th>Net Acc.</th><th>Cleaning</th><th>PMC</th>${ownerColumn}
          </tr>
        </thead>
        <tbody>${body || `<tr><td colspan="${includeOwnerPayout ? 11 : 10}">No reservations found.</td></tr>`}</tbody>
      </table>
    </div>
  `;
}

function bookedThrough(row: CalculatedReservation) {
  const value = `${row.source} ${row.platform}`.toLowerCase();
  if (value.includes("airbnb")) return "Airbnb";
  if (value.includes("vrbo") || value.includes("homeaway")) return "VRBO";
  if (value.includes("website") || value.includes("direct")) return "Website";
  if (value.includes("booking")) return "Booking.com";
  return (row.platform || row.source || "Unknown").trim() || "Unknown";
}

function griReservationTable(rows: CalculatedReservation[]) {
  const body = rows
    .map(
      (row) => `
      <tr>
        <td>${escapeHtml(bookedThrough(row))}</td>
        <td>${escapeHtml(`${formatShortDate(row.checkIn)} - ${formatShortDate(row.checkOut)}`)}</td>
        <td>${formatMoney(row.grossPayout)}</td>
      </tr>`
    )
    .join("");

  return `
    <div class="table-wrap">
      <table>
        <thead><tr><th>Booked through</th><th>Check-In/Out</th><th>Gross Revenue</th></tr></thead>
        <tbody>${body || '<tr><td colspan="3">No reservations found.</td></tr>'}</tbody>
      </table>
    </div>
  `;
}

function griReportDocument(property: string, propertyAddress: string, rows: CalculatedReservation[], period: ReturnType<typeof periodFromRequest>, storedProperty?: PropertyLike) {
  const grossPayout = rows.reduce((sum, row) => sum + row.grossPayout, 0);
  const reportDate = new Date().toLocaleDateString("en-US");
  const postal = postalAddressFromProperty({
    street: storedProperty?.street,
    street2: storedProperty?.street2,
    unitType: storedProperty?.unitType,
    unit: storedProperty?.unit,
    city: storedProperty?.city,
    state: storedProperty?.state,
    postalCode: storedProperty?.postalCode,
    reportAddress: propertyAddress || storedProperty?.reportAddress || ""
  });
  const street = postal.street;
  const locality = localityLine(postal);
  const savedAddress = propertyAddress.trim();
  const displayAddress = singleLineAddress(postal) || savedAddress || property;
  const printAddress = street && locality
    ? `${escapeHtml(street)}, <span class="gri-address-locality">${escapeHtml(locality).replace(/ /g, "&#160;")}</span>`
    : escapeHtml(displayAddress);
  const hasAddress = Boolean(savedAddress || (street && street !== property));

  const title = street || displayAddress || property;
  return `
    <article class="report-document gri-document">
      <header class="gri-print-header">
        <div class="gri-print-brand">
          <strong>OCEAN VACATIONS INC.</strong>
          <span>www.oceanvacationsmb.com</span>
          <span>oceanvacationsmb@gmail.com</span>
          <span>843-222-6516</span>
          <b>Gross Rental Income Report</b>
        </div>
        <dl>
          <div><dt>Report date</dt><dd>${escapeHtml(reportDate)}</dd></div>
          <div><dt>Report period</dt><dd>${escapeHtml(formatShortDate(period.startDate).replaceAll("-", "/"))} - ${escapeHtml(formatShortDate(period.endDate).replaceAll("-", "/"))}</dd></div>
          <div><dt>Property address</dt><dd>${printAddress}</dd></div>
          <div><dt>Gross Revenue</dt><dd>${formatMoney(grossPayout)}</dd></div>
        </dl>
      </header>
      <header class="report-hero">
        <p>Ocean Vacations</p>
        <span class="gri-title-label">Gross Rental Income Report</span>
        ${locality ? `<span class="gri-locality">${escapeHtml(locality)}</span>` : ""}
        <h1 class="gri-street">${escapeHtml(title)}</h1>
        <span>${escapeHtml(period.label)}</span>
        <div class="report-hero-details">
          <span>oceanvacationsmb@gmail.com</span>
          <span>843-222-6516</span>
        </div>
      </header>
      ${hasAddress ? "" : `<section class="gri-property-card missing-address"><small class="gri-address-hint">Add the street, city, state, and ZIP for ${escapeHtml(property)} in Settings &gt; Owner Settings &gt; Property Address before sending this report.</small></section>`}
      <section class="metric-grid">
        <div class="metric"><span>Report Date</span><strong>${escapeHtml(reportDate)}</strong></div>
        <div class="metric"><span>Gross Revenue</span><strong>${formatMoney(grossPayout)}</strong></div>
      </section>
      <section class="property-section">
        ${griReservationTable(rows)}
      </section>
    </article>
  `;
}

function propertyReservationSummary(rows: CalculatedReservation[], includeOwnerPayout = true) {
  const total = {
    grossPayout: rows.reduce((sum, row) => sum + row.grossPayout, 0),
    netAccommodation: rows.reduce((sum, row) => sum + row.netAccommodation, 0),
    cleaning: rows.reduce((sum, row) => sum + row.cleaning, 0),
    pmc: rows.reduce((sum, row) => sum + row.pmc, 0),
    ownerPayout: rows.reduce((sum, row) => sum + row.ownerPayoutBeforeExpenses, 0),
    reservations: rows.length
  };
  const summary = includeOwnerPayout
    ? {
        totalPayout: total.grossPayout,
        netAccommodation: total.netAccommodation,
        cleaning: total.cleaning,
        pmc: total.pmc,
        ownerPayout: total.ownerPayout
      }
    : {
        grossPayout: total.grossPayout,
        reservations: total.reservations,
        netAccommodation: total.netAccommodation,
        cleaning: total.cleaning,
        pmc: total.pmc
      };

  return `
    <div class="property-metric-grid">
      ${Object.entries(summary)
        .map(([key, value]) => {
          const label = key.replace(/([A-Z])/g, " $1").replace(/^./, (char) => char.toUpperCase());
          const displayValue = key === "reservations" ? value : formatMoney(value);
          return `<div class="property-metric"><span>${escapeHtml(label)}</span><strong>${escapeHtml(displayValue)}</strong></div>`;
        })
        .join("")}
    </div>
    ${reservationTable(rows, includeOwnerPayout)}
  `;
}

function propertySections(rows: CalculatedReservation[], includeOwnerPayout = true) {
  const keys = [...new Set(rows.map((row) => row.property || "Unassigned"))].sort((a, b) => a.localeCompare(b));
  return keys
    .map((property) => {
      const propertyRows = rows.filter((row) => (row.property || "Unassigned") === property);
      return `
        <section class="property-section">
          <header class="property-header">
            <div>
              <span>Property</span>
              <h2>${escapeHtml(property)}</h2>
            </div>
          </header>
          ${propertyReservationSummary(propertyRows, includeOwnerPayout)}
        </section>
      `;
    })
    .join("");
}

function payoutTransfers(total: ReturnType<typeof totals>, rows: CalculatedReservation[], signedPayout: number) {
  const guests = rows.filter((row) => !row.isOwnerStay);
  const funded = guests.some((row) => row.grossPayout > 0);
  const ownerDraft = Math.max(0, -signedPayout);
  const ownerAch = Math.max(0, signedPayout);
  const expenses = total.expenses + total.recurringCharges;
  const creditCardFees = guests.reduce((sum, row) => sum + Number(row.feeCreditCard || 0), 0);
  const expenseRemainder = funded ? Math.max(0, expenses - ownerDraft) : 0;
  return {
    ownerDraft, ownerAch, creditCardFees, expenseRemainder,
    trustToPmc: funded ? total.pmc : 0,
    trustToDaily: funded ? total.cleaning + total.taxes + creditCardFees + expenseRemainder : 0
  };
}

function receiptExpenseCategory(expense: ExpenseLike) {
  const label = (expense.type || "").trim();
  const description = [label, expense.notes, expense.vendor].join(" ");
  if (/paid to the owner (?:on|from) vrbo/i.test(description)) {
    if (/\bpmc\b/i.test(expense.notes || "")) return "Direct Vrbo management commission";
    if (/cleaning/i.test(label)) return "Direct Vrbo cleaning";
  }
  if (/\bowner[s’']*\s+stay/i.test(description)) return "Owner stay cleaning";
  if (/\b(?:credits?|refunds?)\b/i.test(label)) return "Credits and refunds";
  if (/\b(?:purchases?|suppl\w*|supllies|amazon|walmart)\b/i.test(label)) return "Supplies";
  if (/\brepair\w*\b/i.test(label)) return "Repairs";
  if (/^services?$/i.test(label)) return "Services";
  if (/\bpool\b/i.test(description)) {
    if (/\b(?:repair|gfi|pump|replace)\w*\b/i.test(description)) return "Pool repairs";
    if (/clean|service/i.test(description)) return "Pool cleaning";
  }
  if (/\b(?:hvac|air conditioning|thermostat)\b/i.test(description)) return "HVAC repairs and maintenance";
  if (/\b(?:plumb\w*|faucet|toilet|leak detection)\b/i.test(description)) return "Plumbing repairs";
  if (/\b(?:electrical|electrician|outlet|breaker|gfi)\b/i.test(description)) return "Electrical repairs";
  if (/\b(?:pest|exterminat\w*)\b/i.test(description)) return "Pest control";
  if (/\b(?:landscap\w*|lawn)\b/i.test(description)) return "Landscaping";
  if (/\b(?:internet|wifi|wi-fi|utilities)\b/i.test(description)) return "Internet and utilities";
  if (/\b(?:paint|painting|primer)\b/i.test(description)) return "Painting and maintenance";
  if (/\b(?:sofa|stove|microwave|furniture|appliance\w*|stools?)\b/i.test(description)) return "Furniture and appliances";
  if (/\b(?:suppl\w*|supllies)\b/i.test(description)) return "Household supplies";
  if (/\bclean\w*\b/i.test(description)) return "Additional cleaning";
  if (/\b(?:contractor|labor)\b/i.test(description)) return "Contractor labor";
  if (/\b(?:repair\w*|repaid|fix\w*|maintenance|replace\w*)\b/i.test(description)) return "General maintenance";
  if (/\b(?:commission|pmc)\b/i.test(expense.notes || "")) return "Management commission correction";
  if (/\b(?:credits?|adjustments?|refunds?)\b/i.test(label)) return null;
  if (/^(?:service|purchase|amazon|walmart)?$/i.test(label)) return null;
  return label[0].toUpperCase() + label.slice(1).toLowerCase();
}

const annualManagementStarts: Record<string, string> = {
  "115c-15 - chris": "2026-03-01",
  "204-27 - mike": "2026-07-01",
  "3104 - jacob zroya": "2026-04-01",
  "827b - jeff": "2026-04-20",
  "ssk g realty llc": "2026-11-01"
};

function ownerManagementWindow(owner: OwnerLike, year: number) {
  const archived = archivedManagementMonths(owner.name, year) ?? archivedManagementMonths(owner.w9LegalName || "", year);
  const { startMonth } = ownerSchedule(owner);
  if (startMonth && startMonth > `${year}-12`) {
    return { firstMonth: 13, lastMonth: 12, startDate: `${startMonth}-01`, endDate: `${year}-12-31` };
  }
  const configured = annualManagementStarts[owner.name.trim().toLowerCase()];
  const start = configured?.startsWith(`${year}-`) ? configured : undefined;
  const firstMonth = Math.max(archived?.firstMonth ?? 1, startMonth
    ? startMonth.startsWith(`${year}-`) ? Number(startMonth.slice(5)) : 1
    : archived?.firstMonth ?? (start ? Number(start.slice(5, 7)) : 1));
  const lastMonth = archived?.lastMonth ?? 12;
  const first = periodFromRequest({ reportKey: "statement", year, month: firstMonth });
  const last = periodFromRequest({ reportKey: "statement", year, month: lastMonth });
  return { firstMonth, lastMonth, startDate: first.startDate, endDate: last.endDate };
}

function recordedDirectVrboDeposit(expenses: ExpenseLike[]) {
  const deposits = expenses.flatMap((item) => {
    const memo = item.notes?.match(/\$([\d,]+\.\d{2})\s+paid to the owner from vrbo\b/i);
    return memo ? [Number(memo[1].replaceAll(",", ""))] : [];
  });
  return deposits.length === 1 ? deposits[0] : expenses.length ? null : 0;
}

export function frozenStatementHtml(snapshot: string, month: number, current?: string) {
  return layoutSavedStatement(current ? restoreStatementInvoiceLinks(snapshot, current) : snapshot, month, "");
}

export function savedMonthlyAmount(html: string) {
  const lines = html.match(/<dl class="payout-statement-lines payout-monthly-lines"[^>]*>[\s\S]*?<\/dl>/i)?.[0] ?? html;
  const amount = lines.match(/<dt>(?:Net To Owner(?: From Ocean Vacations)?|Owner Payout|Draft Due)<\/dt>\s*<dd[^>]*>\s*(-?\$[\d,]+\.\d\d)\s*<\/dd>/i)?.[1];
  return amount ? Number(amount.replace(/[$,]/g, "")) : undefined;
}

export function assertSavedAmount(lock: FinalMonthInput) {
  if (!lock.depositRecorded && lock.totals.ownerPayout === 0 && savedMonthlyAmount(lock.htmlSnapshot || "") === undefined)
    throw Object.assign(new Error("Cannot verify locked payout for " + lock.year + "-" + lock.month + ". Review the original statement before proceeding."), { status: 409 });
}

function statementMonthTotals(owner: OwnerLike, monthly: Record<string, number | string>, locked?: FinalMonthInput) {
  if (!locked) return monthly;
  const { ownerPayout, ...costs } = locked.totals;
  assertSavedAmount(locked);
  // A bank confirmation is independent of the approved statement amount.
  const amount = ownerPayout === 0 && !locked.depositRecorded
    ? savedMonthlyAmount(locked.htmlSnapshot || "") ?? ownerPayout : ownerPayout;
  return { ...monthly, ...costs, ...(owner.type === "draft" ? { draftDue: amount } : { ownerPayout: amount }) };
}

function approvedYenAnnualTerms(owner: OwnerLike, year: number, totals: Record<string, number>) {
  if (year !== 2026 || !/^yen c\. french$/i.test(annualOwnerDisplayName(owner).trim()) ||
      Math.round(totals.netAccommodation * 100) !== 1996492 || Math.abs(Math.round(totals.ownerPayout * 100) - 1604019) > 1) return totals;
  const netAccommodation = 18964.62;
  const ownerPayout = 15085.19;
  const annualAdjustment = (1508519 - (Math.round(totals.ownerPayout * 100) - (1996492 - 1896462))) / 100;
  return { ...totals, netAccommodation, ownerPayout, annualAdjustment };
}

function sumStatementMonths(months: Record<string, number | string>[], keys: string[]) {
  return Object.fromEntries(keys.map((key) => [key, months.reduce((sum, monthly) =>
    sum + Math.round(Number(monthly[key] || 0) * 100), 0) / 100]));
}

function expenseInvoiceLink(url: unknown) {
  const safeUrl = safeHttpUrl(url);
  return safeUrl ? `<a data-invoice-link href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">Invoice</a>` : "";
}

function annualExpenseDescription(item: ExpenseLike) {
  return escapeHtml([item.type, item.vendor, item.notes].map((part) => part?.trim()).filter(Boolean).join(" · ") || "Expense");
}

export function restoreAnnualInvoiceLinks(html: string, expenses: ExpenseLike[]) {
  const links = new Map<string, string>();
  for (const expense of expenses) {
    const month = escapeHtml(monthLabels[expense.month - 1] || String(expense.month));
    const key = `<td>${month}</td><td>${annualExpenseDescription(expense)}</td><td>${formatMoney(expense.amount)}</td>`;
    links.set(key, links.has(key) ? "" : expenseInvoiceLink(expense.invoiceUrl));
  }
  return html.replace(/(<(?:h3|summary)(?:[^>]*)>(?:<strong>)?(?:Expenses\/Adjustments\/credits|Property Expenses)[^<]*(?:<\/strong>)?<\/(?:h3|summary)>\s*<div class="table-wrap">)(<table><thead><tr><th>Month<\/th><th>Expense<\/th><th>Amount<\/th>(?:<th>Invoice<\/th>)?<\/tr><\/thead>[\s\S]*?<\/table>)/g, (_match, heading: string, table: string) => heading + restoreTable(table));

  function restoreTable(table: string) {
    const hasColumn = table.includes("<th>Invoice</th>");
    let restored = false;
    const rows = table.replace(/<tr>\s*(<td>[^<]*<\/td>)\s*(<td>[^<]*<\/td>)\s*(<td>[^<]*<\/td>)\s*(<td>[\s\S]*?<\/td>)?\s*<\/tr>/g,
      (row, month, description, amount, invoice) => {
        if (invoice && invoice !== "<td></td>") return row;
        const link = links.get(month + description + amount);
        restored ||= Boolean(link);
        return `<tr>${month}${description}${amount}<td>${link || ""}</td></tr>`;
      });
    if (hasColumn) return rows;
    if (!restored) return table;
    return rows.replace("<th>Amount</th>", "<th>Amount</th><th>Invoice</th>")
      .replace("</tr></tfoot>", "<td></td></tr></tfoot>");
  }
}

function annualExpenseLedger(label: string, items: ExpenseLike[], recipientCopy: boolean) {
    if (!items.length) return "";
    const sorted = [...items].sort((a, b) => a.year - b.year || a.month - b.month);
    const total = items.reduce((sum, item) => sum + Math.round(item.amount * 100), 0) / 100;
    const heading = `${label} - ${formatMoney(total)}`;
    const showInvoice = label !== "Recurring Charges";
    return `${recipientCopy
      ? `<section class="property-section annual-expense-list annual-ledger-frame"><h3>${heading}</h3>`
      : `<details class="property-section annual-ledger-frame" open><summary><strong>${heading}</strong></summary>`}
      <div class="table-wrap"><table><thead><tr><th>Month</th><th>Expense</th><th>Amount</th>${showInvoice ? "<th>Invoice</th>" : ""}</tr></thead>
      <tbody>${sorted.map((item) => `<tr><td>${escapeHtml(monthLabels[item.month - 1] || String(item.month))}</td>
        <td>${annualExpenseDescription(item)}</td><td>${formatMoney(item.amount)}</td>${showInvoice ? `<td>${expenseInvoiceLink(item.invoiceUrl)}</td>` : ""}</tr>`).join("")}</tbody>
      <tfoot><tr><th scope="row">Totals</th><td></td><td>${formatMoney(total)}</td>${showInvoice ? "<td></td>" : ""}</tr></tfoot></table></div>${recipientCopy ? "</section>" : "</details>"}`;
}

function statementExpenseLedger(year: number, month: number, current: ExpenseLike[], locked?: FinalMonthInput): ExpenseLike[] {
  if (!locked) return current;
  const archived = statementSnapshotExpenses(locked.htmlSnapshot || "", year, month);
  const saved = locked.expenses?.length || locked.totals.expenses === 0
    ? (locked.expenses ?? []).map((line) => ({ ...line, ownerId: "", year, month }))
    : archived;
  return saved.map((line) => {
    if (line.invoiceUrl) return line;
    const links = new Set([...archived, ...current].filter((expense) =>
      (expense.property === line.property || samePerformanceProperty(expense.property, line.property)) &&
      expense.type === line.type && Math.round(expense.amount * 100) === Math.round(line.amount * 100) &&
      (expense.notes || "") === (line.notes || "") && (expense.vendor || "") === (line.vendor || ""))
      .map((expense) => safeHttpUrl(expense.invoiceUrl)).filter(Boolean));
    return { ...line, invoiceUrl: links.size === 1 ? [...links][0] : "" };
  });
}

function statementRecurringLedger(year: number, month: number, locked: FinalMonthInput): ExpenseLike[] {
  return (locked.recurring ?? []).map((line) => ({
    ownerId: "", year, month, type: line.label, property: line.property || "Recurring", amount: line.amount
  }));
}

function recurringForStatementMonth(owner: OwnerLike, year: number, month: number, lock?: FinalMonthInput) {
  if (lock) return statementRecurringLedger(year, month, lock);
  const dates = periodFromRequest({ reportKey: "statement", year, month });
  return recurringExpenses(owner, dates.startDate, dates.endDate, true);
}

function current1099Receipt(owner: OwnerLike, rows: CalculatedReservation[], expenses: ExpenseLike[], year: number, statementTotals: Record<string, number>, firstMonth: number, lastMonth: number, recipientCopy = false, locks: FinalMonthInput[] = []) {
  const guests = rows.filter((row) => !row.isOwnerStay);
  const ownerStays = rows.filter((row) => row.isOwnerStay).reduce((sum, row) => sum + ownerStayCharge(row), 0);
  const recurring = Array.from({ length: lastMonth - firstMonth + 1 }, (_, i) => firstMonth + i)
    .flatMap(month => recurringForStatementMonth(owner, year, month, locks.find(lock => lock.month === month)));
  const total = { ...totals(guests, expenses, recurring, ownerStays), grossPayout: statementTotals.grossPayout,
    cleaning: statementTotals.cleaning, taxes: statementTotals.taxes };
  const isDraft = owner.type === "draft";
  const ownerPayout = isDraft ? -statementTotals.draftDue : statementTotals.ownerPayout;
  const { pmc, netAccommodation } = statementTotals;
  const showDirectVrbo = showsAnnualDirectVrbo(owner.name) || showsAnnualDirectVrbo(annualOwnerDisplayName(owner));
  const directVrbo: ExpenseLike[] = [];
  const expenseItems: ExpenseLike[] = [];
  for (const expense of [...expenses, ...recurring]) {
    if (expense.amount === 0) continue;
    const category = receiptExpenseCategory(expense);
    if (showDirectVrbo && category?.startsWith("Direct Vrbo ")) {
      directVrbo.push(expense);
      continue;
    }
    expenseItems.push(expense);
  }
  const directVrboDeposit = recordedDirectVrboDeposit(directVrbo);
  const combinedGrossPayout = total.grossPayout + (directVrboDeposit ?? 0);
  const reservationAudit = guests.map((row) => {
    const isAirbnb = /airbnb/i.test(`${row.platform} ${row.source}`);
    const channelFee = isAirbnb ? 0 : Math.abs(row.channelCommission || row.websiteVrboFee || 0);
    const cardFee = isAirbnb ? 0 : Math.abs(row.feeCreditCard || 0);
    return { row, channelFee, cardFee };
  });
  const feeTotals = reservationAudit.reduce((fees, { row, channelFee, cardFee }) => {
    const channel = `${row.platform} ${row.source}`;
    if (/vrbo|homeaway/i.test(channel)) fees.vrbo += channelFee;
    else if (/website/i.test(channel) || (channelFee && !row.channelCommission)) fees.website += channelFee;
    else fees.other += channelFee;
    fees.card += cardFee;
    return fees;
  }, { vrbo: 0, website: 0, other: 0, card: 0 });
  const usesGroupedBookingFees = year === 2026 && guests.length > 0 && eligibleForAnnual1099(owner.name);
  const grossCents = Math.round(total.grossPayout * 100);
  const cleaningCents = Math.round(total.cleaning * 100);
  const netAccommodationCents = Math.round(netAccommodation * 100);
  const previousBookingFeeCents = [total.taxes, feeTotals.vrbo, feeTotals.website, feeTotals.other, feeTotals.card]
    .reduce((sum, value) => sum + Math.round(value * 100), 0);
  const groupedBookingFeeCents = grossCents - cleaningCents - netAccommodationCents;
  const bookingFeeDifference = groupedBookingFeeCents - previousBookingFeeCents;
  const internalFee = usesGroupedBookingFees && !recipientCopy && bookingFeeDifference !== 0;
  const receiptLine = (label: string, value: string, divider = false) => {
    const classes = [
      divider ? "annual-receipt-divider" : "",
      label === "Net accommodation" ? "annual-net-accommodation" : "",
      label === "Total Gross payout" || label === "Gross Payout" ? "annual-total-gross-payout" : ""
    ].filter(Boolean);
    const emphasize = label === "Total Gross payout" || label === "Gross Payout" || label === "Net accommodation";
    return `<div${classes.length ? ` class="${classes.join(" ")}"` : ""}><dt>${emphasize ? `<strong>${escapeHtml(label)}</strong>` : escapeHtml(label)}</dt><dd>${emphasize ? `<strong>${value}</strong>` : value}</dd></div>`;
  };
  const rate = pmcRateLabel(owner, `${year}-01-01`, `${year}-12-31`);
  const pmcLabel = `PMC (${rate})`;
  const repairsAndExpenses = expenseItems.filter((item) => !recurring.includes(item));
  const recurringItems = expenseItems.filter((item) => recurring.includes(item));
  const ledgerTotal = (items: ExpenseLike[]) => items.reduce((sum, item) => sum + Math.round(item.amount * 100), 0) / 100;
  const ledgerReimbursements = ledgerTotal(repairsAndExpenses);
  const recurringTotal = ledgerTotal(recurringItems);
  const directVrboCleaning = ledgerTotal(directVrbo.filter((item) => receiptExpenseCategory(item) === "Direct Vrbo cleaning"));
  const directVrboOwnerNet = year === 2026 && showDirectVrbo && directVrboDeposit !== null
    ? (Math.round(directVrboDeposit * 100) - Math.round(directVrboCleaning * 100)) / 100 : null;
  const recordedVrboPmc = ledgerTotal(directVrbo.filter((item) => receiptExpenseCategory(item) === "Direct Vrbo management commission"));
  const annualVrboPmc = directVrboOwnerNet === null ? recordedVrboPmc : Math.round(directVrboOwnerNet * pmcPercent(owner, `${year}-01-01`) * 100) / 100;
  const body = `<section class="annual-payout-receipt" aria-label="Annual payout receipt"><dl>
    <!-- annual-gross-start -->
    ${usesGroupedBookingFees ? `
      ${receiptLine("Gross Payout", formatMoney(total.grossPayout), true)}
      ${receiptLine("Guest cleaning fees", formatMoney(-cleaningCents / 100))}
      ${receiptLine("Booking fees, taxes, linens, channel commission, credit card processing fees, insurance",
        formatMoney(-groupedBookingFeeCents / 100))}
    ` : `
    ${receiptLine("Gross Rentals", formatMoney(total.grossPayout))}
    ${showDirectVrbo ? receiptLine("Vrbo direct deposit to owner", directVrboDeposit === null ? "—" : formatMoney(directVrboDeposit)) : ""}
    ${receiptLine("Total Gross payout", formatMoney(combinedGrossPayout), true)}
    ${receiptLine("Guest cleaning/Channel Commission Offset Fees", formatMoney(-total.cleaning || 0))}
    ${receiptLine("Accommodation taxes", formatMoney(-total.taxes || 0))}
    ${receiptLine("Vrbo / HomeAway commission", formatMoney(-feeTotals.vrbo || 0))}
    ${receiptLine("Website fees", formatMoney(-feeTotals.website || 0))}
    ${receiptLine("Other channel commission", formatMoney(-feeTotals.other || 0))}
    ${receiptLine("Card processing fees", formatMoney(-feeTotals.card || 0))}
    `}
    <!-- annual-gross-end -->
    ${receiptLine(directVrboOwnerNet === null ? "Net accommodation" : "Net Accommodation (Ocean Vacations)", formatMoney(netAccommodation), true)}
    ${directVrboOwnerNet === null ? "" : receiptLine("Vrbo Direct Deposit Paid To Owner", formatMoney(directVrboDeposit!))}
    ${showDirectVrbo ? receiptLine(directVrboOwnerNet === null ? "Direct Vrbo cleaning" : "Vrbo Cleaning", formatMoney(-directVrboCleaning || 0)) : ""}
    ${directVrboOwnerNet === null ? "" : `
      ${receiptLine("Net Accommodation (Vrbo)", formatMoney(directVrboOwnerNet))}
      ${receiptLine("Net Accommodation (Incl. Vrbo)", formatMoney((Math.round(netAccommodation * 100) + Math.round(directVrboOwnerNet * 100)) / 100), true)}
    `}
    ${receiptLine(directVrboOwnerNet === null ? pmcLabel : `Property Management Commission (PMC) ${rate}`, formatMoney(-pmc || 0))}
    ${showDirectVrbo ? receiptLine(directVrboOwnerNet === null ? `Direct Vrbo ${pmcLabel}`
      : `Vrbo Property Management Commission (PMC) ${rate}`, formatMoney(-annualVrboPmc || 0)) : ""}
    ${owner.type === "payout" ? `${receiptLine(directVrboOwnerNet === null ? "Recurring charges" : "Recurring Charges", formatMoney(-statementTotals.recurringCharges))}
      ${receiptLine("Management Reimbursements", formatMoney(-(showDirectVrbo ? ledgerReimbursements : statementTotals.expenses) || 0))}`
      : receiptLine("Expenses/Adjustments/credits (see account ledger)", formatMoney(-(statementTotals.expenses + recurringTotal) || 0))}
    ${receiptLine(directVrboOwnerNet === null ? "Owner-stay cleaning" : "Owner Stay Cleaning", formatMoney(-statementTotals.ownerStay || 0))}
    ${statementTotals.annualAdjustment ? receiptLine("Agreed Payout Adjustment", formatMoney(statementTotals.annualAdjustment)) : ""}
  </dl><dl>
    ${directVrboOwnerNet === null ? "" : `
      ${receiptLine("Vrbo Direct Deposit Paid To Owner", formatMoney(directVrboDeposit!))}
      ${receiptLine("Total Net To Owner (incl. VRBO)", formatMoney(totalWithDirectVrbo(ownerPayout, directVrboDeposit!)), true)}
    `}
    ${receiptLine(isDraft ? "Owner net payout / draft" : directVrboOwnerNet === null ? "Owner net" : "Net To Owner From Ocean Vacations", formatMoney(ownerPayout), true)}
    <!-- annual-ach-summary -->
  </dl>${directVrboOwnerNet === null ? "" : vrboCleaningPaymentNote}${internalFee ? `<!-- annual-admin-paf-start --><div class="annual-admin-paf"><strong>PAF</strong> ${formatMoney(bookingFeeDifference / 100)}
    <small>Original fees ${formatMoney(previousBookingFeeCents / 100)} · PAF added ${formatMoney(bookingFeeDifference / 100)} · Displayed fees ${formatMoney(groupedBookingFeeCents / 100)}</small></div><!-- annual-admin-paf-end -->` : ""}</section>
  `;
  const ledgers = annualExpenseLedger("Expenses/Adjustments/credits", repairsAndExpenses, recipientCopy) + annualExpenseLedger("Recurring Charges", recurringItems, recipientCopy);
  return { body, ledgers, directVrboDeposit, internalPaf: guests.length > 0 && eligibleForAnnual1099(owner.name) ? bookingFeeDifference / 100 : undefined, summary: { ownerPayout, pmc, grossPayout: total.grossPayout, combinedGrossPayout,
    ...(directVrboOwnerNet === null ? {} : { directVrboCleaning }) } };
}

function monthly1099Table(rows: CalculatedReservation[], expenses: ExpenseLike[], year: number) {
  const body = monthLabels
    .map((label, index) => {
      const month = index + 1;
      const monthRows = rows.filter((row) => {
        const checkIn = parseDate(row.checkIn);
        return checkIn && checkIn.getUTCFullYear() === year && checkIn.getUTCMonth() + 1 === month;
      });
      const monthExpenses = expenses.filter((expense) => expense.year === year && expense.month === month);
      const netAccommodation = monthRows.reduce((sum, row) => sum + row.netAccommodation, 0);
      const pmc = monthRows.reduce((sum, row) => sum + row.pmc, 0);
      const expenseTotal = monthExpenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
      const netToOwner = netAccommodation - pmc - expenseTotal;
      return `
      <tr>
        <td>${escapeHtml(label)}</td>
        <td>${formatMoney(netAccommodation)}</td>
        <td>${formatMoney(pmc)}</td>
        <td>${formatMoney(expenseTotal)}</td>
        <td>${formatMoney(netToOwner)}</td>
      </tr>`;
    })
    .join("");

  return `
    <div class="table-wrap">
      <table>
        <thead><tr><th>Month</th><th>Net Accommodation</th><th>PMC</th><th>Expenses</th><th>Net To Owner</th></tr></thead>
        <tbody>${body}</tbody>
      </table>
    </div>
  `;
}

function expensesTable(
  expenses: ExpenseLike[],
  title = "Expenses",
  options: { includeProperty?: boolean; readOnly?: boolean; hideHeading?: boolean; hideInvoice?: boolean } = {}
) {
  const includeProperty = options.includeProperty !== false;
  const columnCount = (includeProperty ? 6 : 5) + (options.readOnly ? 0 : 1) - (options.hideInvoice ? 1 : 0);
  const body = expenses
    .map((expense) => {
      const kind = String(expense._id || "").includes(":") ? "recurring" : "expense";
      return `
      <tr${kind === "expense" && expense._id ? ` data-expense-id="${escapeHtml(expense._id)}"` : ""}>
        ${includeProperty ? `<td>${escapeHtml(expense.property)}</td>` : ""}
        <td>${escapeHtml(expense.type)}</td>
        <td>${escapeHtml(expense.notes || "")}</td>
        <td>${escapeHtml(expense.vendor || "")}</td>
        <td>${formatMoney(Number(expense.amount || 0))}</td>
        ${options.hideInvoice ? "" : `<td>${expenseInvoiceLink(expense.invoiceUrl)}</td>`}
        ${editActions(kind, expense._id, { readOnly: options.readOnly })}
      </tr>`
    })
    .join("");

  return `
    ${options.hideHeading ? "" : `<h2>${escapeHtml(title)}</h2>`}
    <div class="table-wrap">
      <table>
        <thead><tr>${includeProperty ? "<th>Property</th>" : ""}<th>Type</th><th>Note</th><th>Vendor</th><th>Amount</th>${options.hideInvoice ? "" : "<th>Invoice</th>"}${options.readOnly ? "" : "<th>Actions</th>"}</tr></thead>
        <tbody>${body || `<tr><td colspan="${columnCount}">&nbsp;</td></tr>`}</tbody>
        ${expenses.length ? `<tfoot><tr><th scope="row">Totals</th><td></td><td></td>${includeProperty ? "<td></td>" : ""}
          <td>${formatMoney(expenses.reduce((sum, expense) => sum + Math.round(Number(expense.amount || 0) * 100), 0) / 100)}</td>
          ${options.hideInvoice ? "" : "<td></td>"}${options.readOnly ? "" : "<td></td>"}</tr></tfoot>` : ""}
      </table>
    </div>
  `;
}

export function restoreArchivedStatementInvoices(html: string, expenses: ExpenseLike[]) {
  const properties = [...new Set(expenses.map((expense) => expense.property))];
  const source = expensesTable(expenses, "Owner Expenses", { readOnly: true }) + properties.map((property) =>
    `<section class="property-section"><h2>${escapeHtml(property)}</h2>${expensesTable(
      expenses.filter((expense) => expense.property === property), "Property Expenses", { includeProperty: false, readOnly: true }
    )}</section>`).join("");
  return restoreStatementInvoiceLinks(html, source);
}

function statementPropertyBreakdown(title: string, columns: string[],
  rows: { property: string; address?: string; values: (number | string | null)[] }[], total: (number | string | null)[], note = "") {
  if (!rows.length) return "";
  // Present expenses as charges and credits as reductions only in the breakdown.
  // Keep the signed ledger values for reconciliation and the payout column.
  const chargeColumns = new Set(["Expenses", "Management Reimbursements", "Recurring Monthly Charges"]);
  const cells = (values: (number | string | null)[]) => values.map((value, index) => {
    const display = typeof value === "number" && chargeColumns.has(columns[index]) ? -value : value;
    return `<td>${display === null ? "—" : typeof display === "number" ? formatMoney(display) : escapeHtml(display)}</td>`;
  }).join("");
  return `<!-- statement-property-breakdown-start --><section class="statement-property-breakdown"><h2>${title}</h2>
    <div class="table-wrap"><table><thead><tr><th>Property</th>${columns.map((label) => `<th>${label}</th>`).join("")}</tr></thead>
    <tbody>${rows.map(({ property, address, values }) => `<tr><th scope="row">${escapeHtml(property)}
      ${address && address !== property ? `<small class="annual-property-address">${escapeHtml(address)}</small>` : ""}</th>${cells(values)}</tr>`).join("")}</tbody>
    <tfoot><tr><th scope="row">Total</th>${cells(total)}</tr></tfoot></table></div>
    ${note ? `<small>${escapeHtml(note)}</small>` : ""}</section><!-- statement-property-breakdown-end -->`;
}

export function layoutPublishedAnnualPropertyBreakdown(html: string, locks: FinalMonthInput[] = []) {
  html = inlineSavedNetExplanation(html);
  const header = html.match(/<header\b[^>]*\bdata-annual-receipt-in-header\b[^>]*>[^]*?<\/header>/)?.[0];
  const legacy = header?.match(statementPropertyAddressList)?.[0];
  if (!header || !legacy) return html;

  const clean = html.replace(legacy, "");
  if (clean.includes('class="statement-property-breakdown"')) return clean;
  const decode = (value: string) => value.replace(/&(amp|lt|gt|quot);/g, (entity) =>
    ({ "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"' })[entity] || entity).trim();
  const properties = [...legacy.matchAll(/<strong>Property ID:<\/strong> ([^<]+)<\/div>\s*(?:<div><strong>Property Address:<\/strong><br>([^<]+)<\/div>)?/g)]
    .map(([, property, address]) => ({ property: decode(property), address: address ? decode(address) : undefined }));
  const net = header.replace(/ <small class="net-accommodation-exclusions"[^>]*>[^<]*<\/small>/g, "").match(/<dt>(?:<strong>)?Net accommodation(?:<\/strong>)?<\/dt><dd>(?:<strong>)?(-?\$[\d,]+\.\d{2})/i)?.[1];
  const total = net ? Math.round(Number(net.replace(/[$,]/g, "")) * 100) : null;
  const assigned = properties.map(({ property }) => property);
  const lockedValues = assigned.map((property) => {
    if (!locks.length) return null;
    const values = locks.map((lock) => lockedPropertyNetCents(lock, assigned, property));
    return values.some((value) => value === null) ? null : values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  });
  const reservationValues = assigned.map((property) => {
    const reservation = [...html.matchAll(/<details class="property-section annual-reservations"[^>]*><summary>([^<]+) Reservations<\/summary>([^]*?)<\/details>/g)]
      .find(([, name]) => samePerformanceProperty(decode(name), property));
    const footer = reservation?.[2].match(/<tfoot>[^]*?<\/tfoot>/)?.[0];
    const headers = [...(reservation?.[2].match(/<thead>[^]*?<\/thead>/)?.[0] || "").matchAll(/<th[^>]*>([^<]+)<\/th>/g)];
    const column = headers.findIndex(([, label]) => label === "Net Acc.");
    const cells = [...(footer || "").matchAll(/<td[^>]*>([^<]*)<\/td>/g)];
    const amount = column > 0 ? cells[column - 1]?.[1] : undefined;
    return amount && /^-?\$[\d,]+\.\d{2}$/.test(amount) ? Math.round(Number(amount.replace(/[$,]/g, "")) * 100) :
      reservation ? null : 0;
  });
  const reconciles = (values: (number | null)[]) => total !== null && values.every((value) => value !== null) &&
    values.reduce<number>((sum, value) => sum + (value ?? 0), 0) === total;
  const amounts = assigned.length === 1 ? [total] : reconciles(lockedValues) ? lockedValues :
    reconciles(reservationValues) ? reservationValues : assigned.map(() => null);
  const table = statementPropertyBreakdown("Property Breakdown", ["Net Accommodation"],
    properties.map((property, i) => ({ ...property, values: [amounts[i] === null ? null : amounts[i]! / 100] })),
    [total === null ? null : total / 100]);
  return clean.replace("</header>", () => "</header>" + table);
}

const eranBreakdownColumns = ["Gross Payout", "Net Acc.", "PMC", "Cleaning Fee", "VRBO/Website Fee", "Expenses", "Amount Due"];

function savedPropertyReservationTable(snapshot: string, property: string) {
  const section = snapshot.split(/<section\b[^>]*class="property-section(?: [^"]*)?"[^>]*>/i).slice(1).find((block) => {
    const name = block.match(/<header class="property-header">[^]*?<h2>([^<]+)<\/h2>/)?.[1];
    return name && samePerformanceProperty(property, name);
  });
  const table = section?.match(/(?:<summary\b[^>]*>|<h[23]\b[^>]*>)\s*(?:[▼▾]\s*)?Reservations\s*<\/(?:summary|h[23])>[^]*?<table[^>]*>([^]*?)<\/table>/i)?.[1] ??
    [...(section || "").matchAll(/<table\b[^>]*>([^]*?)<\/table>/gi)]
      .map(([, content]) => content).find((content) => /<th\b[^>]*>\s*Check In\s*<\/th>/i.test(content));
  if (!table) return undefined;
  const headings = [...(table.match(/<thead>[^]*?<\/thead>/i)?.[0] || "").matchAll(/<th\b[^>]*>([^<]+)<\/th>/gi)]
    .map(([, label]) => label.trim().toLowerCase());
  const data = table.match(/<tbody>[^]*?<\/tbody>/i)?.[0] || "";
  const rows = [...data.matchAll(/<tr\b[^>]*>([^]*?)<\/tr>/gi)]
    .map(([, row]) => [...row.matchAll(/<td\b[^>]*>([^]*?)<\/td>/gi)].map(([, cell]) => cell.replace(/<[^>]*>/g, "").trim()))
    .filter((row) => row.length >= headings.length - Number(headings.includes("actions")));
  return { headings, rows, empty: data.includes("No reservations found.") };
}

function sumSavedReservationColumn(table: NonNullable<ReturnType<typeof savedPropertyReservationTable>>, label: string) {
  if (table.empty) return 0;
  const column = table.headings.indexOf(label.toLowerCase());
  if (column < 0 || !table.rows.length) return null;
  const amounts = table.rows.map((row) => row[column]);
  if (!amounts.every((amount) => /^-?\$[\d,]+\.\d{2}$/.test(amount || ""))) return null;
  return amounts.reduce((sum, amount) => sum + Math.round(Number(amount.replace(/[$,]/g, "")) * 100), 0) / 100;
}

// Allocate the monthly commission in whole cents by largest remainder. Only
// the displayed copies change, never the underlying reservations or ACH total.
function monthlyCommissionRows(rows: CalculatedReservation[], commission: number) {
  const target = Number(formatMoney(commission).replace(/[$,.]/g, ""));
  const shares = rows.map((row, index) => {
    // A cent of accommodation times a whole percentage has four decimal places.
    const units = Math.round(row.pmc * 10000);
    const cents = Math.floor(units / 100);
    return { index, cents, fraction: units - cents * 100 };
  });
  const remaining = target - shares.reduce((sum, share) => sum + share.cents, 0);
  const ranked = shares.filter(share => share.fraction > 0)
    .sort((a, b) => b.fraction - a.fraction || rows[a.index].id.localeCompare(rows[b.index].id));
  if (remaining < 0 || remaining > ranked.length) return rows;
  for (const share of ranked.slice(0, remaining)) share.cents++;
  return rows.map((row, index) => ({ ...row, pmc: shares[index].cents / 100 }));
}

function eranPropertyBreakdown(year: number, month: number, propertyNames: string[], rows: CalculatedReservation[],
  expenses: { property?: string; amount: number; type?: string; notes?: string; vendor?: string }[] = [], snapshot?: string, locked?: FinalMonthInput["totals"], draftDue?: number, cleaningPayment = 0, livePmc?: number) {
  const sum = (amounts: number[]) => amounts.reduce((total, amount) => total + Math.round(amount * 100), 0) / 100;
  const guests = rows.filter((row) => !row.isOwnerStay);
  const liveValues = (property: string) => {
    const reservations = guests.filter((row) => samePerformanceProperty(row.property, property));
    return [
      sum(reservations.map((row) => row.grossPayout)),
      sum(reservations.map((row) => row.netAccommodation)),
      sum(reservations.map((row) => row.pmc)),
      sum(reservations.map((row) => row.cleaning)),
      sum(reservations.map((row) => row.websiteVrboFee)),
      sum(reservations.map((row) => row.manualAmountDue ?? row.pmc + row.cleaning + row.websiteVrboFee))
    ];
  };
  const live = propertyNames.map(liveValues);
  const reconciled = locked && [[1, locked.netAccommodation], [2, locked.pmc]].every(([column, amount]) =>
    Math.round(sum(live.map((values) => values[column])) * 100) === Math.round(amount * 100));
  const savedSummary = (label: RegExp) => {
    const entries = [...(snapshot || "").matchAll(/<(dt|span)>([^<]+)<\/\1>\s*<(?:dd|strong)>(-?\$[\d,]+\.\d{2})<\/(?:dd|strong)>/gi)];
    const value = entries.find(([, , name]) => label.test(name.trim()))?.[3];
    return value === undefined ? null : Number(value.replace(/[$,]/g, ""));
  };
  const savedTotals = [savedSummary(/^gross payout$/i), locked?.netAccommodation ?? savedSummary(/^net accommodation$/i),
    locked?.pmc ?? livePmc ?? savedSummary(/^pmc$|^property management commission/i), savedSummary(/^cleaning(?: fees?)?$/i),
    savedSummary(/^website vrbo fee$|^vrbo\/website fee$/i), locked ? -locked.expenses : null, savedSummary(/^draft due$/i)];
  const liveMatches = reconciled && [0, 3, 4].every((column) => savedTotals[column] == null ||
    sum(live.map((values) => values[column])) === savedTotals[column]);
  const propertyRows = propertyNames.map((property, index) => {
    const table = snapshot === undefined ? undefined : savedPropertyReservationTable(snapshot, property);
    const values = eranBreakdownColumns.filter((label) => label !== "Expenses").map((label, column) =>
      snapshot === undefined || liveMatches ? live[index][column] : table ? sumSavedReservationColumn(table, label) : null);
    const charges = sum(expenses.filter((line) => samePerformanceProperty(line.property || "", property)).map((line) => line.amount));
    const stays = sum(rows.filter((row) => row.isOwnerStay && samePerformanceProperty(row.property, property)).map(ownerStayCharge));
    if (values[5] !== null) values[5] += charges + (snapshot === undefined || reconciled ? stays : 0);
    values.splice(5, 0, -charges);
    return { property, values };
  });
  const ownerCharges = sum(expenses
    .filter(line => !propertyNames.some(property => samePerformanceProperty(line.property || "", property)))
    .map(line => line.amount));
  if (ownerCharges) propertyRows.push({ property: "Owner Level Charges",
    values: [null, null, null, null, null, -ownerCharges, ownerCharges] });
  if (cleaningPayment && draftDue !== undefined) propertyRows.push({ property: "Cleaning payment already processed",
    values: [null, null, null, null, null, null, -cleaningPayment] });
  const columnSums = eranBreakdownColumns.map((_, column) => sum(propertyRows.map(({ values }) => values[column] ?? 0)));
  const totals = columnSums.map((amount, column) => {
    const statementAmount = column === 6 && draftDue !== undefined ? draftDue : savedTotals[column];
    return statementAmount ?? (column !== 5 && propertyRows.slice(0, propertyNames.length).some(({ values }) => values[column] === null)
      ? null : amount);
  });
  const remainder = totals.map((amount, column) => {
    const difference = amount === null ? 0 : Math.round((amount - columnSums[column]) * 100) / 100;
    return difference || null;
  });
  if (remainder.some((amount) => amount !== null)) {
    const roundingOnly = remainder.every((amount) => Math.abs(amount ?? 0) <= 0.05);
    propertyRows.push({ property: roundingOnly ? "Rounding adjustment" : snapshot ? "Unallocated statement amounts" : "Other statement charges",
      values: remainder });
  }
  const note = year === 2026 && month === 12
    ? "The former Tuscan C and 400A listings are inactive. After January 5, 2027, only the current listings will appear on new statements."
    : "";
  return statementPropertyBreakdown(`${monthLabels[month - 1]} Property Breakdown`, eranBreakdownColumns, propertyRows, totals, note);
}

function lockedPropertyNetCents(lock: FinalMonthInput, assigned: string[], property: string,
  recorded = propertySplitsFromSnapshot(lock.htmlSnapshot || "") ?? []) {
  if (lock.propertyFigures) return lock.propertyFigures.reduce((sum, item) =>
    sum + (samePerformanceProperty(item.property, property) ? Math.round(item.netAccommodation * 100) : 0), 0);
  const sum = (items: typeof recorded) => items.reduce((total, split) => total + Math.round(split.netAccommodation * 100), 0);
  const matching = recorded.filter((split) => samePerformanceProperty(split.property, property));
  if (matching.length) return sum(matching);
  const total = Math.round(lock.totals.netAccommodation * 100);
  if (!total && !recorded.length) return 0;
  const missing = assigned.filter((listing) => !recorded.some((split) => samePerformanceProperty(split.property, listing)));
  if (missing.length !== 1 || !samePerformanceProperty(missing[0], property) ||
    recorded.some((split) => !assigned.some((listing) => samePerformanceProperty(split.property, listing)))) return null;
  const remainder = total - sum(recorded);
  return (total >= 0 && remainder < 0) || (total <= 0 && remainder > 0) ? null : remainder;
}

function propertyStatementSummary(owner: OwnerLike, rows: CalculatedReservation[], expenses: ExpenseLike[]) {
  const ownerStayRows = rows.filter((row) => row.isOwnerStay);
  const ownerStayTotal = ownerStayRows.reduce((sum, row) => sum + ownerStayCharge(row), 0);
  const total = totals(rows, expenses, [], ownerStayTotal);
  const summary = owner.type === "draft"
    ? {
        grossPayout: total.grossPayout,
        netAccommodation: total.netAccommodation,
        cleaning: total.cleaning,
        pmc: total.pmc,
        websiteVrboFee: total.websiteVrboFee,
        expenses: total.expenses,
        draftDue: total.draftDue
      }
    : {
        netAccommodation: total.netAccommodation,
        pmc: total.pmc,
        expenses: total.expenses,
        ownerPayout: total.ownerPayout,
        bookedNights: total.bookedNights
      };

  return `
    <div class="property-metric-grid">
      ${Object.entries(summary)
        .map(([key, value]) => {
          const label = key.replace(/([A-Z])/g, " $1").replace(/^./, (char) => char.toUpperCase());
          const displayValue = key === "bookedNights" ? value : formatMoney(value);
          return `<div class="property-metric"><span>${escapeHtml(label)}</span><strong>${escapeHtml(displayValue)}</strong></div>`;
        })
        .join("")}
    </div>
  `;
}

function statementDetails(title: string, body: string) {
  return `<details class="statement-details" open><summary>${title}</summary>${body}</details>`;
}

function byProperty(
  rows: CalculatedReservation[],
  owner: OwnerLike,
  expenses: ExpenseLike[] = [],
  properties: PropertyLike[] = [],
  readOnly = false,
  assignedProperties: string[] = [],
  detailed = false
) {
  const isOwnerLevel = (expense: ExpenseLike) => ["", "owner", "recurring"].includes(lower(expense.property).trim());
  const keys = [
    ...new Set([
      ...rows.map((row) => row.property || "Unassigned"),
      ...expenses.filter((expense) => !isOwnerLevel(expense)).map((expense) => expense.property)
    ])
  ];
  for (const assigned of assignedProperties) {
    if (!keys.some((property) => samePerformanceProperty(property, assigned))) keys.push(assigned);
  }
  keys.sort((a, b) => a.localeCompare(b));

  return keys
    .map((property) => {
      const propertyRows = rows.filter((row) => (row.property || "Unassigned") === property);
      const guestRows = propertyRows.filter((row) => !row.isOwnerStay);
      const ownerStayRows = propertyRows.filter((row) => row.isOwnerStay);
      const propertyExpenses = expenses.filter((expense) => expense.property === property);
      const address = statementPropertyAddress(property, properties, propertyRows);
      return `
        <section class="property-section">
          <header class="property-header">
            <div>
              <span>Property</span>
              <h2>${escapeHtml(property)}</h2>
              ${address && address !== property ? `<p class="property-address">${escapeHtml(address)}</p>` : ""}
            </div>
          </header>
          ${propertyStatementSummary(owner, propertyRows, propertyExpenses)}
          ${statementDetails("Reservations", statementReservationTable(guestRows, owner, readOnly, detailed))}
          ${ownerStayRows.length ? statementDetails("Owner Stays", ownerStayTable(ownerStayRows, readOnly)) : ""}
          ${statementDetails("Property Expenses", expensesTable(propertyExpenses, "Property Expenses", { includeProperty: false, readOnly, hideHeading: true }))}
        </section>
      `;
    })
    .join("");
}

function overrideRecurring(owner: OwnerLike, request: ReportRequest, lines: { label: string; amount: number }[]) {
  const year = request.year || new Date().getUTCFullYear();
  const month = request.month || 1;
  return lines.map<ExpenseLike>((charge, index) => ({
    _id: `override:${index}:${year}-${month}`,
    ownerId: String(owner._id || owner.id || ""),
    property: "Recurring",
    type: charge.label,
    amount: Number(charge.amount || 0),
    month,
    year,
    vendor: "Recurring",
    notes: "Base recurring charge"
  }));
}

function final1099Body(finals: FinalMonthInput[], year: number, owner: OwnerLike, basis: TenNinetyNineBasis) {
  const builtOwner = buildOwner1099({
    ownerId: String(owner._id || owner.id || ""),
    ownerName: owner.name || "Owner",
    properties: owner.properties || [],
    year,
    finals,
    basis
  });
  const report = buildAnnual1099(year, [builtOwner], basis);
  const included = builtOwner.months.filter((row) => row.status === "final");
  return {
    built: {
      totals: {
        netAccommodation: centsOf(included, "netAccommodation"),
        pmc: centsOf(included, "pmc"),
        expenses: centsOf(included, "expenses"),
        netToOwner: centsOf(included, "netToOwner")
      },
      missingMonths: builtOwner.months.filter((row) => row.status === "missing").map((row) => row.month)
    },
    includedCount: included.length,
    reportingAmount: builtOwner.annualTotal,
    html: renderAnnual1099(report)
  };
}

function centsOf(rows: Array<{ netAccommodation: number; pmc: number; expenses: number; netToOwner: number }>, key: "netAccommodation" | "pmc" | "expenses" | "netToOwner") {
  return Math.round(rows.reduce((sum, row) => sum + row[key], 0) * 100) / 100;
}

function calculateRows(rows: NormalizedReservation[], owner: OwnerLike, settings: AppSettings, request: ReportRequest) {
  return rows.map((row) =>
    calculateReservation(row, owner, settings, {
      calculationSource: request.calculationSource || "reports"
    })
  );
}

function cleanCanceledRows(rows: CalculatedReservation[]) {
  return rows
    .filter((row) => {
      const isCanceled = row.status.toLowerCase().includes("cancel");
      if (!isCanceled) return true;
      return row.netAccommodation > 0 || row.grossPayout > 0 || row.ownerPayoutBeforeExpenses > 0;
    })
    .map((row) => {
      const isCanceled = row.status.toLowerCase().includes("cancel");
      if (!isCanceled) return row;
      return { ...row, guestName: `${row.guestName || row.confirmationCode || "Reservation"} (canceled with payout)` };
    });
}

export function buildOwnerReport(
  owner: OwnerLike,
  rows: NormalizedReservation[],
  rawExpenses: ExpenseLike[],
  settings: AppSettings,
  request: ReportRequest,
  properties: PropertyLike[] = []
): ReportResult {
  const period = periodFromRequest(request);
  owner = { ...owner, percent: pmcPercent(owner, period.startDate) };
  // Owner-wide reports share monthly results. A property filter must never inherit an owner-wide lock.
  const wholeStatement = request.reportKey === "statement" && !request.month &&
    !request.startDate && !request.endDate && !request.recurringOverride &&
    (!request.property || request.property === "all");
  const yearKey = request.year ?? Number(period.startDate.slice(0, 4));
  const locksByMonth = new Map((request.lockedMonths ?? [])
    .filter(lock => lock.year === yearKey && (!request.property || request.property === "all"))
    .map(lock => [lock.month, creditedLock(owner.name, lock)]));
  if (!request.recurringOverride) rawExpenses = reconcilePestCredits(owner, rawExpenses, true);
  const monthlyResults = new Map<number, Record<string, number | string>>();
  function monthlyResult(month: number) {
    const previous = monthlyResults.get(month);
    if (previous) return previous;
    const details: Record<string, number> = {};
    const monthly = buildOwnerReport(owner, rows, rawExpenses, settings, {
      captureMonth: values => Object.assign(details, values),
      reportKey: "statement", year: yearKey, month, calculationSource: request.calculationSource,
      property: request.property, hideZeroReservations: true
    }, properties).summary;
    const result = statementMonthTotals(owner, { ...details, ...monthly }, locksByMonth.get(month));
    monthlyResults.set(month, result);
    return result;
  }
  function rollup(months: Record<string, number | string>[]) {
    const keys = ["netAccommodation", "pmc", "expenses", "recurringCharges", "ownerStay",
      ...(owner.type === "draft" ? ["draftDue", "grossPayout", "cleaning", "websiteVrboFee"] : ["ownerPayout", "bookedNights"])];
    return approvedYenAnnualTerms(owner, yearKey, sumStatementMonths(months, keys));
  }
  if (request.reportKey === "statement") {
    rows = rows.filter((row) => ownerStatementPropertyVisible(owner, row.property));
    rawExpenses = rawExpenses.filter((expense) => ["", "owner", "recurring"].includes(lower(expense.property).trim()) ||
      ownerStatementPropertyVisible(owner, expense.property));
  }
  const managed = ownerSchedule(owner).startMonth || request.reportKey === "statement" || (request.reportKey === "1099" && request.current1099)
    ? ownerManagementWindow(owner, Number(period.startDate.slice(0, 4))) : undefined;
  const startDate = managed && managed.startDate > period.startDate ? managed.startDate : period.startDate;
  const endDate = managed && managed.endDate < period.endDate ? managed.endDate : period.endDate;
  const calculatedRows = cleanCanceledRows(calculateRows(filterRows(rows, request, startDate, endDate), owner, settings, request));
  let reportRows = request.hideZeroReservations
    ? calculatedRows.filter((row) => row.isOwnerStay || [row.grossPayout, row.netAccommodation, row.ownerPayoutBeforeExpenses, row.cleaning].some((value) => Math.abs(value) >= 0.005))
    : calculatedRows;
  if ((request.reportKey === "1099" && request.current1099) || wholeStatement) {
    const frozen = [...locksByMonth.values()].filter(lock => lock.reservationLines && managed &&
      lock.month >= managed.firstMonth && lock.month <= managed.lastMonth);
    if (frozen.length) {
      const months = new Set(frozen.map(lock => lock.month));
      reportRows = [...reportRows.filter(row => !months.has(Number(row.checkIn.slice(5, 7)))),
        ...frozen.flatMap(lock => lock.reservationLines ?? [])].sort((a, b) => a.checkIn.localeCompare(b.checkIn));
    }
  }
  // Include December setup purchases on 120-14 statements only. Reservations,
  // scheduled charges and tax reports still use the January management start.
  const includeSetup = request.reportKey === "statement" && yearKey === 2026 &&
    managed?.startDate === "2027-01-01" && isLora12014(owner.name);
  const expenseStart = includeSetup && period.startDate < "2026-12-01" ? "2026-12-01"
    : includeSetup ? period.startDate : startDate;
  const firstStatementMonth = includeSetup ? 12 : managed?.firstMonth ?? 1;
  let filteredExpenses = filterExpenses(rawExpenses, request, expenseStart, endDate);
  let recurring = wholeStatement || startDate > endDate ? [] : Array.isArray(request.recurringOverride)
    ? overrideRecurring(owner, request, request.recurringOverride)
    : recurringExpenses(owner, startDate, endDate, true);
  const statementMonths = wholeStatement && managed
    ? Array.from({ length: Math.max(0, managed.lastMonth - firstStatementMonth + 1) }, (_, i) => firstStatementMonth + i)
    : [];
  if (wholeStatement) {
    filteredExpenses = statementMonths.flatMap(month => statementExpenseLedger(yearKey, month,
      filteredExpenses.filter(item => item.month === month), locksByMonth.get(month)));
    recurring = statementMonths.flatMap(month => recurringForStatementMonth(owner, yearKey, month, locksByMonth.get(month)));
  }
  const ownerStayRows = reportRows.filter((row) => row.isOwnerStay);
  const ownerStayTotal = ownerStayRows.reduce((sum, row) => sum + ownerStayCharge(row), 0);
  const total = totals(reportRows, filteredExpenses, recurring, ownerStayTotal);
  if (request.reportKey === "statement" && request.month && request.captureMonth) {
    const figures = performanceListings(owner, reportRows.map(row => row.property)).map(property => {
      const group = reportRows.filter(row => samePerformanceProperty(row.property, property));
      const charges = filteredExpenses.filter(line => samePerformanceProperty(line.property, property));
      const stays = group.reduce((sum, row) => row.isOwnerStay ? sum + ownerStayCharge(row) : sum, 0);
      const { grossPayout, cleaning, websiteVrboFee, netAccommodation, pmc, expenses, draftDue } =
        totals(group.filter(row => !row.isOwnerStay), charges, [], stays);
      return { property, grossPayout, cleaning, websiteVrboFee, netAccommodation, pmc, expenses, draftDue };
    });
    request.captureMonth({ grossPayout: total.grossPayout, cleaning: total.cleaning, taxes: total.taxes,
      websiteVrboFee: total.websiteVrboFee, ownerStay: ownerStayTotal, bookedNights: total.bookedNights }, figures, filteredExpenses, reportRows);
  }
  const name = owner.name || "Owner";
  const legalName = owner.w9LegalName?.trim() || owner.w9BusinessName?.trim() || name;
  const addressByProperty = (property: string) => griPropertyAddress(property, properties, reportRows);
  const ownerProperties = request.property && request.property !== "all" ? [request.property]
    : [...new Set([...(owner.properties || []), ...reportRows.map((row) => row.property)].filter(Boolean))];
  const propertyAddresses = [...new Set(ownerProperties.map(addressByProperty).filter(Boolean))];
  const addressHeader = propertyAddresses.length ? `<div class="owner-report-addresses">${propertyAddresses.map((address) =>
    `<div>${escapeHtml(address)}</div>`).join("")}</div>` : "";

  if (request.reportKey === "splitCleaning") {
    const cleaningTotal = reportRows.reduce((sum, row) => sum + row.cleaning, 0);
    const reservationRows = reportRows.map((row) => `
      <tr>
        <td>${escapeHtml(row.property)}</td>
        <td>${escapeHtml(row.guestName || row.confirmationCode || "Reservation")}</td>
        <td>${escapeHtml(formatShortDate(row.checkIn))}</td>
        <td>${escapeHtml(formatShortDate(row.checkOut))}</td>
        <td>${formatMoney(row.cleaning)}</td>
      </tr>`).join("");
    const body = `
      <section class="property-section">
        <header class="property-header"><div><span>Reservations</span><h2>Cleaning Fees</h2></div></header>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Property</th><th>Guest</th><th>Check In</th><th>Check Out</th><th>Cleaning Fee</th></tr></thead>
            <tbody>${reservationRows || '<tr><td colspan="5">No reservations found for this period.</td></tr>'}</tbody>
            <tfoot><tr><th colspan="4">Total Cleaning Fees</th><th>${formatMoney(cleaningTotal)}</th></tr></tfoot>
          </table>
        </div>
      </section>`;
    const summary = { reservations: reportRows.length, totalCleaningFees: cleaningTotal };
    return {
      title: `${name} Split Cleaning Report`,
      periodLabel: period.label,
      summary,
      html: reportShell(`${legalName} Split Cleaning Report`, period.label, body, summary, addressHeader)
    };
  }

  if (request.reportKey === "income") {
    const guestRows = reportRows.filter((row) => !row.isOwnerStay);
    const income = totals(guestRows, filteredExpenses, recurring, ownerStayTotal);
    const summary = {
      totalPayout: income.grossPayout,
      netAccommodation: income.netAccommodation,
      cleaning: income.cleaning,
      pmc: income.pmc,
      ownerPayout: income.ownerPayout
    };
    const body = request.property
      ? propertyReservationSummary(guestRows)
      : `
        <section class="property-section">
          <header class="property-header">
            <div>
              <span>Summary</span>
              <h2>All Properties Summary</h2>
            </div>
          </header>
          ${propertyReservationSummary(guestRows)}
        </section>
        ${propertySections(guestRows)}
      `;
    return {
      title: `${name} Income Report`,
      periodLabel: period.label,
      summary,
      html: reportShell(`${legalName} Income Report`, period.label, body, summary, addressHeader)
    };
  }

  if (request.reportKey === "gri") {
    const guestRows = reportRows.filter((row) => !row.isOwnerStay);
    const property = request.property || guestRows[0]?.property || rows[0]?.property || "Property";
    const officialAddress = griPropertyAddress(property, properties, guestRows);
    const storedProperty = griStoredProperty(property, properties);
    const body = griReportDocument(property, officialAddress, guestRows, period, storedProperty);
    return {
      title: officialAddress ? `${officialAddress} GRI Report` : "Gross Rental Income Report",
      periodLabel: period.label,
      summary: { grossPayout: guestRows.reduce((sum, row) => sum + row.grossPayout, 0), reservations: guestRows.length },
      html: body
    };
  }

  if (request.reportKey === "1099" && request.current1099) {
    const year = request.year || new Date().getUTCFullYear();
    const { firstMonth, lastMonth } = ownerManagementWindow(owner, year);
    const inScope = (month: number) => month >= firstMonth && month <= lastMonth;
    const inScopeLocks = [...locksByMonth.values()].filter(entry => inScope(entry.month));
    const inScopeExpenses = Array.from({ length: lastMonth - firstMonth + 1 }, (_, index) => firstMonth + index)
      .flatMap((month) => statementExpenseLedger(year, month, filteredExpenses.filter((expense) => expense.month === month),
        inScopeLocks.find((entry) => entry.month === month)));
    const monthSummaries = Array.from({ length: 12 }, (_, index): Record<string, number | string> =>
      inScope(index + 1) ? monthlyResult(index + 1) : {});
    const payoutKey = owner.type === "draft" ? "draftDue" : "ownerPayout";
    const statementTotals: Record<string, number> = { ...rollup(monthSummaries),
      ...sumStatementMonths(monthSummaries, ["grossPayout", "cleaning", "taxes"]) };
    const { body, ledgers, summary, directVrboDeposit, internalPaf } = current1099Receipt(owner, reportRows, inScopeExpenses, year, statementTotals, firstMonth, lastMonth, request.annualRecipientCopy, inScopeLocks);
    const monthlyNet = monthSummaries.map((statement) =>
      (owner.type === "draft" ? -1 : 1) * Math.round(Number(statement[payoutKey] || 0) * 100) / 100);
    const reportPeriod = `January 1 – December 31, ${year}`;
    const recipient = annualOwnerDisplayName(owner);
    const dba = owner.w9BusinessName?.trim();
    const headerDetails = `<address class="annual-company-details">
      3721 Annandale Dr., Myrtle Beach, SC 29577<br>
      843-222-6516 · oceanvacationsmb@gmail.com
      ${/^eran maron$/i.test(owner.name.trim()) ? "" : "<br>EIN 88-3205697"}
    </address>
    <div class="annual-owner-details">
      <strong>${escapeHtml(recipient)}</strong>
      ${dba && dba !== recipient ? `<div class="annual-owner-dba">DBA ${escapeHtml(dba)}</div>` : ""}
      ${ownerMailingAddressHtml(owner)}
      ${request.annualOwnerTaxId ? `<div class="annual-owner-tax-id">${escapeHtml(request.annualOwnerTaxId.type)} ${escapeHtml(request.annualOwnerTaxId.value)}</div>` : ""}
    </div>`;
    const annualSummary = { ...summary, ...(statementTotals.annualAdjustment ? { agreedAnnualPayout: 1 } : {}), firstStatementMonth: firstMonth, lastStatementMonth: lastMonth,
      ...(directVrboDeposit === null ? {} : { directVrboDeposit }),
      ...Object.fromEntries(monthlyNet.map((amount, index) => [`statementMonth${index + 1}`, amount])) };
    const entries = request.annualAchEntries;
    if (request.captureAccountantPage && eligibleForAnnual1099(owner.name)) {
      const check = buildOwnerPaymentCheck(year, annualSummary,
        (entries || []).map(entry => ({ ...entry, timestamp: dateValue(entry.date) })), recipient);
      const completed = check.months.slice(check.firstMonth - 1, check.lastMonth)
        .some(month => month.transactions.some(entry => !entry.pending && !entry.returned));
      request.captureAccountantPage({
        year, recipient, dba, address: owner.mailingAddress,
        ein: request.annualOwnerTaxId?.type === "EIN" ? request.annualOwnerTaxId.value : undefined,
        net: statementTotals.netAccommodation, pmc: statementTotals.pmc,
        recurring: statementTotals.recurringCharges, expenses: statementTotals.expenses,
        cleaning: statementTotals.ownerStay, adjustment: statementTotals.annualAdjustment || 0,
        processedCents: completed ? check.processedNet : null
      });
    }
    const revenueProperties = performanceListings(owner, reportRows.map((row) => row.property));
    const annualProperties = statementPropertyBreakdown("Property Breakdown", ["Net Accommodation"],
      revenueProperties.map((property) => {
        const perMonth = monthSummaries.map((_, index) => {
          const month = index + 1;
          if (!inScope(month)) return 0;
          const lock = inScopeLocks.find((entry) => entry.month === month);
          if (lock) return lockedPropertyNetCents(lock, revenueProperties, property);
          return Math.round(reportRows.filter((row) => !row.isOwnerStay &&
            samePerformanceProperty(row.property, property) && Number(row.checkIn.slice(5, 7)) === month)
            .reduce((sum, row) => sum + row.netAccommodation, 0) * 100);
        });
        const amount = perMonth.some((value) => value === null) ? null : perMonth.reduce<number>((sum, value) => sum + (value ?? 0), 0) / 100;
        return { property, address: statementPropertyAddress(property, properties, reportRows),
          values: [revenueProperties.length === 1 ? statementTotals.netAccommodation : amount] };
      }), [statementTotals.netAccommodation]);
    const revenueRows = revenueProperties.map((property) => ({
      property, projected: propertyRevenueTarget(owner, property),
      gross: monthSummaries.reduce((sum, _, index) => {
        const frozen = locksByMonth.get(index + 1)?.propertyFigures;
        const amount = frozen ? frozen.filter(item => samePerformanceProperty(item.property, property)).reduce((n, item) => n + item.grossPayout, 0)
          : reportRows.filter(row => !row.isOwnerStay && Number(row.checkIn.slice(5, 7)) === index + 1 &&
            samePerformanceProperty(row.property, property)).reduce((n, row) => n + row.grossPayout, 0);
        return sum + (inScope(index + 1) ? Math.round(amount * 100) : 0);
      }, 0) / 100
    }));
    const revenueTotal = propertyPerformanceTotals(revenueRows);
    const signedDifference = (actual: number, projected: number) => {
      const difference = Math.round((actual - projected) * 100) / 100;
      return `${difference > 0 ? "+" : ""}${formatMoney(difference)}`;
    };
    const annualPerformance = (projected: number, actual: number) => {
      const difference = Math.round((actual - projected) * 100) / 100;
      return `<dl class="annual-performance-inline">
          <div><dt>Projected Gross Revenue</dt><dd>${projected > 0 ? formatMoney(projected) : "—"}</dd></div>
          <div><dt>Actual Gross Revenue</dt><dd>${formatMoney(actual)}</dd></div>
          <div><dt>Difference</dt><dd>${projected > 0 ? `${difference > 0 ? "+" : ""}${formatMoney(difference)}` : "—"}</dd></div>
        </dl>`;
    };
    const projectedCards = revenueProperties.length > 1
      ? `<div class="table-wrap property-performance-table"><table>
        <thead><tr><th>Property</th><th>Projected Gross</th><th>Actual Gross</th><th>Difference</th></tr></thead><tbody>
        ${revenueRows.map(({ property, projected, gross }) =>
          `<tr><th scope="row">${escapeHtml(property)}</th><td>${projected > 0 ? formatMoney(projected) : "—"}</td>
            <td>${formatMoney(gross)}</td><td>${projected > 0 ? signedDifference(gross, projected) : "—"}</td></tr>`).join("")}</tbody>
        <tfoot><tr><th scope="row">Total</th><td>${revenueTotal.projected > 0 ? formatMoney(revenueTotal.projected) : "—"}</td>
          <td>${formatMoney(revenueTotal.gross)}</td><td>${revenueTotal.comparable ? signedDifference(revenueTotal.gross, revenueTotal.projected) : "—"}</td>
        </tr></tfoot></table></div>`
      : annualPerformance(owner.projectedRevenue || 0, summary.combinedGrossPayout);
    const paymentReceipt = annualPaymentReceiptHtml(year, annualSummary,
      (entries || []).map((entry) => ({ ...entry, timestamp: dateValue(entry.date) })), recipient,
      owner.type === "payout" && !/^eran maron$/i.test(owner.name.trim()), false, owner.name);
    const receipt = body.replace("<!-- annual-ach-summary -->", paymentReceipt);
    const displayReceipt = /^eran maron$/i.test(owner.name.trim()) ? receipt : explainNetAccommodation(receipt);
    return {
      title: `${recipient} — Annual Owner Summary`,
      periodLabel: reportPeriod,
      summary: annualSummary,
      ...(request.annualRecipientCopy ? {} : { internalPaf }),
      html: reportShell(`${recipient} — Annual Owner Summary`, reportPeriod,
        `${annualProperties}${ledgers}
          ${owner.type === "payout" ? revenueProperties.map((property) => {
            const reservations = reportRows.filter((row) => !row.isOwnerStay && samePerformanceProperty(row.property, property));
            return reservations.length ? `<details class="property-section annual-reservations" open><summary>${escapeHtml(property)} Reservations</summary>
              ${statementReservationTable(reservations, owner, true)}</details>` : "";
          }).join("") : ""}
          <dl class="annual-booking-activity"><div><dt>Booked nights</dt><dd>${reportRows.reduce((sum, row) => sum + (row.isOwnerStay ? 0 : row.nights), 0)}</dd></div>
          <div><dt>Owner stays</dt><dd>${reportRows.filter((row) => row.isOwnerStay).length}</dd></div></dl>`, {}, headerDetails, "Annual Owner Summary", "", "",
        `<div class="annual-header-breakdown">
          <!-- annual-progress-start -->${projectedCards ? `<section class="property-performance annual-performance-summary"><h3>Property Performance</h3>${projectedCards}</section>` : ""}<!-- annual-progress-end -->
          <div class="annual-summary-frame"><h2>${year} Annual Summary</h2>
            ${request.annualRecipientCopy ? stripAnnualCreditDetails(displayReceipt) : displayReceipt}</div></div>`)
        + (entries || request.annualRecipientCopy ? annualAchHistoryHtml(entries, year, annualSummary, recipient) : "")
    };
  }

  if (request.reportKey === "1099" && Array.isArray(request.lockedMonths)) {
    const year = request.year || new Date().getUTCFullYear();
    const finalReport = final1099Body(request.lockedMonths, year, owner, normalizeBasis(request.tenNinetyNineBasis));
    const headline = {
      netAccommodation: finalReport.built.totals.netAccommodation,
      pmc: finalReport.built.totals.pmc,
      expenses: finalReport.built.totals.expenses,
      netToOwner: finalReport.built.totals.netToOwner
    };
    return {
      title: `${name} 1099 Report`,
      periodLabel: period.label,
      summary: {
        ...headline,
        missingMonths: finalReport.built.missingMonths.length
      },
      html: reportShell(`${name} 1099 Report`, period.label, finalReport.html, finalReport.includedCount === 12 ? headline : {})
    };
  }

  if (request.reportKey === "1099") {
    const netToOwner = total.netAccommodation - total.pmc - total.expenses;
    return {
      title: `${name} 1099 Report`,
      periodLabel: period.label,
      summary: {
        netAccommodation: total.netAccommodation,
        pmc: total.pmc,
        expenses: total.expenses,
        netToOwner
      },
      html: reportShell(`${name} 1099 Report`, period.label, monthly1099Table(reportRows, filteredExpenses, request.year || new Date().getUTCFullYear()), {
        netAccommodation: total.netAccommodation,
        pmc: total.pmc,
        expenses: total.expenses,
        netToOwner
      })
    };
  }

  const ownerLevelExpenses = filteredExpenses.filter((expense) => ["", "owner", "recurring"].includes(lower(expense.property).trim()));
  const statementProperties = request.property && request.property !== "all" ? ownerProperties
    : [...ownerPortalProperties(owner), ...ownerProperties];
  const statementMonth = request.month;
  const propertyNames = (statementMonth ? performanceListings(owner, statementProperties) : []).filter((property) =>
    !request.property || request.property === "all" || samePerformanceProperty(property, request.property));
  const lock = request.lockedMonths?.find((entry) => entry.year === Number(period.startDate.slice(0, 4)) && entry.month === statementMonth);
  const recorded = lock ? propertySplitsFromSnapshot(lock.htmlSnapshot || "") ?? [] : [];
  const recoveredReservations = Boolean(lock && reportRows.some((row) => !row.isOwnerStay) &&
    Math.round(total.netAccommodation * 100) === Math.round(lock.totals.netAccommodation * 100) &&
    Math.round(total.pmc * 100) === Math.round(lock.totals.pmc * 100));
  const gross = ownerReservationGrossVisible(owner);
  const rate = pmcRateLabel(owner, period.startDate, period.endDate);
  const categories = ["Net Acc.", `PMC (${rate})`, "Management Reimbursements", "Recurring Monthly Charges", "Owner Payout", "Expected By"];
  const expenseLines = lock ? lock.expenses : filteredExpenses;
  const recurringLines = lock ? lock.recurring : recurring;
  const dateList = (dates: string[]) => [...new Set(dates.filter(Boolean))].sort().join(", ") || null;
  const chargeTotal = (lines: readonly { property?: string; amount: number }[] | undefined, matches: (listing?: string) => boolean) =>
    (lines ?? []).reduce((sum, line) => matches(line.property) ? sum + Math.round(line.amount * 100) : sum, 0) / 100;
  const propertyRows = propertyNames.map((property) => {
    const matches = (listing?: string) => samePerformanceProperty(property, listing || "");
    const reservations = reportRows.filter((row) => !row.isOwnerStay && matches(row.property));
    const live = totals(reservations, []);
    const saved = recorded.filter((split) => matches(split.property));
    const historicalReservations = lock ? savedPropertyReservationTable(lock.htmlSnapshot || "", property) : undefined;
    const savedNet = historicalReservations ? sumSavedReservationColumn(historicalReservations, "Net Acc.") : null;
    const lockedNet = savedNet !== null ? Math.round(savedNet * 100) :
      lock ? lockedPropertyNetCents(lock, propertyNames, property, recorded) : null;
    const savedPmc = historicalReservations ? sumSavedReservationColumn(historicalReservations, "PMC") : null;
    const pmc = savedPmc ?? (saved.length ? saved.reduce((sum, line) => sum + line.pmc, 0) : null);
    const matchingLive = lock && lockedNet !== null && Math.round(live.netAccommodation * 100) === lockedNet &&
      (pmc === null ? lockedNet === 0 && reservations.length === 0 : Math.round(live.pmc * 100) === Math.round(pmc * 100));
    const payout = (historicalReservations ? sumSavedReservationColumn(historicalReservations, "Owner Payout") : null) ??
      (matchingLive ? live.ownerPayout : null);
    const dateColumn = historicalReservations?.headings.findIndex((label) => label === "expected payout" || label === "expected by") ?? -1;
    const reimbursements = chargeTotal(expenseLines, matches);
    const monthlyCharges = chargeTotal(recurringLines, matches);
    const propertyCharges = reimbursements + monthlyCharges;
    const stayCharges = lock ? 0 : reportRows.filter((row) => row.isOwnerStay && matches(row.property))
      .reduce((sum, row) => sum + ownerStayCharge(row), 0);
    const expectedBy = dateList(historicalReservations?.rows.map((row) => row[dateColumn])
      .filter((date) => /^\d{1,4}[-/]\d{1,2}[-/]\d{2,4}$/.test(date || "")) || []);
    const liveDates = dateList(reservations.map((row) => row.expectedPayoutDate).filter(Boolean).sort().map(formatShortDate));
    const commission = lock ? pmc ?? (matchingLive ? live.pmc : null) : live.pmc;
    return { property, values: [
      lock ? lockedNet === null ? null : Number(lockedNet) / 100 : live.netAccommodation,
      commission === null ? null : -commission,
      reimbursements ? -reimbursements : null, monthlyCharges ? -monthlyCharges : null,
      lock && payout === null ? null : (lock ? payout ?? 0 : live.ownerPayout) - propertyCharges - stayCharges,
      lock ? expectedBy ?? (matchingLive ? liveDates : null) : liveDates
    ] };
  });
  const unassigned = (listing?: string) => !propertyNames.some((property) => samePerformanceProperty(property, listing || ""));
  const ownerExpenses = chargeTotal(expenseLines, unassigned);
  const ownerRecurring = chargeTotal(recurringLines, unassigned);
  if (ownerExpenses || ownerRecurring) propertyRows.push({ property: "Owner Level Charges",
    values: [null, null, ownerExpenses ? -ownerExpenses : null, ownerRecurring ? -ownerRecurring : null,
      -(ownerExpenses + ownerRecurring), null] });
  const figures = lock?.totals ?? total;
  const statementYear = Number(period.startDate.slice(0, 4));
  const cleaningPayment = request.reportKey === "statement" ? confirmedCleaningPayment(owner, statementYear, request.month) : 0;
  const displayRows = request.reportKey === "statement" && statementMonth && !lock && usesPayoutNet(owner, period.startDate)
    ? monthlyCommissionRows(reportRows, total.pmc) : reportRows;
  const monthlyBreakdown = !statementMonth || propertyNames.length < 2 ? "" : gross
    ? eranPropertyBreakdown(statementYear, statementMonth, propertyNames, displayRows, expenseLines, lock ? lock.htmlSnapshot || "" : undefined, lock?.totals, lock ? undefined : total.draftDue - cleaningPayment, cleaningPayment, !lock && usesPayoutNet(owner, period.startDate) ? total.pmc : undefined)
    : owner.type === "payout" ? statementPropertyBreakdown(`${monthLabels[statementMonth - 1]} Property Breakdown`, categories, propertyRows,
      [figures.netAccommodation, -figures.pmc, -figures.expenses, -figures.recurringCharges, figures.ownerPayout,
        null]) : "";
  const body = `${recoveredReservations ? "<!-- reconciled-saved-reservations -->" : ""}${byProperty(displayRows, owner, filteredExpenses, properties, Boolean(request.readOnly), statementProperties, request.statementYearOverview === "admin" || request.ownerDetailedStatement)}${ownerLevelExpenses.length ? statementDetails("Owner Expenses", expensesTable(ownerLevelExpenses, "Owner Expenses", { readOnly: request.readOnly, hideHeading: true })) : ""}${recurring.length ? statementDetails("Recurring Charges", expensesTable(recurring, "Recurring Charges", { readOnly: request.readOnly, hideHeading: true, hideInvoice: true })) : ""}`;
  const baseSummary: Record<string, string | number> = owner.type === "draft"
    ? {
        grossPayout: total.grossPayout,
        netAccommodation: total.netAccommodation,
        cleaning: total.cleaning,
        pmc: total.pmc,
        websiteVrboFee: total.websiteVrboFee,
        expenses: total.expenses,
        recurringCharges: total.recurringCharges,
        draftDue: total.draftDue
      }
    : {
        netAccommodation: total.netAccommodation,
        pmc: total.pmc,
        expenses: total.expenses,
        recurringCharges: total.recurringCharges,
        ownerPayout: total.ownerPayout,
        bookedNights: total.bookedNights
      };
  if (owner.type === "draft" && cleaningPayment) baseSummary.draftDue = total.draftDue - cleaningPayment;
  const summary: Record<string, number | string> = wholeStatement ? rollup(statementMonths.map(monthlyResult))
    : { ...baseSummary, ownerStay: ownerStayTotal };
  if (request.reportKey === "statement" && request.month && locksByMonth.has(request.month)) {
    const approved: Record<string, number | string> = statementMonthTotals(owner, summary, locksByMonth.get(request.month));
    for (const key of Object.keys(summary)) summary[key] = approved[key];
  }
  function displaySummary(metrics: Record<string, string | number>) {
    if (owner.name.trim().toUpperCase() !== "ERAN MARON" || metrics.recurringCharges !== 0) return metrics;
    const { recurringCharges, ...visibleMetrics } = metrics;
    return visibleMetrics;
  }
  let cleaningSplit: CleaningPaymentSplit | undefined;
  if (request.reportKey === "statement" && request.month && usesEranCleaningSplit(owner, statementYear)) {
    const month = request.month;
    const key = cleaningPaymentKey(statementYear, month);
    const savedCleaning = owner.cleaningPaymentConfirmations?.[key];
    const cleaningRows = reportRows.filter((row) => !row.isOwnerStay);
    cleaningSplit = {
      year: statementYear,
      month,
      midMonthDueDate: `${key}-15`,
      finalDueDate: new Date(Date.UTC(statementYear, month, 5)).toISOString().slice(0, 10),
      monthTotalCents: Math.round(cleaningRows.reduce((sum, row) => sum + row.cleaning, 0) * 100),
      firstPaymentCents: Math.round(cleaningRows.reduce((sum, row) =>
        (parseDate(row.checkIn)?.getUTCDate() ?? 32) <= 15 ? sum + row.cleaning : sum, 0) * 100),
      confirmedCents: savedCleaning?.amountCents ?? null,
      ...(savedCleaning ? { processed: savedCleaning.processed, confirmedAt: savedCleaning.confirmedAt } : {})
    };
  }
  const cleaningSplitHtml = cleaningSplit ? eranCleaningSplitHtml(cleaningSplit) : "";
  let performance = "";
  let yearToDateHtml = "";
  let statementAdjustments = "";
  let netReviewHtml: string | undefined;
  if (request.reportKey === "statement" && request.lockedMonths) {
    const year = request.year ?? Number(period.startDate.slice(0, 4));
    const management = ownerManagementWindow(owner, year);
    const assigned = performanceListings(owner, [...rows.map((row) => row.property), ...rawExpenses.map((expense) => expense.property)]);
    const fullYearProgress = hasFullYearPropertyProgress(owner);
    const overviewCutoff = request.overviewThroughMonth ?? (year >= 2027 && request.statementYearOverview ? request.month : undefined);
    const performanceEndDate = overviewCutoff !== undefined
      ? overviewCutoff < management.firstMonth ? "" : periodFromRequest({
        reportKey: "statement", year, month: Math.min(overviewCutoff, management.lastMonth)
      }).endDate
      : fullYearProgress || request.statementYearOverview ? management.endDate : endDate;
    const guests = wholeStatement ? reportRows.filter(row => !row.isOwnerStay) : performanceEndDate
      ? cleanCanceledRows(calculateRows(filterRows(rows, request, management.startDate, performanceEndDate), owner, settings, request))
        .filter((row) => !row.isOwnerStay)
      : [];
    const gross = (property?: string) => guests.reduce((sum, row) =>
      !property || samePerformanceProperty(row.property, property) ? sum + row.grossPayout : sum, 0);
    const figures: PropertyPerformance[] = assigned.length > 1
      ? assigned.filter((property) => !request.property || request.property === "all" || samePerformanceProperty(property, request.property))
        .map((property) => ({ property, gross: gross(property), projected: propertyRevenueTarget(owner, property) }))
      : [];
    if (!figures.length) figures.push({ gross: gross(), projected: owner.projectedRevenue || 0 });
    if (year === 2026 && assigned.length <= 1 && (showsAnnualDirectVrbo(owner.name) || showsAnnualDirectVrbo(annualOwnerDisplayName(owner)))) {
      const throughMonth = request.statementYearOverview ? 12 : request.month ?? 12;
      const directVrbo = (wholeStatement ? filteredExpenses : rawExpenses).filter((expense) =>
        expense.year === year && expense.month <= throughMonth && Boolean(receiptExpenseCategory(expense)?.startsWith("Direct Vrbo ")));
      const deposit = recordedDirectVrboDeposit(directVrbo);
      if (deposit) {
        const depositCents = Math.round(deposit * 100);
        const cleaningCharges = directVrbo.filter((expense) => receiptExpenseCategory(expense) === "Direct Vrbo cleaning");
        figures[0].gross = (Math.round(figures[0].gross * 100) + depositCents) / 100;
        figures[0].directVrboDeposit = deposit;
        if (cleaningCharges.length) {
          const cleaningCents = cleaningCharges.reduce((sum, expense) => sum + Math.round(expense.amount * 100), 0);
          figures[0].directVrboNetAfterCleaning = (depositCents - cleaningCents) / 100;
        }
      }
    }
    const eranGrossOverview = request.statementYearOverview && /^eran maron$/i.test(owner.name.trim()) &&
      (request.statementYearOverview === "admin" || request.ownerDetailedStatement);
    const selectedMonth = request.month;
    const throughMonth = Math.min(overviewCutoff ?? (request.statementYearOverview ? 12 : selectedMonth ?? 12), management.lastMonth);
    const months = Array.from({ length: Math.max(0, throughMonth - firstStatementMonth + 1) }, (_, index) => firstStatementMonth + index);
    const locks = locksByMonth;
    if (request.statementYearOverview === "owner") {
      const expenses: ExpenseLike[] = [];
      const charges: ExpenseLike[] = [];
      for (const month of months) {
        const locked = locks.get(month);
        const monthPeriod = periodFromRequest({ reportKey: "statement", year, month });
        const monthStart = !includeSetup && monthPeriod.startDate < management.startDate ? management.startDate : monthPeriod.startDate;
        const monthEnd = monthPeriod.endDate > management.endDate ? management.endDate : monthPeriod.endDate;
        const currentExpenses = filterExpenses(rawExpenses, request, monthStart, monthEnd);
        expenses.push(...statementExpenseLedger(year, month, currentExpenses, locked));
        charges.push(...recurringForStatementMonth(owner, year, month, locked));
      }
      netReviewHtml = annualExpenseLedger("Property Expenses", expenses.filter((line) => line.amount !== 0 || safeHttpUrl(line.invoiceUrl)), true) +
        annualExpenseLedger("Recurring Charges", charges.filter((line) => line.amount !== 0), true);
    }
    if (request.showAccommodationProgress && !eranGrossOverview) {
      if (selectedMonth || request.statementYearOverview) {
        const yearToDate = rollup(months.map(month => month === selectedMonth
          ? statementMonthTotals(owner, summary, locks.get(month)) : monthlyResult(month)));
        const directVrboOwnerNet = figures[0].directVrboNetAfterCleaning ?? figures[0].directVrboDeposit;
        const vrboPmc = directVrboOwnerNet === undefined ? undefined : Math.round(directVrboOwnerNet * pmcPercent(owner) * 100) / 100;
        const ledgerReimbursements = typeof directVrboOwnerNet === "number"
          ? filterExpenses(wholeStatement ? filteredExpenses : rawExpenses, request, management.startDate, management.endDate)
            .filter((expense) => !receiptExpenseCategory(expense)?.startsWith("Direct Vrbo "))
            .reduce((sum, expense) => sum + Math.round(expense.amount * 100), 0) / 100
          : yearToDate.expenses;
        yearToDateHtml = `<div class="statement-year-to-date"><h2>${request.statementYearOverview && owner.type === "payout" ? `${year} Annual Summary` : request.statementYearOverview ? `${year} Full-Year Summary` : "Year-to-Date Summary"}</h2>
          ${request.statementYearOverview && owner.type === "payout"
            ? payoutStatementLines({
              ...yearToDate,
              expenses: ledgerReimbursements,
              ...(typeof figures[0].directVrboDeposit === "number" ? {
                directVrboDeposit: figures[0].directVrboDeposit,
                directVrboPmc: vrboPmc ?? 0,
                ...(typeof directVrboOwnerNet === "number" ? {
                  directVrboCleaning: (Math.round(figures[0].directVrboDeposit * 100) - Math.round(directVrboOwnerNet * 100)) / 100,
                  directVrboAccommodation: directVrboOwnerNet,
                  combinedNetAccommodation: (Math.round(yearToDate.netAccommodation * 100) + Math.round(directVrboOwnerNet * 100)) / 100,
                  directVrboPayment: figures[0].directVrboDeposit,
                  combinedOwnerNet: totalWithDirectVrbo(yearToDate.ownerPayout, figures[0].directVrboDeposit)
                } : {})
              } : {})
            }, pmcPercent(owner), rate)
            : `<section class="metric-grid">${reportSummaryMetrics(displaySummary(yearToDate))}</section>`}
          ${typeof directVrboOwnerNet === "number" ? vrboCleaningPaymentNote : ""}
          ${request.statementYearOverview && ((!fullYearProgress && request.statementYearOverview === "admin") || ownerGrossSummaryVisible(owner))
            ? statementGrossSummaryHtml(year, figures, guests, yearToDate.netAccommodation) : ""}</div>`;
      }
      if (request.statementYearOverview && owner.type === "payout" && !/^eran maron$/i.test(owner.name.trim())) {
        yearToDateHtml = explainNetAccommodation(yearToDateHtml);
      }
      const splits = new Map([...locks].map(([month, lock]) => [month, propertySplitsFromSnapshot(lock.htmlSnapshot || "")]));
      const forMonth = (month: number, property?: string) => {
        const lock = locks.get(month);
        if (!lock) {
          const matching = (selectedMonth === month ? reportRows : guests.filter((row) => Number(row.checkIn.slice(5, 7)) === month))
            .filter((row) => !property || samePerformanceProperty(row.property, property));
          return Math.round(matching.reduce((sum, row) => sum + row.netAccommodation, 0) * 100);
        }
        if (!property) return Math.round(lock.totals.netAccommodation * 100);
        return lockedPropertyNetCents(lock, assigned, property, splits.get(month) ?? []);
      };
      for (const figuresForProperty of figures) {
        const monthly = months.map((month) => forMonth(month, figuresForProperty.property));
        const yearToDate = monthly.some((amount) => amount === null) ? null
          : monthly.reduce<number>((sum, amount) => sum + (amount ?? 0), 0) / 100;
        const current = selectedMonth ? forMonth(selectedMonth, figuresForProperty.property) : null;
        figuresForProperty.accommodation = { current: selectedMonth ? (current === null ? null : current / 100) : yearToDate, yearToDate };
      }
    }
    const listing = assigned.length === 1 ? assigned[0] : undefined;
    const address = listing ? statementPropertyAddress(listing, properties, reportRows) : "";
    if (eranGrossOverview) {
      const properties = figures.filter((figure) => figure.property);
      const propertyFigures = properties.map((figure) => {
        const property = figure.property!;
        const frozen = months.flatMap(month => locks.get(month)?.propertyFigures ?? [])
          .filter(item => samePerformanceProperty(item.property, property));
        const live = (month: number) => !locks.get(month)?.propertyFigures;
        const reservations = guests.filter(row => live(Number(row.checkIn.slice(5, 7))) && samePerformanceProperty(row.property, property));
        const charges = months.filter(live).flatMap(month => statementExpenseLedger(year, month,
          rawExpenses.filter(item => item.year === year && item.month === month), locks.get(month)))
          .filter(item => samePerformanceProperty(item.property, property));
        const ownerStays = rows.filter((row) => live(Number(row.checkIn.slice(5, 7))) && samePerformanceProperty(row.property, property) &&
          Boolean(performanceEndDate && inPeriod(row, management.startDate, performanceEndDate)));
        const stayCleaning = calculateRows(ownerStays, owner, settings, request)
          .reduce((sum, row) => row.isOwnerStay ? sum + ownerStayCharge(row) : sum, 0);
        const propertyTotal = totals(reservations, charges, [], stayCleaning);
        const columns = ["grossPayout", "cleaning", "websiteVrboFee", "netAccommodation", "pmc", "expenses", "draftDue"] as const;
        return { property, amounts: columns.map(key =>
          frozen.reduce((sum, row) => sum + Math.round(row[key] * 100), Math.round(propertyTotal[key] * 100)) / 100) };
      });
      const moneyCells = (amounts: number[]) => amounts.map((amount) => `<td>${formatMoney(amount)}</td>`).join("");
      const grossTable = propertyFigures.length ? `<div class="table-wrap"><table>
        <thead><tr><th>Property</th><th>Gross Payout</th><th>Cleaning Fee</th><th>Vrbo/Website Fee</th>
          <th>Net Accommodation</th><th>PMC</th><th>Management Reimbursements</th><th>Draft Due</th></tr></thead>
        <tbody>${propertyFigures.map(({ property, amounts }) =>
          `<tr><th scope="row">${escapeHtml(property)}</th>${moneyCells(amounts)}</tr>`).join("")}</tbody>
        <tfoot><tr><th scope="row">Totals</th>${moneyCells(propertyFigures[0].amounts.map((_, column) =>
          propertyFigures.reduce((sum, { amounts }) => sum + Math.round(amounts[column] * 100), 0) / 100))}</tr></tfoot>
        </table></div>` : "";
      // Keep the six-property subtotal separate from owner-level and historical adjustments.
      const account = rollup(months.map(monthlyResult));
      const propertyDue = propertyFigures.reduce((sum, row) => sum + Math.round(row.amounts[6] * 100), 0);
      const cleaningPaid = months.reduce((sum, month) => sum + Math.round(confirmedCleaningPayment(owner, year, month) * 100), 0);
      const difference = Math.round(account.draftDue * 100) + cleaningPaid - propertyDue;
      const accountSummary = difference || cleaningPaid ? `<dl class="payout-statement-lines">
        ${difference ? `<div><dt>Statement adjustments outside property totals</dt><dd>${formatMoney(difference / 100)}</dd></div>` : ""}
        ${cleaningPaid ? `<div><dt>Mid-month cleaning already collected</dt><dd>${formatMoney(-cleaningPaid / 100)}</dd></div>` : ""}
        <div><dt>Draft due across statements</dt><dd>${formatMoney(account.draftDue)}</dd></div></dl>` : "";
      yearToDateHtml = `<div class="statement-year-to-date"><!-- eran-year-gross-start --><h2>${year} Annual Summary</h2>
        ${grossTable}${accountSummary}<!-- eran-year-gross-end --></div><!-- statement-year-overview-end -->`;
    } else if (request.statementYearOverview) {
      const showPropertyGross = request.statementYearOverview === "admin";
      const grossAttribute = "data-admin-year-gross";
      const table = figures.some((figure) => figure.property) ? `<div class="table-wrap"><table>
        <thead><tr><th>Property</th><th>Net Accommodation</th>${showPropertyGross ? `<th ${grossAttribute}>Gross Payout</th>` : ""}</tr></thead>
        <tbody>${figures.map((figure) => `<tr><th scope="row">${escapeHtml(figure.property)}</th>
          <td>${figure.accommodation?.yearToDate == null ? "—" : formatMoney(figure.accommodation.yearToDate)}</td>
          ${showPropertyGross ? `<td ${grossAttribute}>${formatMoney(figure.gross)}</td>` : ""}</tr>`).join("")}</tbody>
        </table></div>` : "";
      yearToDateHtml = yearToDateHtml.replace(/<\/div>$/, () => `${table}</div><!-- statement-year-overview-end -->`);
    } else performance = propertyPerformanceHtml(figures, request.month ? monthLabels[request.month - 1] : undefined,
      address === listing ? undefined : address, fullYearProgress);
    if (request.statementYearOverview === "owner" && request.annualAchEntries && months.length) {
      // Match the annual report's management window and December closeout. Direct Vrbo is outside ACH.
      const totals = rollup(months.map(monthlyResult));
      const draft = owner.type === "draft";
      const achSummary = {
        firstStatementMonth, lastStatementMonth: throughMonth,
        ownerPayout: draft ? -totals.draftDue : totals.ownerPayout,
        ...(totals.annualAdjustment ? { agreedAnnualPayout: 1 } : {}),
        ...(throughMonth === 12 ? { statementMonth12: (draft ? -1 : 1) *
          Number(monthlyResult(12)[draft ? "draftDue" : "ownerPayout"] || 0) } : {})
      };
      const recipient = annualOwnerDisplayName(owner);
      const entries = request.annualAchEntries;
      const receipt = annualPaymentReceiptHtml(year, achSummary,
        entries.map(entry => ({ ...entry, timestamp: dateValue(entry.date) })), recipient, !draft && entries.length > 0, true, owner.name);
      if (!request.month && !draft && year === 2026 && typeof summary.ownerPayout === "number" &&
          Math.round(summary.ownerPayout * 100) === Math.round(achSummary.ownerPayout * 100)) {
        statementAdjustments = annualPaymentReceiptHtml(year, achSummary,
          entries.map(entry => ({ ...entry, timestamp: dateValue(entry.date) })), recipient, true, true, owner.name, true);
      }
      const history = annualAchHistoryHtml(entries, year, achSummary, recipient);
      yearToDateHtml = yearToDateHtml.replace(/<\/div><!-- statement-year-overview-end -->$/, () =>
        `<dl class="payout-statement-lines">${receipt}</dl>${history}</div><!-- statement-year-overview-end -->`);
    }
  }
  const dba = owner.w9BusinessName?.trim();
  const statementHeader = `<address class="annual-company-details">
    3721 Annandale Dr., Myrtle Beach, SC 29577<br>
    843-222-6516 · oceanvacationsmb@gmail.com
  </address>
  <div class="annual-owner-details">
    <strong>${escapeHtml(legalName)}</strong>
    ${dba && dba !== legalName ? `<div>DBA ${escapeHtml(dba)}</div>` : ""}
    ${ownerMailingAddressHtml(owner)}
  </div>`;

  const monthlyLines = request.reportKey === "statement" && statementMonth && !lock && usesPayoutNet(owner, period.startDate)
    ? eranMonthlyLines(reportRows, summary, rate, cleaningPayment)
    : owner.type === "payout" || gross
      ? payoutStatementLines(gross ? { ...summary, recurringCharges: "" } : summary, pmcPercent(owner), rate)
      : undefined;

  return {
    title: `${legalName} Statement`,
    periodLabel: period.label,
    summary,
    performanceHtml: performance,
    yearToDateHtml,
    netReviewHtml,
    cleaningSplit,
    html: reportShell(`${legalName} Statement`, period.label, monthlyBreakdown + cleaningSplitHtml + body, displaySummary(summary), statementHeader, "Statement",
      performance + statementSummaryHeading(request.month),
      monthlyLines?.replace('class="payout-statement-lines"', 'class="payout-statement-lines payout-monthly-lines"')
        .replace(/<\/dl>$/, () => statementAdjustments + "</dl>"),
      "", owner.type === "payout" && !/^eran maron$/i.test(owner.name.trim()))
  };
}

function emptyAdminIncomeTotals(): AdminIncomeTotals {
  return {
    companyIncome: 0,
    cleaningGain: 0,
    cleaningCostMissing: 0,
    grossPayout: 0,
    cleaning: 0,
    netAccommodation: 0,
    pmc: 0,
    websiteVrboFee: 0,
    taxes: 0,
    cardFees: 0,
    expenses: 0,
    recurringCharges: 0,
    ownerPayout: 0,
    bookedNights: 0,
    stays: 0
  };
}

function propertyCleaningCost(owner: OwnerLike, property: string, properties: PropertyLike[], date: string) {
  return datedCleaningCost(owner, properties.find((entry) => samePerformanceProperty(entry.name, property)), date);
}

function adminIncomeTotals(owner: OwnerLike, rows: CalculatedReservation[], expenses: ExpenseLike[], recurring: ExpenseLike[] = [], properties: PropertyLike[] = []): AdminIncomeTotals {
  const guestRows = rows.filter((row) => !row.isOwnerStay);
  const total = totals(guestRows, expenses, recurring);
  const paidStays = guestRows.filter(
    (row) => [row.grossPayout, row.netAccommodation, row.ownerPayoutBeforeExpenses].some((value) => Math.abs(value) >= 0.005)
  );
  const cleaning = guestRows.reduce((result, row) => {
    const charge = /^eran maron$/i.test(owner.name.trim()) && row.checkIn >= "2027-01-01" ? row.cleaning : row.cleaningFare;
    if (charge <= 0) return result;
    const cost = propertyCleaningCost(owner, row.property, properties, row.checkIn);
    if (cost === undefined) result.missing++;
    else result.gain += Math.round(charge * 100) - Math.round(cost * 100);
    return result;
  }, { gain: 0, missing: 0 });
  return {
    cleaningGain: cleaning.gain / 100,
    cleaningCostMissing: cleaning.missing,
    companyIncome: total.pmc + total.cleaning + total.websiteVrboFee,
    grossPayout: total.grossPayout,
    cleaning: total.cleaning,
    netAccommodation: total.netAccommodation,
    pmc: total.pmc,
    websiteVrboFee: total.websiteVrboFee,
    taxes: owner.type === "draft" ? 0 : total.taxes,
    cardFees: guestRows.reduce((sum, row) => sum + Number(row.feeCreditCard || 0), 0),
    expenses: total.expenses,
    recurringCharges: total.recurringCharges,
    ownerPayout: total.ownerPayout,
    bookedNights: paidStays.reduce((sum, row) => sum + row.nights, 0),
    stays: paidStays.length
  };
}

function addAdminIncomeTotals(target: AdminIncomeTotals, source: AdminIncomeTotals) {
  for (const key of Object.keys(target) as Array<keyof AdminIncomeTotals>) {
    target[key] += source[key];
  }
  return target;
}

function subtractAdminIncomeTotals(target: AdminIncomeTotals, source: AdminIncomeTotals) {
  for (const key of Object.keys(emptyAdminIncomeTotals()) as Array<keyof AdminIncomeTotals>) {
    target[key] -= source[key];
  }
  return target;
}

function listingKey(name: string) {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function listingHasActivity(row: AdminIncomePropertyRow) {
  return row.stays > 0 || [row.grossPayout, row.cleaning, row.netAccommodation, row.pmc, row.expenses].some((value) => Math.abs(value) >= 0.005);
}

function ownerRowOrder(a: AdminIncomePropertyRow, b: AdminIncomePropertyRow) {
  return a.owner.localeCompare(b.owner) || a.ownerId.localeCompare(b.ownerId) || a.property.localeCompare(b.property);
}

function collapseSharedListings(rows: AdminIncomePropertyRow[], ownershipPeriods: Map<string, { firstMonth: number; lastMonth: number }>) {
  const groups = new Map<string, AdminIncomePropertyRow[]>();
  const order: string[] = [];
  for (const row of rows) {
    const key = listingKey(row.property) || row.property;
    if (!groups.has(key)) order.push(key);
    groups.set(key, [...(groups.get(key) || []), row]);
  }

  const collapsed: AdminIncomePropertyRow[] = [];
  const removed: AdminIncomePropertyRow[] = [];

  for (const key of order) {
    const group = groups.get(key) || [];
    const windows = group.map((row) => ownershipPeriods.get(row.ownerId));
    if (group.length > 1 && windows.every((window, index) => window && windows.every((other, otherIndex) =>
      index === otherIndex || (other && (window.lastMonth < other.firstMonth || other.lastMonth < window.firstMonth))))) {
      collapsed.push(...group.slice().sort((a, b) =>
        (ownershipPeriods.get(a.ownerId)?.firstMonth ?? 0) - (ownershipPeriods.get(b.ownerId)?.firstMonth ?? 0)));
      continue;
    }
    const active = group.filter(listingHasActivity).sort(ownerRowOrder);
    const activeOwners = new Set(active.map((row) => row.ownerId).filter(Boolean));
    if (activeOwners.size <= 1) {
      const keeper = active[0] || group.slice().sort(ownerRowOrder)[0];
      if (keeper) collapsed.push(keeper);
      continue;
    }

    const [keeper, ...duplicates] = active;
    collapsed.push(keeper);
    removed.push(...duplicates);
  }

  return { rows: collapsed, removed };
}

function propertyArea(property: string) {
  const normalized = property.trim().toUpperCase();
  if (normalized.startsWith("NMB")) return "North Myrtle Beach";
  if (normalized.startsWith("MB")) return "Myrtle Beach";
  if (normalized.startsWith("GC") || normalized.startsWith("GCSSB")) return "South Strand";
  return "Other";
}

function adminRecurringForPeriod(owner: OwnerLike, request: Pick<ReportRequest, "month" | "year">) {
  if (request.month) {
    const period = periodFromRequest({ reportKey: "income", ...request });
    return recurringExpenses(owner, period.startDate, period.endDate);
  }

  return monthLabels.flatMap((_, index) => {
    const period = periodFromRequest({ reportKey: "income", month: index + 1, year: request.year });
    return recurringExpenses(owner, period.startDate, period.endDate);
  });
}

function incomeRowsForPeriod(
  owners: OwnerLike[],
  reservationsByOwner: Map<string, NormalizedReservation[]>,
  expensesByOwner: Map<string, ExpenseLike[]>,
  settings: AppSettings,
  request: Pick<ReportRequest, "month" | "year">,
  properties: PropertyLike[] = []
) {
  const reportRequest: ReportRequest = { reportKey: "income", month: request.month, year: request.year };
  const period = periodFromRequest(reportRequest);
  const ownerRows: AdminIncomeOwnerRow[] = [];
  const propertyRows: AdminIncomePropertyRow[] = [];
  const ownershipPeriods = new Map<string, { firstMonth: number; lastMonth: number }>();

  for (const owner of owners) {
    const ownerId = String(owner._id || owner.id || "");
    const year = Number(period.startDate.slice(0, 4));
    if (isFormer11315Owner(owner.name) && year !== 2026) continue;
    const managed = ownerSchedule(owner).startMonth
      ? ownerManagementWindow(owner, year)
      : archivedManagementMonths(owner.name, year);
    if (managed) ownershipPeriods.set(ownerId, managed);
    if (managed && request.month && (request.month < managed.firstMonth || request.month > managed.lastMonth)) continue;
    const management = managed ? ownerManagementWindow(owner, year) : undefined;
    const startDate = management && management.startDate > period.startDate ? management.startDate : period.startDate;
    const endDate = management && management.endDate < period.endDate ? management.endDate : period.endDate;
    const calculatedRows = cleanCanceledRows(
      calculateRows(
        filterRows(reservationsByOwner.get(ownerId) || [], reportRequest, startDate, endDate),
        owner,
        settings,
        reportRequest
      )
    );
    const ownerExpenses = filterExpenses(reconcilePestCredits(owner, expensesByOwner.get(ownerId) || [], false), reportRequest, startDate, endDate);
    const recurring = adminRecurringForPeriod(owner, request).filter((charge) =>
      !managed || (charge.month >= managed.firstMonth && charge.month <= managed.lastMonth));
    const ownerTotals = adminIncomeTotals(owner, calculatedRows, ownerExpenses, recurring, properties);
    const isOwnerLevel = (expense: ExpenseLike) => ["", "owner", "recurring"].includes(lower(expense.property).trim());
    const propertyNames = [
      ...new Set([
        ...(owner.properties || []).filter(Boolean),
        ...calculatedRows.map((row) => row.property).filter(Boolean),
        ...ownerExpenses.filter((expense) => !isOwnerLevel(expense)).map((expense) => expense.property)
      ])
    ].sort((a, b) => a.localeCompare(b));

    ownerRows.push({
      ownerId,
      owner: owner.name,
      ownerType: owner.type,
      properties: propertyNames.length,
      ...ownerTotals
    });

    for (const property of propertyNames) {
      const propertyCalculatedRows = calculatedRows.filter((row) => row.property === property);
      const propertyExpenses = ownerExpenses.filter((expense) => expense.property === property);
      propertyRows.push({
        ownerId,
        owner: owner.name,
        ownerLabel: `${annualOwnerPickerLabel(owner)}${isFormer11315Owner(owner.name) ? " · Former owner" : ""}${managed
          ? ` · ${monthLabels[managed.firstMonth - 1]}–${monthLabels[managed.lastMonth - 1]}` : ""}`,
        property,
        address: propertyOfficialAddress(property, properties),
        area: propertyArea(property),
        cleaningCost: propertyCleaningCost(owner, property, properties, period.endDate),
        previousCleaningCost: propertyCleaningCost(owner, property, properties, `${year - 1}-12-31`),
        ...adminIncomeTotals(owner, propertyCalculatedRows, propertyExpenses, [], properties)
      });
    }
  }

  const representedProperties = new Set(propertyRows.map((row) => listingKey(row.property)));
  for (const property of properties) {
    const name = property.name?.trim();
    if (!name || representedProperties.has(listingKey(name))) continue;
    const owner = owners.find((item) =>
      (item.properties || []).some((candidate) => listingKey(candidate) === listingKey(name))
    );
    if (owner && !ownerRows.some((row) => row.ownerId === String(owner._id || owner.id))) continue;
    representedProperties.add(listingKey(name));
    propertyRows.push({
      ownerId: owner ? String(owner._id || owner.id || "") : "",
      owner: owner?.name || "Unassigned",
      property: name,
      address: property.reportAddress?.trim() || "",
      area: propertyArea(name),
      ...emptyAdminIncomeTotals()
    });
  }

  const collapsed = collapseSharedListings(propertyRows, ownershipPeriods);
  for (const row of collapsed.removed) {
    const ownerRow = ownerRows.find((item) => item.ownerId === row.ownerId);
    if (!ownerRow) continue;
    subtractAdminIncomeTotals(ownerRow, row);
    ownerRow.properties = Math.max(0, ownerRow.properties - 1);
  }
  const summary = ownerRows.reduce((sum, row) => addAdminIncomeTotals(sum, row), emptyAdminIncomeTotals());

  return {
    periodLabel: period.label,
    summary,
    owners: ownerRows.sort((a, b) => a.owner.localeCompare(b.owner)),
    properties: collapsed.rows.sort((a, b) => a.area.localeCompare(b.area) || a.property.localeCompare(b.property))
  };
}

export function buildAdminIncomeData(
  owners: OwnerLike[],
  reservationsByOwner: Map<string, NormalizedReservation[]>,
  expensesByOwner: Map<string, ExpenseLike[]>,
  settings: AppSettings,
  request: Pick<ReportRequest, "month" | "year">,
  properties: PropertyLike[] = []
): AdminIncomeData {
  const main = incomeRowsForPeriod(owners, reservationsByOwner, expensesByOwner, settings, request, properties);
  const monthsToBuild = request.month ? [request.month] : monthLabels.map((_, index) => index + 1);
  const monthly = monthsToBuild.map((month) => {
    const monthSlice = incomeRowsForPeriod(owners, reservationsByOwner, expensesByOwner, settings, { month, year: request.year }, properties);
    return { month, label: monthLabels[month - 1], ...monthSlice.summary };
  });

  return { ...main, monthly };
}

export function buildSummaryReport(
  owners: OwnerLike[],
  reservationsByOwner: Map<string, NormalizedReservation[]>,
  expensesByOwner: Map<string, ExpenseLike[]>,
  settings: AppSettings,
  request: ReportRequest,
  properties: PropertyLike[] = []
): ReportResult {
  const period = periodFromRequest(request);
  const rows = owners.map((owner) => {
    const ownerId = String(owner._id || owner.id || "");
    const managed = ownerSchedule(owner).startMonth || request.summaryView === "ach" ? ownerManagementWindow(owner, Number(period.startDate.slice(0, 4))) : undefined;
    const start = managed && managed.startDate > period.startDate ? managed.startDate : period.startDate;
    const end = managed && managed.endDate < period.endDate ? managed.endDate : period.endDate;
    const calculated = calculateRows(filterRows(reservationsByOwner.get(ownerId) || [], request, start, end), owner, settings, request);
    const reportRows = request.summaryView === "ach" ? cleanCanceledRows(calculated) : calculated;
    const expenses = filterExpenses(reconcilePestCredits(owner, expensesByOwner.get(ownerId) || [], request.summaryView === "ach"), request, start, end);
    const recurring = start > end ? [] : recurringExpenses(owner, start, end, request.summaryView === "ach");
    const ownerStayRows = reportRows.filter((row) => row.isOwnerStay);
    const ownerStayTotal = ownerStayRows.reduce((sum, row) => sum + ownerStayCharge(row), 0);
    const total = totals(reportRows, expenses, recurring, ownerStayTotal);
    const salesCommission = total.pmc * (Number(owner.salesFeePercent || 0) / 100);
    return {
      owner,
      reportRows,
      expenses,
      recurring,
      total,
      salesCommission,
      amountToReport: amountToReportTotal(owner, reportRows),
      taxCollected: taxReportingTotal(owner, reportRows)
    };
  });
  if (request.summaryView === "ach") {
    const sskReview: string[] = [];
    const masterAmount = (owner: OwnerLike, id: string) => {
      const master = buildOwnerReport(owner, reservationsByOwner.get(id) || [], expensesByOwner.get(id) || [], settings, {
        reportKey: "statement", year: Number(period.startDate.slice(0, 4)), month: request.month,
        calculationSource: "reports", readOnly: true, hideZeroReservations: true
      }, properties).summary;
      return Number(master[owner.type === "draft" ? "draftDue" : "ownerPayout"]);
    };
    const ownerAccounts = rows.flatMap(({ owner, reportRows, expenses, recurring }) => {
      if (owner.name.trim().toUpperCase() !== "SSK G REALTY LLC") return [];
      const id = String(owner._id || owner.id || "");
      const propertyCode = (value: string) => value.match(/\b(?:1501|1704|1705)\b/)?.[0];
      const accounts = [
        { name: "1501 account", codes: ["1501"] },
        { name: "1704 + 1705 account", codes: ["1704", "1705"] }
      ];
      const belongs = (codes: string[], property: string) => codes.includes(propertyCode(property) || "");
      const locked = request.statementAmounts?.get(id);
      const splits = locked === undefined ? null : propertySplitsFromSnapshot(request.statementSnapshots?.get(id) || "");
      const amounts = accounts.map(({ name, codes }) => {
        if (splits) {
          return { name, amount: Math.round(splits.filter((split) => belongs(codes, split.property))
            .reduce((sum, split) => sum + split.ownerPayout, 0) * 100) };
        }
        const groupRows = reportRows.filter((row) => belongs(codes, row.property));
        const groupExpenses = expenses.filter((expense) => belongs(codes, expense.property || ""));
        const groupRecurring = recurring.filter((expense) => belongs(codes, expense.property || "") || belongs(codes, expense.type));
        const stays = groupRows.filter((row) => row.isOwnerStay).reduce((sum, row) => sum + ownerStayCharge(row), 0);
        return { name, amount: Math.round(totals(groupRows, groupExpenses, groupRecurring, stays).ownerPayout * 100) };
      });
      const hasUnassigned = locked === undefined && (
        expenses.some((expense) => expense.amount && !propertyCode(expense.property || "")) ||
        recurring.some((expense) => expense.amount && !propertyCode(expense.property || "") && !propertyCode(expense.type)) ||
        reportRows.some((row) => !propertyCode(row.property))
      );
      const splitMismatch = amounts.reduce((sum, item) => sum + item.amount, 0) !== Math.round((locked ?? masterAmount(owner, id)) * 100);
      if ((locked !== undefined && !splits) || splitMismatch || hasUnassigned) {
        sskReview.push(locked === undefined
          ? "SSK G REALTY LLC: Assign the remaining charges or activity to 1501, 1704, or 1705 before transferring."
          : `SSK G REALTY LLC: Verify the bank-account split for the locked ${formatMoney(Math.abs(locked))} ${locked < 0 ? "draft" : "payout"} before transferring.`);
        if (locked !== undefined) return [];
      }
      return amounts.map(({ name, amount }) => ({
        ownerId: id, name: owner.name, account: name, review: false,
        ownerAch: Math.max(0, amount) / 100, ownerDraft: Math.max(0, -amount) / 100
      }));
    });
    const transfers = rows.map(({ owner, reportRows, total }) => {
      const id = String(owner._id || owner.id || "");
      const eran = owner.name.trim().toUpperCase() === "ERAN MARON";
      const payoutOwner = owner.type === "payout";
      const lockedAmount = request.statementAmounts?.get(id);
      const currentAmount = masterAmount(owner, id);
      const ach = lockedAmount ?? currentAmount;
      const transfer = payoutTransfers(total, reportRows, ach);
      return {
        ownerId: id, name: owner.name,
        account: "",
        review: lockedAmount !== undefined && Math.round(lockedAmount * 100) !== Math.round(currentAmount * 100),
        ownerAch: owner.type === "draft" ? 0 : transfer.ownerAch,
        ownerDraft: owner.type === "draft" ? ach : transfer.ownerDraft,
        trustToPmc: payoutOwner ? transfer.trustToPmc : 0,
        dailyToPmc: eran ? total.pmc : 0,
        trustToDaily: payoutOwner ? transfer.trustToDaily : 0,
        dailyToTrust: eran ? reportRows.filter((row) => !row.isOwnerStay && !/airbnb/i.test(`${row.platform} ${row.source}`))
          .reduce((sum, row) => sum + Math.abs(row.websiteVrboFee || row.channelCommission || 0), 0) : 0
      };
    });
    const summary = {
      trustToPmc: transfers.reduce((sum, row) => sum + row.trustToPmc, 0),
      dailyToPmc: transfers.reduce((sum, row) => sum + row.dailyToPmc, 0),
      trustToDaily: transfers.reduce((sum, row) => sum + row.trustToDaily, 0),
      dailyToTrust: transfers.reduce((sum, row) => sum + row.dailyToTrust, 0)
    };
    const transferCards: [string, number][] = [
      ["Trust → PMC", summary.trustToPmc], ["Trust → Daily", summary.trustToDaily],
      ["Daily → PMC", summary.dailyToPmc], ["Daily → Trust", summary.dailyToTrust]
    ];
    const instructions: import("./ach-records").Instruction[] = [];
    const accountTable = (heading: string, key: "ownerDraft" | "ownerAch") => {
      const entries = [...transfers.filter((row) => row.name.trim().toUpperCase() !== "SSK G REALTY LLC"), ...ownerAccounts]
        .filter((row) => Math.round(row[key] * 100) > 0);
      for (const row of entries) {
        if (sskReview.length && row.account) continue;
        instructions.push({ ownerId: row.ownerId, name: row.name, account: row.account,
          ...(row.review ? { exportHold: "Locked and current totals differ" } : {}),
          kind: key === "ownerDraft" ? "draft" : "payout", amount: Math.round(row[key] * 100) });
      }
      const total = entries.reduce((sum, row) => sum + Math.round(row[key] * 100), 0) / 100;
      return `<section class="ach-owner-table" aria-label="${heading}"><h2>${heading}</h2>
        <div class="ach-table-frame"><table><thead><tr><th>Owner name</th><th>Amount</th></tr></thead>
          <tbody>${entries.length ? entries.map((row) => `
            <tr><td>${escapeHtml(row.name)}${row.account ? `<br><small>${key === "ownerAch" ? "To" : "From"} ${escapeHtml(row.account)}</small>` : ""}${row.review ? '<span class="ach-review" title="Current totals differ from the locked statement" aria-label="Review locked amount"> *</span>' : ''}</td>
              <td>${formatMoney(row[key])}</td></tr>`).join("") : '<tr><td colspan="2">None</td></tr>'}</tbody>
          <tfoot><tr><th scope="row">Total ${heading}</th><td>${formatMoney(total)}</td></tr></tfoot>
        </table></div></section>`;
    };
    const body = `
      <section class="metric-grid ach-transfer-cards" aria-label="Account transfers">
        ${transferCards.map(([label, value]) => `<div class="metric"><span>${label}</span><strong>${formatMoney(value)}</strong></div>`).join("")}
      </section>
      <div class="ach-owner-tables">${accountTable("Draft", "ownerDraft")}${accountTable("Payout", "ownerAch")}</div>
      ${sskReview.map((message) => `<p class="ach-review-note">${escapeHtml(message)}</p>`).join("")}
      ${transfers.some((row) => row.review) ? '<p class="ach-review-note">* Current totals differ from the locked statement. The listed amount comes from the locked copy.</p>' : ''}`;
    return { title: "Summary / ACH Instructions", periodLabel: period.label, summary, instructions,
      html: reportShell("Summary / ACH Instructions", period.label, body, {}) };
  }
  const summary = {
    totalNetAccommodation: rows.reduce((sum, row) => sum + row.total.netAccommodation, 0),
    payoutBreakdown: rows.reduce((sum, row) => sum + row.total.ownerPayout, 0),
    salesCommission: rows.reduce((sum, row) => sum + row.salesCommission, 0),
    amountToReport: rows.reduce((sum, row) => sum + row.amountToReport, 0),
    transferGuidance: rows.reduce((sum, row) => sum + Math.max(0, row.total.ownerPayout), 0)
  };
  const body = `
    <div class="table-wrap">
      <table>
        <thead><tr><th>Owner</th><th>Type</th><th>Payout</th><th>PMC</th><th>Sales Commission</th><th>Amount To Report</th><th>Transfer Guidance</th></tr></thead>
        <tbody>
          ${rows
            .map(
              ({ owner, total, salesCommission, amountToReport }) => `
              <tr>
                <td>${escapeHtml(owner.name)}</td>
                <td>${escapeHtml(owner.type)}</td>
                <td>${formatMoney(total.ownerPayout)}</td>
                <td>${formatMoney(total.pmc)}</td>
                <td>${formatMoney(salesCommission)}</td>
                <td>${formatMoney(amountToReport)}</td>
                <td>${formatMoney(Math.max(0, total.ownerPayout))}</td>
              </tr>`
            )
            .join("")}
        </tbody>
      </table>
    </div>
    <section class="owner-summary-detail-stack">
      ${rows
        .map(
          ({ owner, total, reportRows }) => `
          <section class="owner-summary-detail">
            <header class="property-header">
              <div>
                <span>Owner Summary</span>
                <h2>${escapeHtml(owner.name)}</h2>
              </div>
            </header>
            ${statementSummarySections(owner, total, reportRows, properties, { includePmcTransferSection: true,
              rateLabel: pmcRateLabel(owner, period.startDate, period.endDate, 2) })}
          </section>`
        )
        .join("")}
    </section>
  `;

  return {
    title: "Owner Summary Report",
    periodLabel: period.label,
    summary,
    html: reportShell("Owner Summary Report", period.label, body, summary)
  };
}

export function buildAllOwnersTaxReport(
  owners: OwnerLike[],
  reservationsByOwner: Map<string, NormalizedReservation[]>,
  expensesByOwner: Map<string, ExpenseLike[]>,
  settings: AppSettings,
  request: ReportRequest,
  properties: PropertyLike[] = []
): ReportResult {
  const period = periodFromRequest(request);
  const rows = owners.map((owner) => {
    const ownerId = String(owner._id || owner.id || "");
    const reportRows = calculateRows(filterRows(reservationsByOwner.get(ownerId) || [], request, period.startDate, period.endDate), owner, settings, request);
    const expenses = filterExpenses(expensesByOwner.get(ownerId) || [], request, period.startDate, period.endDate);
    const recurring = recurringExpenses(owner, period.startDate, period.endDate);
    const taxRows = reportTaxRows(owner, reportRows, properties);
    const municipality = Array.from(new Set(taxRows.map((row) => row.destination))).join(", ") || "Set in property settings";
    return {
      owner,
      amountToReport: amountToReportTotal(owner, reportRows),
      municipality
    };
  });
  const body = `
    <div class="table-wrap">
      <table>
        <thead><tr><th>Owner</th><th>Municipality</th><th>Amount To Report</th></tr></thead>
        <tbody>
          ${rows
            .map(
              ({ owner, municipality, amountToReport }) => `
              <tr>
                <td>${escapeHtml(owner.name)}</td>
                <td>${escapeHtml(municipality)}</td>
                <td>${formatMoney(amountToReport)}</td>
              </tr>`
            )
            .join("")}
        </tbody>
      </table>
    </div>
  `;
  return {
    title: "All Owners Tax Report",
    periodLabel: period.label,
    summary: {},
    html: reportShell("All Owners Tax Report", period.label, body, {})
  };
}

export function makeShareId() {
  return crypto.randomBytes(16).toString("hex");
}
