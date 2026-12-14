import { NextRequest } from "next/server";
import { z } from "zod";
import { assertUser } from "@/lib/auth";
import { connectDb } from "@/lib/db";
import { gmailAccessToken, ownerRequestMime, sendStatementMime } from "@/lib/gmail-statement-delivery";
import { getGuestyReservations } from "@/lib/guesty";
import { asPlain, fail, ok } from "@/lib/http";
import { Owner } from "@/lib/models";
import { nyCalendarToday, overlapsStay, validStayDate, type StayDates } from "@/lib/owner-request-dates";
import { ownerPortalProperties } from "@/lib/reporting/report-options";
import { ownerStayCleaningFee } from "@/lib/reporting/formulas";
import { samePerformanceProperty } from "@/lib/reporting/reports";
import { reservationQueryForPeriod } from "@/lib/reporting/reservation-query";
import type { OwnerLike } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

const requestSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("general"), id: z.string().uuid(), message: z.string().trim().min(1).max(4000) }),
  z.object({ kind: z.literal("stay"), id: z.string().uuid(), property: z.string().trim().min(1).max(200),
    checkIn: z.string().refine(validStayDate), checkOut: z.string().refine(validStayDate),
    agreed: z.literal(true), cleaningFeeCents: z.number().int().nonnegative() })
]);

function problem(message: string, status: number) {
  return Object.assign(new Error(message), { status });
}

async function requestOwner(req: NextRequest) {
  const user = assertUser(req);
  if (user.role !== "owner" || !user.ownerId) throw problem("Owner access required.", 403);
  const db = (await connectDb()).connection.db!;
  const owner = asPlain(await Owner.findById(user.ownerId).lean()) as OwnerLike | null;
  if (!owner || owner.archived) throw problem("This owner account is unavailable.", 403);
  return { owner, user, db };
}

function assignedProperty(owner: OwnerLike, property: string) {
  const assigned = ownerPortalProperties(owner).find((item) => samePerformanceProperty(item, property));
  if (!assigned) throw problem("This property is unavailable for your account.", 404);
  return assigned;
}

async function blockedStays(owner: OwnerLike, property: string, year: number): Promise<StayDates[]> {
  if (!owner.guestyReportUrl && !owner.guestyAllPropertiesUrl) {
    throw problem("Availability is currently unavailable. Please send a general request.", 503);
  }
  // Include reservations that cross into the requested calendar year.
  const batches = await Promise.all([year - 1, year].map((selectedYear) =>
    getGuestyReservations(owner, reservationQueryForPeriod(`${selectedYear}-01-01`, `${selectedYear}-12-31`))));
  return batches.flat().flatMap((row) => {
    const checkIn = row.checkIn.slice(0, 10);
    const checkOut = row.checkOut.slice(0, 10);
    if (!samePerformanceProperty(row.property, property) || /cancel|declin|inquir|expired|superseded/i.test(row.status)
      || !validStayDate(checkIn) || !validStayDate(checkOut) || checkOut <= `${year}-01-01` || checkIn > `${year}-12-31`) return [];
    return [{ checkIn, checkOut }];
  });
}

export async function GET(req: NextRequest) {
  try {
    const { owner } = await requestOwner(req);
    const property = assignedProperty(owner, req.nextUrl.searchParams.get("property") || "");
    const year = Number(req.nextUrl.searchParams.get("year"));
    if (!Number.isInteger(year) || year < 2000 || year > 2200) throw problem("Choose a valid calendar year.", 400);
    return ok({ blocked: await blockedStays(owner, property, year) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return fail(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { owner, user, db } = await requestOwner(req);
    const parsed = requestSchema.safeParse(await req.json());
    if (!parsed.success) throw problem("Complete the required fields before sending your request.", 400);
    const body = parsed.data;
    const mode = process.env.GMAIL_STATEMENT_MODE;
    if (mode !== "live" && mode !== "test") throw problem("Email delivery is currently unavailable.", 503);
    const ledger = db.collection<{ _id: string; ownerId: string; status: "sending" | "sent"; createdAt: Date; messageId?: string; subject?: string; message?: string; ownerName?: string }>("ownerrequestdeliveries");
    const id = `${user.ownerId}:${body.id}`;
    const previous = await ledger.findOne({ _id: id });
    if (previous?.status === "sent") return ok({ sent: true, test: mode === "test" });
    if (previous) throw problem("Delivery for this request is still unconfirmed. Please contact Ocean Vacations before resending.", 409);

    const ownerName = owner.w9LegalName?.trim() || owner.name;
    const ownerEmail = owner.email?.trim() || user.email;
    const subject = body.kind === "stay" ? `Owner Stay Request from ${ownerName}` : "General owner request";
    const lines = [`Owner: ${ownerName}`, `Email: ${ownerEmail}`, ""];
    if (body.kind === "general") {
      lines.push(body.message);
    } else {
      const property = assignedProperty(owner, body.property);
      const nights = (Date.parse(body.checkOut) - Date.parse(body.checkIn)) / 86_400_000;
      if (body.checkIn < nyCalendarToday() || nights < 1 || nights > 366) throw problem("Choose a valid check-in and checkout date.", 400);
      const fee = Math.round(ownerStayCleaningFee(owner, property) * 100);
      if (body.cleaningFeeCents !== fee) throw problem("The cleaning fee changed. Reopen the request to review it.", 409);
      const firstYear = Number(body.checkIn.slice(0, 4));
      const lastYear = Number(body.checkOut.slice(0, 4));
      const blocks = await Promise.all(Array.from({ length: lastYear - firstYear + 1 }, (_, i) => blockedStays(owner, property, firstYear + i)));
      if (overlapsStay(body, blocks.flat())) throw problem("Those dates are no longer available. Choose another date range.", 409);
      lines.push(`Property: ${property}`, `Check-in: ${body.checkIn}`, `Checkout: ${body.checkOut}`,
        `Cleaning fee accepted: ${new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(fee / 100)}`);
    }

    const token = await gmailAccessToken();
    try {
      await ledger.insertOne({ _id: id, ownerId: user.ownerId!, status: "sending", createdAt: new Date() });
    } catch (error) {
      if ((error as { code?: number })?.code !== 11000) throw error;
      if ((await ledger.findOne({ _id: id }))?.status === "sent") return ok({ sent: true, test: mode === "test" });
      throw problem("This request is already being processed.", 409);
    }
    const result = await sendStatementMime(token, ownerRequestMime({
      subject: mode === "test" ? `[TEST] ${subject}` : subject,
      message: lines.join("\n"),
      replyTo: ownerEmail
    }));
    if (result.error) {
      await ledger.deleteOne({ _id: id, status: "sending" });
      throw problem(result.error, 502);
    }
    await ledger.updateOne({ _id: id }, { $set: { status: "sent", messageId: result.messageId, subject, message: lines.join("\n"), ownerName } });
    return ok({ sent: true, test: mode === "test" });
  } catch (error) {
    return fail(error);
  }
}
