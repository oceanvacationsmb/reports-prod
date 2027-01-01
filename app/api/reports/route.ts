import { accountantPdf, type AccountantPage } from "@/lib/reporting/accountant-pdf";
import { loadAnnualAchEntries, reviewAch } from "@/lib/server-annual-ach";
import { gmailAccessToken, sendStatementMime, statementMime } from "@/lib/gmail-statement-delivery";
import { annualDestination, testEmail } from "@/lib/report-email";
import { ownerAnnualReportHtml, stripReportEditControls } from "@/lib/reporting/sanitize";
import { loadOwnerPortal } from "@/lib/owner-portal";
import { NextRequest } from "next/server";
import { effectiveStaffReports, type StaffReport } from "@/lib/staff-access";
import { z } from "zod";
import { assertOwnerAccess, assertUser, isPrimaryAdmin, staffSessionAccount } from "@/lib/auth";
import { availableAnnualYear, saveAnnualDocument } from "@/lib/annual-documents";
import { connectDb } from "@/lib/db";
import { Expense, Owner, Property, SavedReport, LockedStatement, StatementSnapshot } from "@/lib/models";
import { getGuestyReservations } from "@/lib/guesty";
import { asPlain, fail, ok } from "@/lib/http";
import { listFinalMonths, reportFromFinalWithProgress, statementAvailability, statementHistory } from "@/lib/locked-statement-store";
import { normalizeBasis } from "@/lib/reporting/ten-ninety-nine";
import { getSettings } from "@/lib/settings";
import { propertyAddressBackfills } from "@/lib/property-address-backfill";
import { reservationQueryForPeriod } from "@/lib/reporting/reservation-query";
import { assertSavedAmount, buildAllOwnersTaxReport, buildOwnerReport, buildSummaryReport, periodFromRequest, recurringExpenses } from "@/lib/reporting/reports";
import { renderPdf } from "@/lib/reporting/render-pdf";
import { accountantOwnerIncluded, eligibleForAnnual1099 } from "@/lib/reporting/annual-source-import";
import { OwnerW9Error, readOwnerTin } from "@/lib/owner-w9";
import type { ExpenseLike, NormalizedReservation, OwnerLike, PropertyLike } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

async function historicalLandscaping(owner: OwnerLike, ownerId: string, year: number) {
  const snapshots = await SavedReport.find({ ownerId, reportKey: "statement", periodLabel: new RegExp(`\\b${year}$`) })
    .select("periodLabel htmlSnapshot").sort({ createdAt: -1, _id: -1 }).lean() as { periodLabel: string; htmlSnapshot: string }[];
  const fields: Record<string, number> = {};
  const seen = new Set<number>();
  for (const snapshot of snapshots) {
    const month = new Date(`${snapshot.periodLabel.split(" ")[0]} 1, ${year}`).getMonth() + 1;
    if (!Number.isInteger(month) || seen.has(month)) continue;
    seen.add(month);
    const archived = Array.from(snapshot.htmlSnapshot.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi), (row) =>
      Array.from(row[1].matchAll(/<td\b[^>]*>([^<]*)<\/td>/gi), (cell) => cell[1].trim()))
      .filter((cells) => cells.some((cell) => /^landscaping$/i.test(cell)) && cells.some((cell) => /^Recurring$/i.test(cell)))
      .flatMap((cells) => cells.filter((cell) => /^\$[\d,]+\.\d{2}$/.test(cell)));
    if (archived.length !== 1) continue;
    const period = periodFromRequest({ reportKey: "statement", year, month });
    const current = recurringExpenses(owner, period.startDate, period.endDate, true)
      .filter((charge) => /^landscaping$/i.test(charge.type.trim())).reduce((sum, charge) => sum + charge.amount, 0);
    const recorded = Number(archived[0].replace(/[^\d.]/g, ""));
    if (recorded > current) fields[`historicalLandscapingMonth${month}`] = recorded - current;
  }
  return fields;
}

async function annualReviewResponse(req: NextRequest, report: ReturnType<typeof buildOwnerReport>) {
  if (req.nextUrl.searchParams.get("format") !== "pdf") return ok({ report });
  return new Response(new Uint8Array(await renderPdf(report.html, report.title, false, req.nextUrl.origin)), {
    headers: { "Content-Type": "application/pdf", "Cache-Control": "no-store" }
  });
}

