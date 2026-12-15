import { isMike20427 } from "./reporting/owner-schedule";
import { checkMikeReconciliation } from "./reporting/statement-review";
import { loadAnnualAchEntries } from "./server-annual-ach";
import { creditedCopy, creditedLock } from "./reporting/approved-closeouts";
import { connectDb } from "@/lib/db";
import { asPlain } from "@/lib/http";
import { Expense, LockedStatement, Owner, Property, SavedReport, StatementAudit, StatementSnapshot } from "@/lib/models";
import { getGuestyReservations } from "@/lib/guesty";
import { getSettings } from "@/lib/settings";
import { ownerReportReservationQuery } from "@/lib/reporting/reservation-query";
import { buildOwnerReport, frozenStatementHtml, savedMonthlyAmount, makeShareId, recurringExpenses } from "@/lib/reporting/reports";
import {
  cents,
  lockOnEmail,
  relockStatement,
  unlockStatement,
  type FinalMonthInput,
  type FinalStatement,
  type StatementExpenseLine,
  type StatementLine,
  type StatementTotals
} from "@/lib/locked-statements";
import type { ExpenseLike, OwnerLike, PropertyLike } from "@/lib/types";

export type StatementHistoryItem = {
  who: string;
  when: string;
  action: "modify" | "unlock" | "relock";
  beforeRecurring: StatementLine[];
  afterRecurring: StatementLine[];
  beforeTotals: StatementTotals;
  afterTotals: StatementTotals;
};

function httpError(message: string, status: number) {
  return Object.assign(new Error(message), { status });
}

function isDuplicate(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: number }).code === 11000;
}

function numberValue(value: unknown) {
  return cents(typeof value === "number" ? value : Number(value || 0));
}

function totalsFromSummary(summary: Record<string, number | string>): StatementTotals {
  const deposit = "ownerPayout" in summary ? numberValue(summary.ownerPayout) : numberValue(summary.draftDue);
  return {
    netAccommodation: numberValue(summary.netAccommodation),
    pmc: numberValue(summary.pmc),
    expenses: numberValue(summary.expenses),
    recurringCharges: numberValue(summary.recurringCharges),
    ownerPayout: deposit
  };
}

function linesFromDoc(value: unknown): StatementLine[] {
  if (!Array.isArray(value)) return [];
  return value.map((line) => ({
    label: String(line?.label || ""),
    amount: numberValue(line?.amount),
    property: String(line?.property || "")
  }));
}

function expensesFromDoc(value: unknown): StatementExpenseLine[] {
  if (!Array.isArray(value)) return [];
  return value.map((line) => ({
    property: String(line?.property || ""),
    type: String(line?.type || ""),
    amount: numberValue(line?.amount),
    notes: String(line?.notes || ""),
    vendor: String(line?.vendor || ""),
    ...(line?.invoiceUrl ? { invoiceUrl: String(line.invoiceUrl) } : {})
  }));
}

export function toFinalStatement(doc: Record<string, unknown>): FinalStatement {
  const totals = (doc.totals || {}) as Record<string, unknown>;
  return {
    ownerId: String(doc.ownerId || ""),
    year: Number(doc.year),
    month: Number(doc.month),
    shareId: String(doc.shareId || ""),
    periodLabel: String(doc.periodLabel || ""),
    htmlSnapshot: String(doc.htmlSnapshot || ""),
    reservationLines: Array.isArray(doc.reservationLines) ? doc.reservationLines : undefined,
    propertyFigures: Array.isArray(doc.propertyFigures) ? doc.propertyFigures : undefined,
    recurring: linesFromDoc(doc.recurring),
    expenses: expensesFromDoc(doc.expenses),
    totals: totalsFromUnknown({
      ...totals,
      ownerPayout: totals.ownerPayout == null || (doc.depositRecorded === false && Number(totals.ownerPayout) === 0)
        ? savedMonthlyAmount(String(doc.htmlSnapshot || "")) ?? totals.ownerPayout : totals.ownerPayout
    }),
    depositRecorded: doc.depositRecorded !== false && totals.ownerPayout != null,
    locked: true,
    lockedAt: doc.lockedAt ? new Date(String(doc.lockedAt)).toISOString() : new Date().toISOString(),
    lockedBy: String(doc.lockedBy || ""),
    backfilled: doc.backfilled === true,
    sourceKind: sourceKindValue(doc.sourceKind),
    sourceRef: String(doc.sourceRef || "")
  };
}

