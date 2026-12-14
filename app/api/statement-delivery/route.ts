import { greetOwner } from "@/lib/report-email";
import { deliveryMime, liveDeliveryEnabled } from "@/lib/statement-email";
import { sharedReportHtml } from "@/lib/shared-report-visibility";
import { NextRequest } from "next/server";
import { z } from "zod";
import { assertAdmin } from "@/lib/auth";
import { connectDb } from "@/lib/db";
import { fail, ok } from "@/lib/http";
import { batchRecipientPreview } from "@/lib/owner-batch-server";
import { createHash } from "node:crypto";
import { loadAnnualAchEntries } from "@/lib/server-annual-ach";
import { checkStatementCopy } from "@/lib/reporting/statement-review";
import { LockedStatement, Owner, SavedReport } from "@/lib/models";
import { statementForDelivery } from "@/lib/locked-statement-store";
import { nextTransferDate } from "@/lib/owner-batch";
import { renderPdf } from "@/lib/reporting/render-pdf";
import { prepareSharedReportHtml, stripReportEditControls } from "@/lib/reporting/sanitize";
import { makeShareId } from "@/lib/reporting/reports";
import { createStatementDraft, gmailAccessToken, gmailConfigured, sendStatementMime, statementMime, statementSender, validStatementEmail } from "@/lib/gmail-statement-delivery";

export const runtime = "nodejs";

const period = z.object({ year: z.coerce.number().int().min(2000).max(2100), month: z.coerce.number().int().min(1).max(12) });
const templateSchema = z.object({ subject: z.string().trim().min(1).max(160), message: z.string().trim().min(1).max(5000) });
const requestSchema = z.discriminatedUnion("action", [
  period.extend({ action: z.literal("review"), ownerId: z.string().regex(/^[a-f\d]{24}$/i) }),
  period.extend({ action: z.literal("send"), digest: z.string().length(64), ownerId: z.string().regex(/^[a-f\d]{24}$/i), version: z.number().int().nonnegative(), resend: z.boolean(), template: templateSchema }),
  period.extend({ action: z.literal("draft"), ownerId: z.string().regex(/^[a-f\d]{24}$/i), template: templateSchema }),
  period.extend({ action: z.literal("test"), ownerId: z.string().regex(/^[a-f\d]{24}$/i), template: templateSchema }).strict(),
  z.object({ action: z.literal("template"), template: templateSchema })
]);
const defaultTemplate = {
  subject: "Your Ocean Vacations Statement is Ready",
  message: "Hi {firstName},\n\nHere is your statement for {period}.\nThe transfer will be processed on {transferDate}.\n\nThank you,\nOcean Vacations."
};
type Status = "Sending" | "Sent" | "Failed" | "Needs verification";
type Attempt = { status: Status; at: Date; by: string; to: string; messageId?: string; error?: string };
type Delivery = { _id: string; year: number; month: number; ownerId: string; version: number; status: Status; sentAt?: Date; attempts: Attempt[] };
type Template = z.infer<typeof templateSchema>;

async function collections() {
  const mongo = await connectDb();
  const db = mongo.connection.db!;
  return {
    deliveries: db.collection<Delivery>("statementEmailDeliveries"),
    templates: db.collection<Template & { _id: string }>("statementEmailTemplates")
  };
}

function label(year: number, month: number) {
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, 1)));
}

function fill(template: Template, owner: string, year: number, month: number, greetingName?: string) {
  const values: Record<string, string> = { owner, period: label(year, month), transferDate: nextTransferDate(year, month) };
  const replace = (value: string) => value.replace(/\{(owner|period|transferDate)\}/g, (_, key) => values[key]);
  return { subject: replace(template.subject), message: replace(greetOwner(template.message, owner, greetingName)) };
}

