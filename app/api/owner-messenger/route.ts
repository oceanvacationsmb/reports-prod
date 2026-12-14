import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { z } from "zod";
import { assertAdmin, assertUser, isPrimaryAdmin } from "@/lib/auth";
import { connectDb } from "@/lib/db";
import { gmailAccessToken, plainMessageMime, sendStatementMime, statementSender, validStatementEmail } from "@/lib/gmail-statement-delivery";
import type { EmailAttachment } from "@/lib/gmail-statement-delivery";
import { fail, ok } from "@/lib/http";
import { Owner } from "@/lib/models";

export const runtime = "nodejs";
export const maxDuration = 60;
const attachmentLimit = 10 * 1024 * 1024;
const attachmentCount = 10;

type Message = {
  _id: string;
  kind: "email" | "announcement";
  ownerId: string;
  subject: string;
  message: string;
  recipientEmail?: string;
  active: boolean;
  createdAt: Date;
  delivered?: number;
  intended?: number;
  test?: boolean;
  attachmentNames?: string[];
};

const identity = z.string().uuid();
const portalRequestId = z.string().regex(/^[a-f0-9]{24}:/i).refine((value) => identity.safeParse(value.slice(25)).success);
const portalInbox = { status: "sent", subject: { $exists: true }, deletedAt: { $exists: false } } as const;
const unreadPortalInbox = { ...portalInbox, readAt: { $exists: false } } as const;
const content = { subject: z.string().trim().min(1).max(180), message: z.string().trim().min(1).max(8000) };
const ownerSelection = z.string().regex(/^(?:[a-f\d]{24})?$/i);
const changes = z.discriminatedUnion("action", [
  z.object({ action: z.literal("announce"), ownerId: ownerSelection, ...content }),
  z.object({ action: z.literal("send"), id: identity, ownerId: ownerSelection, recipientEmail: z.string().email().max(254).optional(), ...content }),
  z.object({ action: z.literal("edit"), id: identity, ownerId: ownerSelection.optional(), ...content }),
  z.object({ action: z.literal("deactivate"), id: identity }),
  z.object({ action: z.literal("reactivate"), id: identity }),
  z.object({ action: z.literal("delete"), id: identity })
]);

const problem = (message: string, status: number) => Object.assign(new Error(message), { status });
async function collections() {
  const db = (await connectDb()).connection.db!;
  return {
    records: db.collection<Message>("ownermessages"),
    requests: db.collection<{
      _id: string;
      status: "sending" | "sent";
      subject?: string;
      message?: string;
      ownerName?: string;
      createdAt: Date;
      readAt?: Date;
      deletedAt?: Date;
    }>("ownerrequestdeliveries"),
    profiles: db.collection<{ ownerName: string; createdAt: Date; dismissed: boolean }>("ownerprofileupdates"),
    notificationStates: db.collection<{ _id: string; scope: string; item: string; seen?: boolean; removed?: boolean }>("portalnotificationstates"),
    dismissals: db.collection<{ _id: string; ownerId: string; announcementId: string }>("ownerannouncementdismissals")
  };
}

async function portalNotifications(user: ReturnType<typeof assertUser>, store: Awaited<ReturnType<typeof collections>>) {
  if (isPrimaryAdmin(user)) {
    const items = await store.requests.find(portalInbox).sort({ createdAt: -1 }).limit(150)
      .project<{ _id: string; subject: string; message: string; ownerName?: string; createdAt: Date }>({ subject: 1, message: 1, ownerName: 1, createdAt: 1 }).toArray();
    const profiles = await store.profiles.find({ dismissed: false }).sort({ createdAt: -1 }).limit(100).toArray();
    return { scope: `admin:${user.id}`, items: [...items, ...profiles.map((profile) => ({
      _id: `profile:${profile._id}`, subject: "Profile updated", message: `${profile.ownerName} updated their profile.`, createdAt: profile.createdAt
    }))].sort((a, b) => +b.createdAt - +a.createdAt).slice(0, 150) };
  }
  const ownerId = user.role === "owner" ? user.ownerId : "";
  if (!ownerId) throw problem("Owner access required.", 403);
  const items = await store.records.find({
    $or: [
      { kind: "announcement", active: true, ownerId: { $in: ["", ownerId] } },
      { kind: "email", ownerId, delivered: { $gt: 0 }, test: { $ne: true }, recipientEmail: { $exists: false } }
    ]
  }).sort({ createdAt: -1 }).limit(150)
    .project<{ _id: string; subject: string; message: string; createdAt: Date }>({ subject: 1, message: 1, createdAt: 1 }).toArray();
  return { scope: `owner:${ownerId}`, items };
}