function sourceKindValue(value: unknown): FinalStatement["sourceKind"] {
  return value === "saved-report" || value === "uploaded-pdf" || value === "fixture" ? value : "";
}

export function reportFromFinal(statement: FinalStatement, ownerName: string, presentation?: {
  performanceHtml?: string;
  yearToDateHtml?: string;
  html?: string;
}) {
  return {
    title: `${ownerName || "Owner"} Statement`,
    periodLabel: statement.periodLabel,
    html: creditedCopy(ownerName, statement, frozenStatementHtml(statement.htmlSnapshot, statement.month, presentation?.html)),
    summary: creditedLock(ownerName, statement).totals
  };
}

function monthPeriod(year: number, month: number) {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const pad = (value: number) => String(value).padStart(2, "0");
  return {
    startDate: `${year}-${pad(month)}-01`,
    endDate: `${year}-${pad(month)}-${pad(lastDay)}`
  };
}

function monthExpenseLines(expenses: ExpenseLike[], year: number, month: number): StatementExpenseLine[] {
  return expenses
    .filter((expense) => expense.year === year && expense.month === month)
    .map((expense) => ({
      property: expense.property || "",
      type: expense.type || "",
      amount: numberValue(expense.amount),
      notes: expense.notes || "",
      vendor: expense.vendor || "",
      ...(expense.invoiceUrl ? { invoiceUrl: expense.invoiceUrl } : {})
    }));
}

async function loadHistory(ownerId: string, year: number, month: number): Promise<StatementHistoryItem[]> {
  const audits = asPlain(
    await StatementAudit.find({ ownerId, year, month }).sort({ when: -1 }).limit(20).lean()
  ) as Array<Record<string, unknown>>;
  return audits.map((audit) => {
    const before = (audit.before || {}) as { recurring?: unknown; totals?: unknown };
    const after = (audit.after || {}) as { recurring?: unknown; totals?: unknown };
    const action = audit.action === "unlock" || audit.action === "relock" ? audit.action : "modify";
    return {
      who: String(audit.who || ""),
      when: audit.when ? new Date(String(audit.when)).toISOString() : "",
      action,
      beforeRecurring: linesFromDoc(before.recurring),
      afterRecurring: linesFromDoc(after.recurring),
      beforeTotals: totalsFromUnknown(before.totals),
      afterTotals: totalsFromUnknown(after.totals)
    };
  });
}

function totalsFromUnknown(value: unknown): StatementTotals {
  const totals = (value || {}) as Record<string, unknown>;
  return {
    ...Object.fromEntries(["grossPayout","cleaning","taxes","websiteVrboFee","ownerStay","bookedNights"].filter(key => typeof totals[key] === "number").map(key => [key, numberValue(totals[key])])),
    netAccommodation: numberValue(totals.netAccommodation),
    pmc: numberValue(totals.pmc),
    expenses: numberValue(totals.expenses),
    recurringCharges: numberValue(totals.recurringCharges),
    ownerPayout: numberValue(totals.ownerPayout)
  };
}

async function keepSnapshot(statement: FinalStatement) {
  const existing = await StatementSnapshot.findOne({ shareId: statement.shareId }).lean();
  if (existing) return;
  await StatementSnapshot.create({
    ownerId: statement.ownerId,
    year: statement.year,
    month: statement.month,
    shareId: statement.shareId,
    periodLabel: statement.periodLabel,
    htmlSnapshot: statement.htmlSnapshot,
    recurring: statement.recurring,
    expenses: statement.expenses,
    totals: statement.totals,
    depositRecorded: statement.depositRecorded,
    lockedAt: statement.lockedAt ? new Date(statement.lockedAt) : new Date(),
    lockedBy: statement.lockedBy || "",
    reservationLines: statement.reservationLines,
    propertyFigures: statement.propertyFigures,
    archivedAt: new Date()
  });
}

async function ensureShare(statement: FinalStatement, ownerName: string) {
  const saved = await SavedReport.findOne({ shareId: statement.shareId }).lean();
  if (saved) return;
  await SavedReport.create({
    ownerId: statement.ownerId,
    reportKey: "statement",
    reportTitle: `${ownerName || "Owner"} Statement`,
    periodLabel: statement.periodLabel,
    htmlSnapshot: statement.htmlSnapshot,
    shareId: statement.shareId,
    updatedAt: statement.lockedAt ? new Date(statement.lockedAt) : new Date()
  });
}

