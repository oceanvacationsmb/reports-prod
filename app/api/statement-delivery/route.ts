import { liveDeliveryEnabled } from "@/lib/statement-email";
import { connectDb } from "@/lib/db";
import { batchRecipientPreview } from "@/lib/owner-batch-server";
import { LockedStatement } from "@/lib/models";
import { renderPdf } from "@/lib/reporting/render-pdf";
import { prepareSharedReportHtml } from "@/lib/reporting/sanitize";
import { makeShareId } from "@/lib/reporting/reports";
import { greetOwner } from "@/lib/report-email";
import { createStatementDraft, gmailAccessToken, gmailConfigured, sendStatementMime, statementMime, statementSender, validStatementEmail } from "@/lib/gmail-statement-delivery";
import { collections, reviewCopy, composeStatement, saveDeliveryLink, deliveryOrigin, dispatch, scheduleBatch, cancelJob } from "@/lib/statement-dispatch";
import { NextRequest } from "next/server";
import { z } from "zod";
import { assertAdmin } from "@/lib/auth";
import { fail, ok } from "@/lib/http";
export const runtime = "nodejs";

const period = z.object({ year: z.coerce.number().int().min(2000).max(2100), month: z.coerce.number().int().min(1).max(12) });
const templateSchema = z.object({ subject: z.string().trim().min(1).max(160), message: z.string().trim().min(1).max(5000) });
const requestSchema = z.discriminatedUnion("action", [
  period.extend({ action: z.literal("schedule"), at: z.string().datetime(), template: templateSchema,
    selected: z.array(z.object({ ownerId: z.string().regex(/^[a-f\d]{24}$/i), version: z.number().int().nonnegative(), digest: z.string().length(64), email: z.string().email() })).min(1) }),
  period.extend({ action: z.literal("cancel"), ownerId: z.string().regex(/^[a-f\d]{24}$/i), version: z.number().int().nonnegative() }),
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
          ...recipient, scheduledAt: record?.job?.at, version: record?.version || 0, previouslyPrepared,
          status: !validStatementEmail(recipient.email) ? "Missing Email Address" : record?.status || (previouslyPrepared ? "Previously prepared" : "Not Sent"),
          sentAt: record?.sentAt, attempts: record?.attempts || []
        };
      })
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return fail(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = assertAdmin(req);
    const body = requestSchema.parse(await req.json());
    if (body.action === "schedule") return ok(await scheduleBatch(body, user.email));
    if (body.action === "cancel") return ok(await cancelJob(body));
    const { templates } = await collections();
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
    return ok(await dispatch(body, user.email));
  } catch (error) {
    return fail(error);
  }
}