export async function GET(req: NextRequest) {
  try {
    const user = assertUser(req);
    const store = await collections();
    const { records, requests, dismissals } = store;
    if (req.nextUrl.searchParams.get("notifications") === "1") {
      const { scope, items } = await portalNotifications(user, store);
      const states = new Map((await store.notificationStates.find({ scope, item: { $in: items.map((item) => item._id) } }).toArray())
        .map((state) => [state.item, state]));
      return ok({ items: items.filter((item) => !states.get(item._id)?.removed)
        .map((item) => ({ ...item, seen: Boolean(states.get(item._id)?.seen) })) }, { headers: { "Cache-Control": "no-store" } });
    }
    if (req.nextUrl.searchParams.get("unread") === "1") {
      if (!isPrimaryAdmin(user)) throw problem("Admin access required.", 403);
      const unread = await requests.countDocuments(unreadPortalInbox);
      return ok({ unread }, { headers: { "Cache-Control": "no-store" } });
    }
    if (isPrimaryAdmin(user)) return ok({
      records: await records.find().sort({ createdAt: -1 }).limit(150).toArray(),
      incomingCount: await requests.countDocuments(portalInbox),
      incoming: await requests.find(portalInbox).sort({ readAt: 1, createdAt: -1 }).limit(150)
        .project({ subject: 1, message: 1, ownerName: 1, createdAt: 1, readAt: 1 }).toArray()
    }, { headers: { "Cache-Control": "no-store" } });
    const ownerId = user.role === "owner" ? user.ownerId : "";
    if (!ownerId) throw problem("Owner access required.", 403);
    const hidden = await dismissals.find({ ownerId }).toArray();
    const announcements = await records.find({
      _id: { $nin: hidden.map((item) => item.announcementId) }, kind: "announcement", active: true, ownerId: { $in: ["", ownerId] }
    }).sort({ createdAt: -1 }).limit(50).project({ subject: 1, message: 1 }).toArray();
    return ok({ announcements }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return fail(error); }
}

export async function POST(req: NextRequest) {
  try {
    const user = assertUser(req);
    let raw: unknown;
    let attachments: EmailAttachment[] = [];
    if (req.headers.get("content-type")?.startsWith("multipart/form-data")) {
      assertAdmin(req);
      const size = Number(req.headers.get("content-length"));
      if (!size || size > attachmentLimit + 65536) throw problem("Attachments must total 10 MB or less.", 413);
      const form = await req.formData();
      try {
        raw = JSON.parse(String(form.get("message")));
      } catch {
        throw problem("Invalid email message.", 400);
      }
      if (typeof raw !== "object" || !raw || !("action" in raw) || raw.action !== "send") {
        throw problem("Attachments are available for email only.", 400);
      }
      const files = form.getAll("attachments").filter((item): item is File => typeof item !== "string");
      if (files.length > attachmentCount || files.reduce((sum, file) => sum + file.size, 0) > attachmentLimit) {
        throw problem("Attach up to 10 files totaling 10 MB or less.", 413);
      }
      attachments = await Promise.all(files.map(async (file) => ({
        filename: file.name, contentType: file.type, bytes: new Uint8Array(await file.arrayBuffer())
      })));
    } else {
      raw = await req.json();
    }
    const store = await collections();
    const { records, requests, dismissals } = store;
    const notification = z.object({ action: z.enum(["seeNotifications", "removeNotification", "clearNotifications"]),
      ids: z.array(z.string().max(80)).max(150) }).safeParse(raw);
    if (notification.success) {
      const { scope, items } = await portalNotifications(user, store);
      const requested = new Set(notification.data.ids);
      const targets = items.filter((item) => requested.has(item._id));
      const state = notification.data.action === "seeNotifications" ? { seen: true } : { seen: true, removed: true };
      if (targets.length) await store.notificationStates.bulkWrite(targets.map(({ _id: item }) => ({
        updateOne: { filter: { _id: `${scope}:${item}` }, update: { $set: state, $setOnInsert: { scope, item } }, upsert: true }
      })));
      return ok({ saved: true });
    }
    if (typeof raw === "object" && raw && "action" in raw && (raw.action === "readRequest" || raw.action === "deleteRequest")) {
      assertAdmin(req);
      const id = portalRequestId.safeParse("id" in raw ? raw.id : undefined);
      if (!id.success) throw problem("Invalid owner request.", 400);
      if (raw.action === "deleteRequest") {
        // Keep the delivery receipt so replaying the request cannot send a second email.
        await requests.updateOne({ ...portalInbox, _id: id.data }, {
          $set: { deletedAt: new Date() },
          $unset: { subject: "", message: "", ownerName: "" }
        });
      } else {
        await requests.updateOne({ ...unreadPortalInbox, _id: id.data }, { $set: { readAt: new Date() } });
      }
      const unread = await requests.countDocuments(unreadPortalInbox);
      return ok({ unread }, { headers: { "Cache-Control": "no-store" } });
    }
    if (typeof raw === "object" && raw && "action" in raw && raw.action === "dismiss") {
      const parsedId = identity.safeParse("id" in raw ? raw.id : undefined);
      if (!parsedId.success) throw problem("Invalid announcement.", 400);
      const id = parsedId.data;
      const ownerId = user.role === "owner" ? user.ownerId : "";
      if (!ownerId) throw problem("Owner access required.", 403);
      if (!await records.findOne({ _id: id, kind: "announcement", active: true, ownerId: { $in: ["", ownerId] } })) {
        throw problem("Announcement unavailable.", 404);
      }
      const key = `${ownerId}:${id}`;
      await dismissals.updateOne({ _id: key }, { $setOnInsert: { ownerId, announcementId: id } }, { upsert: true });
      return ok({ saved: true });
    }
    assertAdmin(req);
    const parsed = changes.safeParse(raw);
    if (!parsed.success) throw problem("Complete the required message fields.", 400);
    const action = parsed.data;
    if (action.action === "edit") {
      const current = await records.findOne({ _id: action.id });
      if (!current || (current.kind === "email" && current.delivered === undefined)) throw problem("This record cannot be edited now.", 409);
      const changesAudience = current.kind === "announcement" && action.ownerId !== undefined && action.ownerId !== current.ownerId;
      if (changesAudience && action.ownerId && !await Owner.exists({ _id: action.ownerId, archived: { $ne: true } })) {
        throw problem("Owner unavailable.", 404);
      }
      await records.updateOne({ _id: action.id }, { $set: {
        subject: action.subject, message: action.message,
        ...(changesAudience ? { ownerId: action.ownerId } : {})
      } });
    } else if (action.action === "deactivate") {
      await records.updateOne({ _id: action.id, kind: "announcement" }, { $set: { active: false } });
    } else if (action.action === "reactivate") {
      const inactive = { _id: action.id, kind: "announcement", active: false } as const;
      if (await records.findOne(inactive)) {
        await dismissals.deleteMany({ announcementId: action.id });
        await records.updateOne(inactive, { $set: { active: true } });
      }
    } else if (action.action === "delete") {
      await records.deleteOne({ _id: action.id, $or: [{ kind: "announcement" }, { delivered: { $exists: true } }] });
    } else if (action.action === "announce") {
      if (action.ownerId && !await Owner.exists({ _id: action.ownerId, archived: { $ne: true } })) throw problem("Owner unavailable.", 404);
      await records.insertOne({ _id: randomUUID(), kind: "announcement", ownerId: action.ownerId, subject: action.subject,
        message: action.message, active: true, createdAt: new Date() });
    } else {
      const mode = process.env.GMAIL_STATEMENT_MODE;
      if (mode !== "test" && mode !== "live") throw problem("Email delivery is currently unavailable.", 503);
      const owners = action.recipientEmail ? [] : await Owner.find({
        ...(action.ownerId ? { _id: action.ownerId } : {}), archived: { $ne: true }, name: { $ne: "ALL PROPERTIES" }
      }).select("email").lean() as { email?: string }[];
      const emails = action.recipientEmail ? [action.recipientEmail] : [...new Set(owners.map((item) => item.email?.trim() || "").filter(validStatementEmail))];
      if (!emails.length) throw problem("No recipient has a valid email address.", 400);
      const token = await gmailAccessToken();
      const destinations = mode === "test" ? [statementSender] : emails;
      try {
        await records.insertOne({ _id: action.id, kind: "email", ownerId: action.ownerId, recipientEmail: action.recipientEmail,
          subject: action.subject, message: action.message, active: false, createdAt: new Date(), intended: destinations.length, test: mode === "test", attachmentNames: attachments.map((file) => file.filename) });
      } catch (error) {
        if ((error as { code?: number })?.code !== 11000) throw error;
        throw problem("This email has already been submitted. Check the message history.", 409);
      }
      let delivered = 0;
      try {
        for (const to of destinations) {
          const receipt = await sendStatementMime(token, plainMessageMime({
            to, subject: mode === "test" ? `[TEST] ${action.subject}` : action.subject, message: action.message, attachments
          }));
          if (receipt.error) throw problem(receipt.error, 502);
          delivered++;
        }
      } finally {
        await records.updateOne({ _id: action.id }, { $set: { delivered } });
      }
      return ok({ delivered, test: mode === "test", skipped: Math.max(0, owners.length - emails.length) });
    }
    return ok({ saved: true });
  } catch (error) { return fail(error); }
}