async function computeStatement(ownerId: string, year: number, month: number, recurringOverride?: StatementLine[], hideZeroReservations = true) {
  const owner = asPlain(await Owner.findById(ownerId).lean()) as OwnerLike | null;
  if (!owner) throw httpError("Owner not found.", 404);
  const period = monthPeriod(year, month);
  const [settings, properties, expenses, rows, lockedMonths] = await Promise.all([
    getSettings(),
    Property.find().lean(),
    Expense.find({ ownerId }).lean(),
    owner.guestyReportUrl || owner.guestyAllPropertiesUrl
      ? getGuestyReservations(owner, ownerReportReservationQuery(year))
      : Promise.resolve([]),
    listFinalMonths(ownerId, year)
  ]);
  const expenseList = asPlain(expenses) as ExpenseLike[];
  const details: Record<string, number> = {};
  let reservationLines: FinalStatement["reservationLines"];
  let propertyFigures: FinalStatement["propertyFigures"];
  let monthExpenses: ExpenseLike[] = [];
  const report = buildOwnerReport(
    owner,
    rows,
    expenseList,
    settings,
    {
      reportKey: "statement",
      ownerId,
      year,
      month,
      calculationSource: "reports",
      readOnly: true,
      hideZeroReservations,
      captureMonth: (values, figures, lines, reservations) => {
        reservationLines = reservations.map(row => ({ ...row, raw: {}, invoiceItemsRaw: [], isNew: false }));
        Object.assign(details, values);
        propertyFigures = figures;
        monthExpenses = lines;
      },
      showAccommodationProgress: true,
      statementYearOverview: "admin",
      lockedMonths,
      ...(recurringOverride ? { recurringOverride } : {})
    },
    asPlain(properties) as PropertyLike[]
  );
  if (isMike20427(owner.name) && year === 2026 && month >= 7 && month <= 12 &&
      !lockedMonths.some(lock => lock.month === month)) {
    const entries = await loadAnnualAchEntries(year, [{ ...owner, _id: ownerId }]);
    const problem = checkMikeReconciliation(report.summary.ownerPayout, entries[ownerId] || [], month);
    if (problem) throw httpError(problem, 409);
  }
  const recurring = recurringOverride
    ? recurringOverride.map((line) => ({ label: line.label, amount: cents(line.amount), property: line.property || "Recurring" }))
    : recurringExpenses(owner, period.startDate, period.endDate, true).map((expense) => ({
        label: expense.type,
        amount: numberValue(expense.amount),
        property: expense.property || "Recurring"
      }));
  return {
    owner,
    report,
    recurring,
    expenses: monthExpenseLines(monthExpenses, year, month),
    propertyFigures,
    reservationLines,
    totals: { ...details, ...totalsFromSummary(report.summary) }
  };
}

export async function reportFromFinalWithProgress(statement: FinalStatement, ownerName: string) {
  const presentation = await computeStatement(statement.ownerId, statement.year, statement.month)
    .then(({ report }) => report).catch(() => undefined);
  return reportFromFinal(statement, ownerName, presentation);
}

export async function statementForDelivery(ownerId: string, year: number, month: number) {
  const availability = await statementAvailability(ownerId, year, month);
  if (!availability.locked) return { ...(await computeStatement(ownerId, year, month)).report, shareId: "" };
  const owner = await Owner.findById(ownerId).select("name").lean() as { name: string } | null;
  return { ...await reportFromFinalWithProgress(availability.statement, owner?.name || "Owner"), shareId: availability.statement.shareId };
}

export async function findFinalStatement(ownerId: string, year: number, month: number) {
  await connectDb();
  const doc = asPlain(await LockedStatement.findOne({ ownerId, year, month, locked: { $ne: false } }).lean()) as Record<string, unknown> | null;
  return doc ? toFinalStatement(doc) : null;
}

export async function assertEditableExpenseMonth(ownerId: string, year: number, month: number) {
  if (await findFinalStatement(ownerId, year, month)) {
    throw Object.assign(new Error("Unlock this monthly statement before changing its expenses, then approve it again."), { status: 409 });
  }
}