const schema = z.object({
  accountantList: z.literal(true).optional(),
  annualSend: z.object({
    ownerIds: z.array(z.string()).min(1),
    accountant: z.literal(true),
    fullIdsConfirmed: z.boolean().optional(),
    confirmed: z.literal(true),
    to: z.string().trim().email(),
    subject: z.string().trim().min(1).max(240),
    message: z.string().trim().min(1).max(10000)
  }).optional(),
  reportKey: z.enum(["statement", "splitCleaning", "income", "gri", "1099", "summary", "allOwnersTax"]),
  ownerId: z.string().optional(),
  summaryView: z.literal("ach").optional(),
  cancelAch: z.object({ id: z.string().min(1).max(300), period: z.string().length(7),
    reason: z.string().trim().min(1).max(300), confirmed: z.literal(true) }).optional(),
  returnAch: z.object({ id: z.string().min(1).max(300), reason: z.string().trim().min(1).max(300),
    returned: z.string().length(10), confirmed: z.literal(true) }).optional(),
  recordAch: z.object({
    effective: z.string().length(10).optional(),
    processed: z.string().length(10),
    selected: z.array(z.object({
      ownerId: z.string().min(1).max(64), account: z.string().max(100), name: z.string().max(300),
      kind: z.enum(["draft", "payout"]), amount: z.number().int().positive().safe()
    })).min(1).max(500)
  }).optional(),
  current1099: z.literal(true).optional(),
  publishAnnual: z.literal(true).optional(),
  includeArchived: z.boolean().optional(),
  achWaivers: z.record(z.string(), z.number().int().positive()).optional(),
  achEntries: z.record(z.string(), z.array(z.object({
    date: z.string().max(32),
    kind: z.enum(["payout", "draft"]),
    amount: z.number().int().nonnegative(),
    pending: z.boolean()
  })).max(10000)).optional(),
  property: z.string().optional(),
  month: z.coerce.number().min(1).max(12).optional(),
  year: z.coerce.number().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  calculationSource: z.enum(["reports", "portal"]).optional().default("reports")
});

function isAggregateOwner(owner: OwnerLike) {
  return owner.name.trim().toLowerCase() === "all properties";
}

async function loadOwnerRows(owner: OwnerLike, query: { startDate: string; endDate: string; property?: string }) {
  if (!owner.guestyReportUrl && !owner.guestyAllPropertiesUrl) return [];

  // Use the same full-year Guesty snapshot as the owner portal, then let the
  // report builder apply its month/property filters. Separate monthly cache
  // entries can otherwise disagree with the portal after Guesty data changes.
  const startYear = Number(query.startDate.slice(0, 4));
  const endYear = Number(query.endDate.slice(0, 4));
  const firstYear = Number.isFinite(startYear) ? startYear : new Date().getUTCFullYear();
  const lastYear = Number.isFinite(endYear) ? endYear : firstYear;

  return getGuestyReservations(owner, reservationQueryForPeriod(`${firstYear}-01-01`, `${lastYear}-12-31`));
}

