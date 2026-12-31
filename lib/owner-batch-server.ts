import { connectDb } from "@/lib/db";
import { asPlain } from "@/lib/http";
import { Expense, Owner, Property } from "@/lib/models";
import { getGuestyReservations } from "@/lib/guesty";
import { checkStatementCopy } from "@/lib/reporting/statement-review";
import { monthlyOwnerCopy } from "@/lib/reporting/sanitize";
import { statementAvailability, listFinalMonths, reportFromFinal } from "@/lib/locked-statement-store";
import { getSettings } from "@/lib/settings";
import { ownerReportReservationQuery } from "@/lib/reporting/reservation-query";
import { assertSavedAmount, buildOwnerReport, buildSummaryReport } from "@/lib/reporting/reports";
import type { ExpenseLike, NormalizedReservation, OwnerLike, PropertyLike } from "@/lib/types";
import { batchRecipients, isBatchOwner, ownerBatchPrintDocument } from "@/lib/owner-batch";

async function mapWithConcurrency<T, R>(items: T[], concurrency: number, mapper: (item: T) => Promise<R>) {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  async function worker() {
    while (nextIndex < items.length) {
      const current = nextIndex;
      nextIndex += 1;
      results[current] = await mapper(items[current]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
  return results;
}

export async function loadBatchOwners() {
  await connectDb();
  const owners = (asPlain(await Owner.find({ archived: { $ne: true } }).sort({ name: 1 }).lean()) as OwnerLike[]).filter((owner) => isBatchOwner(owner.name));
  return owners;
}

export async function buildOwnerBatchPrint(month: number, year: number, section: "batch" | "statements" | "ach" | "owners" = "batch") {
  await connectDb();
  const owners = await loadBatchOwners();
  const settings = await getSettings();
  const properties = asPlain(await Property.find().lean()) as PropertyLike[];
  const expenses = asPlain(await Expense.find({ year }).lean()) as ExpenseLike[];
  const reservationsByOwner = new Map<string, NormalizedReservation[]>();
  const expensesByOwner = new Map<string, ExpenseLike[]>();

  const statementAmounts = new Map<string, number>();
  const statementSnapshots = new Map<string, string>();
  const results = await mapWithConcurrency(owners, 4, async (owner) => {
    const ownerId = String(owner._id || owner.id || "");
    expensesByOwner.set(ownerId, expenses.filter((expense) => String(expense.ownerId) === ownerId));
    const rows = owner.guestyReportUrl || owner.guestyAllPropertiesUrl
      ? await getGuestyReservations(owner, ownerReportReservationQuery(year))
      : [];
    reservationsByOwner.set(ownerId, rows);
    const availability = await statementAvailability(ownerId, year, month);
    const finalStatement = availability.locked ? availability.statement : undefined;
    if (finalStatement) {
      assertSavedAmount(finalStatement);
      statementAmounts.set(ownerId, finalStatement.totals.ownerPayout);
      statementSnapshots.set(ownerId, finalStatement.htmlSnapshot);
    }
    if (section === "ach") return null;
    const presentation = buildOwnerReport(
          owner,
          reservationsByOwner.get(ownerId) || [],
          expensesByOwner.get(ownerId) || [],
          settings,
          { reportKey: "statement", ownerId, month, year, calculationSource: "reports", statementYearOverview: "admin", readOnly: true, hideZeroReservations: true, showAccommodationProgress: true, lockedMonths: await listFinalMonths(ownerId, year) },
          properties
        );
    const report = finalStatement ? reportFromFinal(finalStatement, owner.name, presentation) : presentation;
    const html = monthlyOwnerCopy(report.html, owner);
    const issue = checkStatementCopy(html, report.summary, owner.type === "draft", [], year, month);
    if (issue) throw Object.assign(new Error(owner.name + " - " + issue), { status: 409 });
    return { title: owner.name, html };
  });

  const sections = results.filter(item => item !== null);
  if (section !== "ach" && !sections.length) {
    throw Object.assign(new Error("No owner statements are available for this month."), { status: 409 });
  }

  if (section !== "statements") {
    const closeout = section !== "batch";
    const summary = buildSummaryReport(owners, reservationsByOwner, expensesByOwner, settings, { reportKey: "summary", month, year, ...(closeout ? { summaryView: "ach", statementAmounts, statementSnapshots } : {}) }, properties);
    sections.push({ title: closeout ? "ACH instructions" : "Owner summary", html: summary.html });
  }
  return ownerBatchPrintDocument(sections);
}

export async function batchRecipientPreview() {
  const owners = await loadBatchOwners();
  const greetings = new Map(owners.map(owner => [String(owner._id || owner.id), owner.portalGreetingName]));
  return batchRecipients(owners).map(recipient => ({ ...recipient, greetingName: greetings.get(recipient.ownerId) }));
}
