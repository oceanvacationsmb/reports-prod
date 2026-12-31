import { greetOwner } from "@/lib/report-email";
import { deliveryMime, liveDeliveryEnabled } from "@/lib/statement-email";
import { sharedReportHtml } from "@/lib/shared-report-visibility";
import { connectDb } from "@/lib/db";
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
import { gmailAccessToken, gmailConfigured, sendStatementMime, validStatementEmail } from "@/lib/gmail-statement-delivery";
import { randomUUID } from "node:crypto";
import { send } from "@vercel/queue";
import { queueDelay } from "./statement-time";
type Status = "Scheduled" | "Not Sent" | "Sending" | "Sent" | "Failed" | "Needs verification";
type Attempt = { status: Status; at: Date; by: string; to: string; messageId?: string; error?: string };
type Delivery = { job?: Job; _id: string; year: number; month: number; ownerId: string; version: number; status: Status; sentAt?: Date; attempts: Attempt[] };
type Template = { subject: string; message: string };
type Job = { key: string; at: Date; email: string; actor: string; digest: string; template: Template; previous: "Failed" | "Not Sent" };

export async function collections() {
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

export function deliveryOrigin() {
  const url = URL.canParse(process.env.APP_URL || "") ? new URL(process.env.APP_URL!) : null;
  if (!url || url.protocol !== "https:" || url.username || url.password || /^(?:localhost|127\.|\[)/i.test(url.hostname)) {
    throw Object.assign(new Error("Set APP_URL to the public HTTPS portal before sending statement links."), { status: 503 });
  }
  return url.origin;
}

export async function saveDeliveryLink(ownerId: string, report: Awaited<ReturnType<typeof statementForDelivery>>, html: string, origin: string) {
  if (report.shareId) {
    const saved = await SavedReport.findOne({ shareId: report.shareId, ownerId, reportKey: "statement" }).lean();
    if (saved && stripReportEditControls(saved.htmlSnapshot) === html) return `${origin}/share/${report.shareId}`;
  }
  const shareId = makeShareId();
  await SavedReport.create({ ownerId, reportKey: "statement", reportTitle: report.title, periodLabel: report.periodLabel, htmlSnapshot: html, shareId });
  return `${origin}/share/${shareId}`;
}

export async function reviewCopy(ownerId: string, year: number, month: number) {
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

export async function composeStatement(body: { template: Template; year: number; month: number },
  recipient: { name: string; email: string; greetingName?: string }, copy: { ownerHtml: string; report: { title: string } },
  shareUrl: string, test: boolean) {
  const shareId = shareUrl.slice(shareUrl.lastIndexOf("/") + 1);
  const pdf = await renderPdf(prepareSharedReportHtml(copy.ownerHtml, shareId), copy.report.title, false, new URL(shareUrl).origin);
  return deliveryMime(fill(body.template, recipient.name, body.year, body.month, recipient.greetingName), shareUrl, pdf,
    `statement-${body.year}-${body.month}.pdf`, test ? { test: true } : { test: false, email: recipient.email });
}


type Period = { year: number; month: number };
type Selected = { ownerId: string; version: number; digest: string; email: string };
export async function dispatch(body: Period & Omit<Selected, "email"> & { template: Template; resend: boolean }, actor: string, job?: Job) {
    const { deliveries } = await collections();
    if (!liveDeliveryEnabled()) throw Object.assign(new Error("Owner sending is disabled in this environment."), { status: 403 });
    const origin = deliveryOrigin();

    const recipient = (await batchRecipientPreview()).find((entry) => entry.ownerId === body.ownerId);
    if (!recipient || !validStatementEmail(recipient.email)) throw Object.assign(new Error("Owner email address is missing or invalid."), { status: 400 });
    if (job && recipient.email !== job.email) throw new Error("Recipient changed.");
    const { ownerId, year, month } = body;
    const past = await LockedStatement.exists({ ownerId, year, month });
    const _id = `${year}-${month}-${ownerId}`;
    const record = await deliveries.findOne({ _id });
    if (job ? record?.status !== "Scheduled" || record.job?.key !== job.key : record?.status === "Scheduled")
      throw Object.assign(new Error("Schedule changed. Refresh email history."), { status: 409 });
    if (record?.status === "Sending" || record?.status === "Needs verification" ||
      (((record?.status === "Sent" || record?.sentAt || (past && !record)) && !body.resend)) ||
      (record?.version || 0) !== body.version) {
      throw Object.assign(new Error("Delivery changed or may already have been sent. Refresh the email history."), { status: 409 });
    }

    const { report, ownerHtml, digest } = await reviewCopy(ownerId, year, month);
    if (body.digest !== digest) throw Object.assign(new Error("Statement changed. Review again before sending."), { status: 409 });
    const token = await gmailAccessToken();
    const version = body.version + 1;
    try {
      const claimed = await deliveries.updateOne(
        { _id, version: body.version },
        { $set: { ownerId, year, month, version, status: "Sending" }, $unset: { job: "" }, $setOnInsert: { attempts: [] } },
        { upsert: body.version === 0 }
      );
      if (!claimed.matchedCount && !claimed.upsertedCount) throw Object.assign(new Error("This delivery was already claimed."), { status: 409 });
    } catch (error) {
      if ((error as { code?: number }).code === 11000) throw Object.assign(new Error("This delivery was already claimed."), { status: 409 });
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
      $push: { attempts: { status, at, by: actor, to: recipient.email, messageId, error } }
    });
    return { status, error };
}

function conflict(message: string): never {
  throw Object.assign(new Error(message), { status: 409 });
}

// Only an opaque key goes to the queue. A callback cannot supply recipients or content.
async function enqueue(key: string, at: Date) {
  await send("owner-statements", { key }, { delaySeconds: queueDelay(at), retentionSeconds: 604800 });
}

export async function scheduleBatch(body: Period & { selected: Selected[]; template: Template; at: string }, actor: string) {
  if (!liveDeliveryEnabled() || !gmailConfigured() || process.env.VERCEL_ENV !== "production")
    conflict("Scheduling is available only on the live site with Gmail enabled.");
  deliveryOrigin();
  const { year, month, selected, template } = body;
  const at = new Date(body.at);
  if (!(at.getTime() > Date.now() + 30000)) conflict("Choose a later time to allow for statement checks.");
  const ids = selected.map(row => row.ownerId);
  if (new Set(ids).size !== ids.length) conflict("Select each owner only once.");
  const { deliveries } = await collections();
  const [owners, records, prior] = await Promise.all([
    batchRecipientPreview(), deliveries.find({ year, month }).toArray(),
    LockedStatement.find({ year, month, ownerId: { $in: ids } }).select("ownerId").lean()
  ]);
  const plans = selected.map(({ ownerId, version, digest, email }) => {
    const current = records.find(row => row.ownerId === ownerId);
    if (!validStatementEmail(email) || owners.find(row => row.ownerId === ownerId)?.email !== email ||
        (current?.version ?? 0) !== version || current?.sentAt ||
        (current && current.status !== "Failed" && current.status !== "Not Sent") ||
        prior.some((row: { ownerId: unknown }) => String(row.ownerId) === ownerId))
      conflict("Recipients or delivery status changed. Refresh and select owners again.");
    const job: Job = { key: randomUUID(), at, actor, email, digest, template, previous: current?.status === "Failed" ? "Failed" : "Not Sent" };
    return { _id: `${year}-${month}-${ownerId}`, ownerId, version, job };
  });

  // Queue first. Without a committed matching job, callbacks are harmless.
  await Promise.all(plans.map(plan => enqueue(plan.job.key, at))).catch(() =>
    conflict("Could not reach the scheduling service. No emails were scheduled."));
  const mongo = await connectDb();
  const session = await mongo.startSession();
  try {
    await session.withTransaction(async () => {
      if (at.getTime() < Date.now() + 10000) conflict("Choose a later delivery time.");
      for (const { _id, ownerId, version, job } of plans) {
        const result = await deliveries.updateOne({ _id, version }, {
          $set: { ownerId, year, month, status: "Scheduled", job, version: version + 1 },
          $setOnInsert: { attempts: [] }
        }, { session, upsert: version === 0 });
        if (!result.matchedCount && !result.upsertedCount) conflict("Delivery changed. Refresh email history.");
      }
    });
  } finally { await session.endSession(); }
  return { scheduled: plans.length };
}

export async function cancelJob({ year, month, ownerId, version }: Period & { ownerId: string; version: number }) {
  const { deliveries } = await collections();
  const filter = { _id: `${year}-${month}-${ownerId}`, version, status: "Scheduled" as const };
  const record = await deliveries.findOne(filter);
  if (!record?.job) conflict("Schedule changed. Check email history.");
  const result = await deliveries.updateOne(filter, {
    $set: { status: record.job.previous }, $unset: { job: "" }, $inc: { version: 1 }
  });
  if (!result.matchedCount) conflict("Delivery already started or changed. Refresh email history.");
  return { cancelled: true };
}

export async function runScheduled(key: string) {
  if (process.env.VERCEL_ENV !== "production") return;
  const { deliveries } = await collections();
  const record = await deliveries.findOne({ status: "Scheduled", "job.key": key });
  if (!record?.job) return;
  const { _id, year, month, ownerId, version, job } = record;
  if (job.at.getTime() > Date.now()) return enqueue(key, job.at);
  try {
    if (await LockedStatement.exists({ ownerId, year, month })) conflict("Statement was locked.");
    await dispatch({ year, month, ownerId, version, digest: job.digest, template: job.template, resend: false }, job.actor, job);
  } catch {
    // Never overwrite an in-flight, cancelled or completed delivery, even after a timeout.
    await deliveries.updateOne({ _id, status: "Scheduled", version, "job.key": key }, {
      $set: { status: "Failed" }, $unset: { job: "" }, $inc: { version: 1 },
      $push: { attempts: { by: job.actor, to: job.email, status: "Failed", at: new Date(),
        error: "Scheduled email held. Review the statement, recipient and Gmail connection before retrying." } }
    });
  }
}