export async function statementAvailability(ownerId: string, year: number, month: number) {
  await connectDb();
  const doc = asPlain(await LockedStatement.findOne({ ownerId, year, month }).lean()) as Record<string, unknown> | null;
  if (!doc) return { locked: false as const, previouslySent: false };
  if (doc.locked !== false) {
    return { locked: true as const, previouslySent: true, statement: toFinalStatement(doc) };
  }
  return {
    locked: false as const,
    previouslySent: true,
    sentShareId: String(doc.shareId || ""),
    sentAt: doc.unlockedAt ? new Date(String(doc.unlockedAt)).toISOString() : "",
    sentTotals: totalsFromUnknown((doc.totals || {}) as unknown)
  };
}

export async function listFinalStatementsForYear(year: number) {
  await connectDb();
  const docs = asPlain(await LockedStatement.find({ year, locked: { $ne: false } }).lean()) as Record<string, unknown>[];
  return docs.map((doc) => toFinalStatement(doc));
}

function preservedFrom(statement: FinalStatement) {
  return {
    ownerId: statement.ownerId,
    year: statement.year,
    month: statement.month,
    shareId: statement.shareId,
    periodLabel: statement.periodLabel,
    htmlSnapshot: statement.htmlSnapshot,
    recurring: statement.recurring,
    expenses: statement.expenses,
    propertyFigures: statement.propertyFigures,
    totals: statement.totals,
    depositRecorded: statement.depositRecorded,
    lockedAt: statement.lockedAt,
    lockedBy: statement.lockedBy || ""
  };
}

async function relockOpenStatement(openDoc: Record<string, unknown>, owner: OwnerLike, who: string) {
  const previous = toFinalStatement(openDoc);
  const computed = await computeStatement(previous.ownerId, previous.year, previous.month);
  const when = new Date().toISOString();
  const decision = relockStatement(
    preservedFrom(previous),
    {
      ownerId: previous.ownerId,
      year: previous.year,
      month: previous.month,
      shareId: makeShareId(),
      periodLabel: computed.report.periodLabel,
      htmlSnapshot: computed.report.html,
      recurring: computed.recurring,
      expenses: computed.expenses,
      propertyFigures: computed.propertyFigures,
      reservationLines: computed.reservationLines,
      totals: computed.totals,
      depositRecorded: true,
      lockedAt: when,
      lockedBy: who
    },
    who,
    when
  );
  const updated = await LockedStatement.updateOne(
    { _id: openDoc._id, locked: false },
    {
      $set: {
        shareId: decision.lock.shareId,
        periodLabel: decision.lock.periodLabel,
        htmlSnapshot: decision.lock.htmlSnapshot,
        recurring: decision.lock.recurring,
        expenses: decision.lock.expenses,
        propertyFigures: decision.lock.propertyFigures,
        reservationLines: decision.lock.reservationLines,
        totals: decision.lock.totals,
        depositRecorded: true,
        locked: true,
        lockedAt: new Date(when),
        lockedBy: who,
        unlockedAt: null,
        unlockedBy: ""
      }
    }
  );
  if (!updated.matchedCount) throw httpError("Statement already locked. Refresh and review.", 409);
  await ensureShare(decision.lock, owner.name);
  await keepSnapshot(decision.lock);
  await StatementAudit.create({ ...decision.audit, when: new Date(when) });
  return {
    created: true,
    lockedAt: when,
    shareId: decision.lock.shareId,
    recurring: decision.lock.recurring,
    history: await loadHistory(previous.ownerId, previous.year, previous.month),
    report: computed.report
  };
}

export async function unlockFinalStatement(input: { ownerId: string; year: number; month: number; who: string }) {
  await connectDb();
  const doc = asPlain(
    await LockedStatement.findOne({ ownerId: input.ownerId, year: input.year, month: input.month, locked: { $ne: false } }).lean()
  ) as Record<string, unknown> | null;
  if (!doc) {
    const open = await LockedStatement.findOne({ ownerId: input.ownerId, year: input.year, month: input.month, locked: false }).lean();
    if (open) throw httpError("This statement is already unlocked.", 409);
    throw httpError("There is no locked statement for this month.", 404);
  }
  const existing = toFinalStatement(doc);
  const when = new Date().toISOString();
  const decision = unlockStatement(existing, input.who, when);
  await keepSnapshot(existing);
  await LockedStatement.updateOne(
    { _id: doc._id },
    { $set: { locked: false, unlockedAt: new Date(when), unlockedBy: input.who } }
  );
  await StatementAudit.create({ ...decision.audit, when: new Date(when) });
  return {
    locked: false,
    previouslySent: true,
    sentShareId: existing.shareId,
    sentAt: when,
    sentTotals: existing.totals,
    history: await loadHistory(input.ownerId, input.year, input.month)
  };
}