export async function POST(req: NextRequest) {
  try {
    const user = assertUser(req);
    const body = schema.parse(await req.json());
    if (body.accountantList && (!isPrimaryAdmin(user) || body.annualSend || body.publishAnnual || body.ownerId ||
        body.reportKey !== "1099" || !body.current1099 || !availableAnnualYear(body.year ?? 0))) {
      throw Object.assign(new Error("Select an annual reporting year as admin."), { status: 403 });
    }
    const achMonth = body.reportKey === "summary" && body.summaryView === "ach" &&
      Number.isInteger(body.year) && body.year! >= 2026 && Number.isInteger(body.month) &&
      !body.startDate && !body.endDate && !body.property && body.calculationSource === "reports";
    const actions = [body.recordAch, body.returnAch, body.cancelAch].filter(Boolean);
    if (actions.length && (actions.length !== 1 || !achMonth || !isPrimaryAdmin(user) ||
      !req.headers.get("content-type")?.startsWith("application/json") || req.headers.get("sec-fetch-site") === "cross-site")) {
      return ok({ error: "Choose a monthly ACH report as primary admin." }, { status: 403 });
    }
    const staff = user.role === "staff";
    const staffAccount = staff ? await staffSessionAccount(user) : null;
    if (staff && (!staffAccount || !effectiveStaffReports(staffAccount.username, staffAccount.staffReports).includes(body.reportKey as StaffReport) ||
        !body.ownerId || body.publishAnnual || body.annualSend)) {
      throw Object.assign(new Error("Staff report access denied."), { status: 403 });
    }
    if (!staff && !isPrimaryAdmin(user)) {
      if (user.role !== "owner" || !user.ownerId || body.reportKey !== "statement" || body.publishAnnual) {
        throw Object.assign(new Error("Admin access required."), { status: 403 });
      }
      const portal = await loadOwnerPortal(user.ownerId, body.year ?? new Date().getFullYear(), body.month);
      return ok({ report: portal.report }, { headers: { "Cache-Control": "private, no-store" } });
    }
    await connectDb();
    if (body.publishAnnual) {
      if (!body.current1099 || body.reportKey !== "1099" || !body.ownerId || !availableAnnualYear(body.year ?? 0)) {
        throw Object.assign(new Error("Select one owner and an eligible reporting year."), { status: 400 });
      }
    }
    if (body.reportKey === "gri" && !body.property) {
      throw Object.assign(new Error("Property is required for GRI reports."), { status: 400 });
    }
    const period = periodFromRequest(body);
    if (body.reportKey === "splitCleaning" && period.startDate > period.endDate) {
      throw Object.assign(new Error("From Date must be on or before To Date."), { status: 400 });
    }
    const settings = await getSettings();
    const destination = body.annualSend ? annualDestination(body.annualSend.to, process.env.VERCEL_ENV !== "production") : null;
    if (body.annualSend && (!isPrimaryAdmin(user) || !body.current1099 || body.reportKey !== "1099" || body.ownerId ||
        !availableAnnualYear(body.year ?? 0) || body.publishAnnual || body.startDate || body.endDate || body.property || body.month ||
        !req.headers.get("content-type")?.startsWith("application/json") || req.headers.get("sec-fetch-site") === "cross-site" || !destination)) {
      throw Object.assign(new Error("Choose a valid year and recipient. Preview sends are limited to the company inbox."), { status: 400 });
    }
    const ownerCopy = Boolean(body.annualSend || body.publishAnnual || staff) || req.nextUrl.searchParams.get("format") === "pdf" || req.nextUrl.searchParams.get("ownerCopy") === "1";
    const includeAnnualEin = !body.publishAnnual && body.reportKey === "1099" && body.current1099 && isPrimaryAdmin(user);
    const includeAnnualSsn = includeAnnualEin && !ownerCopy && req.nextUrl.searchParams.get("format") === "pdf"
      && req.nextUrl.searchParams.get("taxId") === "full";
    const annualTaxId = (owner: OwnerLike & NonNullable<Parameters<typeof readOwnerTin>[0]>) => {
      if (!includeAnnualEin || /^eran maron$/i.test(owner.name.trim()) ||
          (owner.w9TinType !== "EIN" && !includeAnnualSsn)) return null;
      try {
        return readOwnerTin(owner);
      } catch (error) {
        if (req.nextUrl.searchParams.get("format") === "pdf" || body.annualSend) throw error;
        return null;
      }
    };

    if (body.reportKey === "1099" && body.current1099 && !body.ownerId && isPrimaryAdmin(user)) {
      const year = body.year || new Date().getUTCFullYear();
      const accountant = Boolean(body.accountantList || body.annualSend);
      const ownersQuery = Owner.find(accountant || body.includeArchived ? {} : { archived: { $ne: true } }).sort({ name: 1 });
      if (includeAnnualEin && !accountant) ownersQuery.select("+w9TinType +w9TinEncrypted");
      const candidates = (asPlain(await ownersQuery.lean()) as (OwnerLike & Parameters<typeof readOwnerTin>[0] & object)[])
        .filter(owner => eligibleForAnnual1099(owner.name))
        .map(owner => ({ ...owner, _id: String(owner._id || owner.id) }));
      const storedAch = await loadAnnualAchEntries(year, candidates);
      const statementOwners = new Set<string>();
      if (accountant) {
        const recorded = await Promise.all([
          LockedStatement.distinct("ownerId", { year, $or: [{ locked: { $ne: false } }, { depositRecorded: true }] }),
          StatementSnapshot.distinct("ownerId", { year }),
          SavedReport.distinct("ownerId", { reportKey: "statement", periodLabel: new RegExp("\\b" + year + "\\b") })
        ]);
        for (const list of recorded) for (const id of list) statementOwners.add(String(id));
      }
      const owners = accountant ? candidates.filter(owner =>
        accountantOwnerIncluded(owner, year, statementOwners, storedAch[owner._id] || [])) : candidates;
      const ownerIds = owners.map(owner => owner._id);
      if (body.accountantList) return ok({ ownerIds }, { headers: { "Cache-Control": "no-store" } });
      if (body.annualSend && JSON.stringify([...body.annualSend.ownerIds].sort()) !== JSON.stringify([...ownerIds].sort())) {
        throw Object.assign(new Error("Owner list changed. Reopen Send to accountant to review it."), { status: 409 });
      }
      // Read W-9s separately from the report inputs. Keep full IDs confined to confirmed accountant and company test attachments.
      const taxIds = new Map<string, Pick<AccountantPage, "ein" | "ssn" | "taxIdPending">>();
      if (body.annualSend) {
        if (!body.annualSend.fullIdsConfirmed) throw new OwnerW9Error("Reopen the accountant dialog to confirm full tax IDs.");
        const records = await Owner.find({ _id: { $in: owners.map(owner => owner._id || owner.id) } })
          .select("_id w9TinType w9TinLast4 w9TinEncrypted").lean();
        for (const record of records) {
          const id = String(record._id);
          if (!record.w9TinEncrypted) {
            taxIds.set(id, { taxIdPending: true });
            continue;
          }
          const tax = readOwnerTin(record);
          if (!tax || (record.w9TinLast4 && !tax.value.endsWith(record.w9TinLast4))) {
            const name = owners.find(o => String(o._id || o.id) === id)?.name;
            throw new OwnerW9Error("Check the saved W-9 in Owner Settings for " + (name || "this owner") + ".");
          }
          taxIds.set(id, tax.type === "EIN" ? { ein: tax.value } : { ssn: tax.value });
        }
        if (ownerIds.some(id => !taxIds.has(id))) throw new OwnerW9Error("Owner records changed. Recheck the W-9 list.");
      }
      const expenses = asPlain(await Expense.find({ year, ownerId: { $in: owners.map((owner) => String(owner._id || owner.id)) } }).lean()) as ExpenseLike[];
      const properties = asPlain(await Property.find().lean()) as PropertyLike[];
      const sections: string[] = [];
      const accountantPages: AccountantPage[] = [];
      for (const owner of owners) {
        const ownerId = String(owner._id || owner.id);
        try {
          const [rows, lockedMonths] = await Promise.all([
            loadOwnerRows(owner, period),
            listFinalMonths(ownerId, year)
          ]);
          const report = buildOwnerReport(owner, rows, expenses.filter((expense) => String(expense.ownerId) === ownerId),
            settings, { reportKey: "1099", year, current1099: true, lockedMonths,
              annualRecipientCopy: ownerCopy || req.nextUrl.searchParams.get("format") === "pdf",
              captureAccountantPage: body.annualSend ? page => accountantPages.push({ ...page, ...taxIds.get(ownerId) }) : undefined,
              annualAchEntries: storedAch[ownerId],
              annualAchWaiver: body.achWaivers?.[ownerId],
              annualOwnerTaxId: body.annualSend ? null : annualTaxId(owner) }, properties);
          if (body.annualSend) continue;
          const html = ownerCopy ? ownerAnnualReportHtml(report.html, false, false) : report.html;
          if (html === null) throw new Error("Could not prepare the owner copy.");
          sections.push(`<section class="view-band">${html}</section>`);
        } catch (error) {
          if (error instanceof OwnerW9Error || body.annualSend?.accountant) throw error;
          const name = owner.name.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
          sections.push(`<section class="view-band"><h2>${name}</h2><p>Annual data could not be loaded.</p></section>`);
        }
      }
      if (body.annualSend?.accountant) {
        if (!accountantPages.length || accountantPages.length !== owners.length) throw Object.assign(new Error("Could not prepare every eligible annual report."), { status: 404 });
        const pdf = await accountantPdf(accountantPages);
        if (!destination) throw new Error("Invalid annual report recipient.");
        const mime = statementMime({ to: destination, subject: (destination === testEmail ? "[TEST] " : "") + body.annualSend.subject,
          message: body.annualSend.message, pdf, filename: `Annual-Owner-Summaries-${year}.pdf` });
        const token = await gmailAccessToken();
        const sent = await sendStatementMime(token, mime).catch(() => {
          throw Object.assign(new Error("Delivery uncertain. Check Gmail Sent before retrying."), { status: 502 });
        });
        if (!sent.messageId) throw Object.assign(new Error(sent.error), { status: 502 });
        return ok({ sent: true }, { headers: { "Cache-Control": "no-store" } });
      }
      return await annualReviewResponse(req, { title: `${year} Annual Owner Summaries`, periodLabel: String(year), html: sections.join(""), summary: {} });
    }

    if (body.reportKey === "summary" || body.reportKey === "allOwnersTax") {
      if (!isPrimaryAdmin(user)) {
        throw Object.assign(new Error("Admin access required."), { status: 403 });
      }
      const ownerFilter = {
        ...(body.ownerId ? { _id: body.ownerId } : {}),
        ...(body.summaryView === "ach" ? { archived: { $ne: true } } : {})
      };
      const owners = (asPlain(await Owner.find(ownerFilter).sort({ name: 1 }).lean()) as OwnerLike[]).filter((owner) => !isAggregateOwner(owner));
      const ids = owners.map((owner) => String(owner._id || owner.id));
      const allExpenses = asPlain(await Expense.find({ ownerId: { $in: ids } }).lean()) as ExpenseLike[];
      const properties = asPlain(await Property.find().lean()) as PropertyLike[];
      const expensesByOwner = new Map<string, ExpenseLike[]>();
      const reservationsByOwner = new Map<string, NormalizedReservation[]>();

      await Promise.all(
        owners.map(async (owner) => {
          const ownerId = String(owner._id || owner.id);
          expensesByOwner.set(ownerId, allExpenses.filter((expense) => String(expense.ownerId) === ownerId));
          reservationsByOwner.set(ownerId, await loadOwnerRows(owner, { startDate: period.startDate, endDate: period.endDate, property: body.property }));
        })
      );

      const statementAmounts = new Map<string, number>();
      const statementSnapshots = new Map<string, string>();
      if (body.summaryView === "ach" && body.year && body.month) {
        await Promise.all(ids.map(async (id) => {
          const month = (await listFinalMonths(id, body.year!)).find((entry) => entry.month === body.month);
          if (month?.totals) {
            assertSavedAmount(month);
            statementAmounts.set(id, month.totals.ownerPayout);
            statementSnapshots.set(id, month.htmlSnapshot || "");
          }
        }));
      }
      const report = body.reportKey === "summary"
        ? buildSummaryReport(owners, reservationsByOwner, expensesByOwner, settings, { ...body, statementAmounts, statementSnapshots }, properties)
        : buildAllOwnersTaxReport(owners, reservationsByOwner, expensesByOwner, settings, body, properties);

      if (achMonth && report.instructions) {
        const achReview = await reviewAch(body.year!, body.month!, body.ownerId,
          owners.map(o => ({ ...o, _id: String(o._id || o.id) })), report.instructions, user.id, body.recordAch, body.returnAch ?? body.cancelAch);
        if (body.returnAch || body.cancelAch) return ok({ saved: true });
        return ok({ report: { ...report, achReview } }, { headers: { "Cache-Control": "no-store" } });
      }
      return ok({ report });
    }

    const ownerId = user.role === "owner" ? user.ownerId : body.ownerId;
    if (!staff) assertOwnerAccess(user, ownerId);
    if (!ownerId) throw Object.assign(new Error("Owner is required."), { status: 400 });

    const owner = asPlain(await Owner.findById(ownerId).lean()) as OwnerLike | null;
    if (!owner) throw Object.assign(new Error("Owner not found."), { status: 404 });
    if (body.reportKey === "1099" && body.current1099 && isPrimaryAdmin(user) && !eligibleForAnnual1099(owner.name)) {
      throw Object.assign(new Error("This owner is excluded from 1099 reporting."), { status: 400 });
    }

    if (body.reportKey === "statement" && body.month && body.year) {
      const availability = await statementAvailability(ownerId, body.year, body.month);
      if (availability.locked) {
        if (staff) {
          const report = await reportFromFinalWithProgress(availability.statement, owner.name);
          return ok({ report: { ...report, html: stripReportEditControls(report.html) } });
        }
        const history = await statementHistory(ownerId, body.year, body.month);
        return ok({
          report: await reportFromFinalWithProgress(availability.statement, owner.name),
          locked: true,
          previouslySent: true,
          shareId: availability.statement.shareId,
          lockedAt: availability.statement.lockedAt,
          recurring: availability.statement.recurring,
          history
        });
      }
      if (availability.previouslySent && !staff) {
        const rows = await loadOwnerRows(owner, { startDate: period.startDate, endDate: period.endDate, property: body.property });
        const expenses = asPlain(await Expense.find({ ownerId }).lean()) as ExpenseLike[];
        const properties = asPlain(await Property.find().lean()) as PropertyLike[];
        const lockedMonths = await listFinalMonths(ownerId, body.year);
        const report = buildOwnerReport(owner, rows, expenses, settings, { ...body, hideZeroReservations: true, readOnly: false, lockedMonths, showAccommodationProgress: true, statementYearOverview: "admin" }, properties);
        const history = await statementHistory(ownerId, body.year, body.month);
        return ok({
          report,
          locked: false,
          previouslySent: true,
          sentShareId: availability.sentShareId,
          sentAt: availability.sentAt,
          shareId: "",
          recurring: [],
          history
        });
      }
    }

    const rows = await loadOwnerRows(owner, { startDate: period.startDate, endDate: period.endDate, property: body.property });
    const expenses = asPlain(await Expense.find({ ownerId }).lean()) as ExpenseLike[];
    if (body.reportKey === "gri" && !staff) {
      const existing = asPlain(await Property.find().lean()) as PropertyLike[];
      const updates = propertyAddressBackfills(owner.properties || [], existing, rows);
      if (updates.length) await Property.bulkWrite(updates);
    }
    const properties = asPlain(await Property.find().lean()) as PropertyLike[];
    const current1099 = body.current1099 && (staff || isPrimaryAdmin(user));
    const lockedMonths = body.reportKey === "1099" || body.reportKey === "statement"
      ? await listFinalMonths(ownerId, body.year || new Date().getUTCFullYear())
      : undefined;
    const annualAch = current1099 && !staff
      ? (await loadAnnualAchEntries(body.year || new Date().getUTCFullYear(), [{ ...owner, _id: ownerId }]))[ownerId] : undefined;
    const report = buildOwnerReport(owner, rows, expenses, settings, { ...body, ...(body.reportKey === "statement" ? { hideZeroReservations: true } : {}), current1099, readOnly: staff, lockedMonths, showAccommodationProgress: body.reportKey === "statement",
      statementYearOverview: body.reportKey === "statement" ? "admin" : undefined,
      annualRecipientCopy: ownerCopy || body.publishAnnual || req.nextUrl.searchParams.get("format") === "pdf",
      annualAchEntries: annualAch,
      annualAchWaiver: current1099 ? body.achWaivers?.[ownerId] : undefined,
      annualOwnerTaxId: includeAnnualEin ? annualTaxId({
        ...owner, ...(await Owner.findById(ownerId).select("+w9TinType +w9TinEncrypted").lean())
      }) : null,
      tenNinetyNineBasis: normalizeBasis(settings.tenNinetyNineBasis) }, properties);
    if (staff && !current1099) return ok({ report: { ...report, html: stripReportEditControls(report.html) } });
    if (body.publishAnnual) {
      const html = ownerAnnualReportHtml(report.html, false, false);
      if (!html) throw new Error("Could not prepare the net annual report.");
      await saveAnnualDocument(ownerId, body.year!, "summary", await renderPdf(html, report.title, false, req.nextUrl.origin), html);
      return ok({ saved: true }, { headers: { "Cache-Control": "no-store" } });
    }
    if (body.reportKey === "1099" && current1099) {
      if (req.nextUrl.searchParams.get("format") !== "pdf") Object.assign(report.summary, await historicalLandscaping(owner, ownerId, body.year || new Date().getUTCFullYear()));
      if (ownerCopy) {
        const html = ownerAnnualReportHtml(report.html, false, false);
        if (!html) throw new Error("Could not prepare the owner copy.");
        return await annualReviewResponse(req, { ...report, html });
      }
      return await annualReviewResponse(req, Object.assign(report, { achLedger: annualAch ?? [] }));
    }
    if (body.reportKey === "statement" && body.month) {
      return ok({ report, locked: false, previouslySent: false, shareId: "", recurring: [], history: [] });
    }
    return ok({ report });
  } catch (error) {
    if (error instanceof OwnerW9Error) {
      return ok({ code: "OWNER_W9_UNAVAILABLE", error: error.message }, { status: 500, headers: { "Cache-Control": "no-store" } });
    }
    return fail(error);
  }
}