function deliveryOrigin() {
  const url = URL.canParse(process.env.APP_URL || "") ? new URL(process.env.APP_URL!) : null;
  if (!url || url.protocol !== "https:" || url.username || url.password || /^(?:localhost|127\.|\[)/i.test(url.hostname)) {
    throw Object.assign(new Error("Set APP_URL to the public HTTPS portal before sending statement links."), { status: 503 });
  }
  return url.origin;
}

async function saveDeliveryLink(ownerId: string, report: Awaited<ReturnType<typeof statementForDelivery>>, html: string, origin: string) {
  if (report.shareId) {
    const saved = await SavedReport.findOne({ shareId: report.shareId, ownerId, reportKey: "statement" }).lean();
    if (saved && stripReportEditControls(saved.htmlSnapshot) === html) return `${origin}/share/${report.shareId}`;
  }
  const shareId = makeShareId();
  await SavedReport.create({ ownerId, reportKey: "statement", reportTitle: report.title, periodLabel: report.periodLabel, htmlSnapshot: html, shareId });
  return `${origin}/share/${shareId}`;
}

export async function GET(req: NextRequest) {
  try {
    assertAdmin(req);
    const { year, month } = period.parse(Object.fromEntries(req.nextUrl.searchParams));
    const { deliveries, templates } = await collections();
    const [recipients, records, prior, savedTemplate] = await Promise.all([
      batchRecipientPreview(), deliveries.find({ year, month }).toArray(),
      LockedStatement.find({ year, month }).select("ownerId lockedAt").lean() as Promise<Array<{ ownerId: unknown; lockedAt?: Date }>>,
      templates.findOne({ _id: "monthly" })
    ]);
    const byOwner = new Map(records.map((record) => [record.ownerId, record]));
    const legacy = new Map(prior.map((record) => [String(record.ownerId), record.lockedAt]));
    return ok({
      configured: gmailConfigured(), testInbox: statementSender, live: liveDeliveryEnabled(),
      template: savedTemplate ? { subject: savedTemplate.subject, message: savedTemplate.message } : defaultTemplate,
      recipients: recipients.map((recipient) => {
        const record = byOwner.get(recipient.ownerId);
        const previouslyPrepared = legacy.has(recipient.ownerId);
        return {
          ...recipient, version: record?.version || 0, previouslyPrepared,
          status: !validStatementEmail(recipient.email) ? "Missing Email Address" : record?.status || (previouslyPrepared ? "Previously prepared" : "Not Sent"),
          sentAt: record?.sentAt, attempts: record?.attempts || []
        };
      })
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return fail(error);
  }
}

async function reviewCopy(ownerId: string, year: number, month: number) {
  const owner = await Owner.findById(ownerId).select("name type properties w9LegalName w9BusinessName").lean() as
    { name: string; type: string; properties: string[] } | null;
  if (!owner) throw new Error("Owner not found.");
  const report = await statementForDelivery(ownerId, year, month);
  const ownerHtml = await sharedReportHtml(stripReportEditControls(report.html), "statement", false, ownerId);
  if (!ownerHtml) throw new Error("Could not prepare the owner statement.");
  const bank = await loadAnnualAchEntries(year, [{ ...owner, _id: ownerId }]);
  const issue = checkStatementCopy(ownerHtml, report.summary, owner.type === "draft", bank[ownerId] || [], year, month);
  if (issue) throw Object.assign(new Error(owner.name + " - " + issue), { status: 409 });
  const digest = createHash("sha256").update(JSON.stringify([ownerId, year, month, report.shareId, ownerHtml])).digest("hex");
  return { report, ownerHtml, digest };
}

async function composeStatement(body: { template: Template; year: number; month: number },
  recipient: { name: string; email: string; greetingName?: string }, copy: { ownerHtml: string; report: { title: string } },
  shareUrl: string, test: boolean) {
  const shareId = shareUrl.slice(shareUrl.lastIndexOf("/") + 1);
  const pdf = await renderPdf(prepareSharedReportHtml(copy.ownerHtml, shareId), copy.report.title, false, new URL(shareUrl).origin);
  return deliveryMime(fill(body.template, recipient.name, body.year, body.month, recipient.greetingName), shareUrl, pdf,
    `statement-${body.year}-${body.month}.pdf`, test ? { test: true } : { test: false, email: recipient.email });
}

export async function POST(req: NextRequest) {
  try {
    const user = assertAdmin(req);
    const body = requestSchema.parse(await req.json());
    const { deliveries, templates } = await collections();
    if (body.action === "template") {
      await templates.updateOne({ _id: "monthly" }, { $set: body.template }, { upsert: true });
      return ok({ saved: true });
    }
    if (body.action === "test") {
      const { ownerId, year, month } = body;
      const recipient = (await batchRecipientPreview()).find(entry => entry.ownerId === ownerId);
      if (!recipient) throw Object.assign(new Error("Select a current statement owner."), { status: 400 });
      const copy = await reviewCopy(ownerId, year, month);
      const origin = process.env.VERCEL_ENV === "preview" && process.env.VERCEL_URL
        ? new URL("https://" + process.env.VERCEL_URL).origin : deliveryOrigin();
      const shareId = "test-" + makeShareId();
      const mime = await composeStatement(body, recipient, copy, origin + "/share/" + shareId, true);
      const token = await gmailAccessToken();
      const tests = (await connectDb()).connection.db!.collection("statementTestLinks");
      await tests.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
      await tests.insertOne({ shareId, ownerId, html: copy.ownerHtml, expiresAt: new Date(Date.now() + 86400000) });
      const result = await sendStatementMime(token, mime).catch(() => {
        throw Object.assign(new Error("Delivery uncertain. Check the company inbox before retrying."), { status: 502 });
      });
      if (result.error) {
        await tests.deleteOne({ shareId });
        throw Object.assign(new Error(result.error), { status: 502 });
      }
      return ok({ sent: true, to: statementSender });
    }
    if (body.action === "review") {
      const { digest } = await reviewCopy(body.ownerId, body.year, body.month);
      return ok({ digest });
    }
    if (body.action === "draft") {
      const recipient = (await batchRecipientPreview()).find((entry) => entry.ownerId === body.ownerId);
      if (!recipient || !validStatementEmail(recipient.email)) throw Object.assign(new Error("Owner email address is missing or invalid."), { status: 400 });
      const origin = deliveryOrigin();
      const { report, ownerHtml } = await reviewCopy(body.ownerId, body.year, body.month);
      const shareUrl = await saveDeliveryLink(body.ownerId, report, ownerHtml, origin);
      const shareId = shareUrl.slice(shareUrl.lastIndexOf("/") + 1);
      const pdf = await renderPdf(prepareSharedReportHtml(ownerHtml, shareId), report.title, false, origin);
      await createStatementDraft(statementMime({ ...body.template, message: `${greetOwner(body.template.message, recipient.name, recipient.greetingName)}\n\nView statement online: ${shareUrl}`,
        to: recipient.email, pdf, filename: `statement-${body.year}-${body.month}.pdf` }));
      return ok({ draftCreated: true });
    }
    if (!liveDeliveryEnabled()) return fail(Object.assign(new Error("Owner sending is disabled in this environment."), { status: 403 }));
    const origin = deliveryOrigin();

    const recipient = (await batchRecipientPreview()).find((entry) => entry.ownerId === body.ownerId);
    if (!recipient || !validStatementEmail(recipient.email)) return fail(Object.assign(new Error("Owner email address is missing or invalid."), { status: 400 }));
    const { ownerId, year, month } = body;
    const past = await LockedStatement.exists({ ownerId, year, month });
    const _id = `${year}-${month}-${ownerId}`;
    const record = await deliveries.findOne({ _id });
    if (record?.status === "Sending" || record?.status === "Needs verification" ||
      (((record?.status === "Sent" || record?.sentAt || (past && !record)) && !body.resend)) ||
      (record?.version || 0) !== body.version) {
      return fail(Object.assign(new Error("Delivery changed or may already have been sent. Refresh the email history."), { status: 409 }));
    }

    const { report, ownerHtml, digest } = await reviewCopy(ownerId, year, month);
    if (body.digest !== digest) throw Object.assign(new Error("Statement changed. Review again before sending."), { status: 409 });
    const token = await gmailAccessToken();
    const version = body.version + 1;
    try {
      const claimed = await deliveries.updateOne(
        { _id, version: body.version },
        { $set: { ownerId, year, month, version, status: "Sending" }, $setOnInsert: { attempts: [] } },
        { upsert: body.version === 0 }
      );
      if (!claimed.matchedCount && !claimed.upsertedCount) return fail(Object.assign(new Error("This delivery was already claimed."), { status: 409 }));
    } catch (error) {
      if ((error as { code?: number }).code === 11000) return fail(Object.assign(new Error("This delivery was already claimed."), { status: 409 }));
      throw error;
    }
    let status: Status = "Failed";
    let error: string | undefined;
    let messageId: string | undefined;
    try {
      const shareUrl = await saveDeliveryLink(ownerId, report, ownerHtml, origin);
      const mime = await composeStatement(body, recipient, { report, ownerHtml }, shareUrl, false);
      status = "Needs verification";
      const result = await sendStatementMime(token, mime);
      status = result.error ? "Failed" : "Sent";
      error = result.error;
      messageId = result.messageId;
    } catch {
      error = status === "Needs verification" ? "Check Gmail Sent before attempting another delivery." : "The statement PDF could not be prepared.";
    }
    const at = new Date();
    await deliveries.updateOne({ _id, version }, {
      $set: { status, ...(status === "Sent" ? { sentAt: at } : {}) },
      $push: { attempts: { status, at, by: user.email, to: recipient.email, messageId, error } }
    });
    return ok({ status, error });
  } catch (error) {
    return fail(error);
  }
}