export async function listFinalMonths(ownerId: string, year: number): Promise<FinalMonthInput[]> {
  await connectDb();
  const docs = asPlain(await LockedStatement.find({ ownerId, year, locked: { $ne: false } }).lean()) as Record<string, unknown>[];
  return docs.map((doc) => {
    const statement = toFinalStatement(doc);
    return {
      year: statement.year,
      month: statement.month,
      shareId: statement.shareId,
      depositRecorded: statement.depositRecorded,
      propertyFigures: statement.propertyFigures,
      reservationLines: statement.reservationLines,
      totals: statement.totals,
      htmlSnapshot: statement.htmlSnapshot,
      recurring: statement.recurring,
      expenses: statement.expenses
    };
  });
}

export async function emailFinalStatement(input: { ownerId: string; year: number; month: number; who: string }) {
  await connectDb();
  const owner = asPlain(await Owner.findById(input.ownerId).lean()) as OwnerLike | null;
  if (!owner) throw httpError("Owner not found.", 404);

  const existingDoc = asPlain(
    await LockedStatement.findOne({ ownerId: input.ownerId, year: input.year, month: input.month, locked: { $ne: false } }).lean()
  ) as Record<string, unknown> | null;
  if (existingDoc) {
    const existing = toFinalStatement(existingDoc);
    const decision = lockOnEmail(existing, existing);
    await ensureShare(decision.record, owner.name);
    const history = await loadHistory(input.ownerId, input.year, input.month);
    return {
      created: false,
      lockedAt: decision.record.lockedAt,
      shareId: decision.record.shareId,
      recurring: decision.record.recurring,
      history,
      report: reportFromFinal(decision.record, owner.name)
    };
  }

  const openDoc = asPlain(
    await LockedStatement.findOne({ ownerId: input.ownerId, year: input.year, month: input.month, locked: false }).lean()
  ) as Record<string, unknown> | null;
  if (openDoc) return relockOpenStatement(openDoc, owner, input.who);

  const computed = await computeStatement(input.ownerId, input.year, input.month);
  const draft = {
    ownerId: input.ownerId,
    year: input.year,
    month: input.month,
    shareId: makeShareId(),
    periodLabel: computed.report.periodLabel,
    htmlSnapshot: computed.report.html,
    recurring: computed.recurring,
    expenses: computed.expenses,
    propertyFigures: computed.propertyFigures,
    reservationLines: computed.reservationLines,
    totals: computed.totals,
    depositRecorded: true,
    lockedAt: new Date().toISOString(),
    lockedBy: input.who
  };
  const decision = lockOnEmail(null, draft);
  try {
    await LockedStatement.create({
      ...decision.record,
      lockedAt: new Date(decision.record.lockedAt)
    });
  } catch (error) {
    if (!isDuplicate(error)) throw error;
    const winner = await findFinalStatement(input.ownerId, input.year, input.month);
    if (!winner) {
      const openDoc = asPlain(
        await LockedStatement.findOne({ ownerId: input.ownerId, year: input.year, month: input.month, locked: false }).lean()
      ) as Record<string, unknown> | null;
      if (openDoc) return relockOpenStatement(openDoc, owner, input.who);
      throw error;
    }
    await ensureShare(winner, owner.name);
    return {
      created: false,
      lockedAt: winner.lockedAt,
      shareId: winner.shareId,
      recurring: winner.recurring,
      history: await loadHistory(input.ownerId, input.year, input.month),
      report: reportFromFinal(winner, owner.name)
    };
  }
  await ensureShare(decision.record, owner.name);
  return {
    created: true,
    lockedAt: decision.record.lockedAt,
    shareId: decision.record.shareId,
    recurring: decision.record.recurring,
    history: [],
    report: computed.report
  };
}

export async function statementHistory(ownerId: string, year: number, month: number) {
  await connectDb();
  return loadHistory(ownerId, year, month);
}
