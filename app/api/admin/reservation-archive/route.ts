import { NextRequest } from "next/server";
import { z } from "zod";
import { assertAdmin } from "@/lib/auth";
import { connectDb } from "@/lib/db";
import { Owner } from "@/lib/models";
import { getGuestyReservations } from "@/lib/guesty";
import { asPlain, fail, ok } from "@/lib/http";
import { preserveExistingReservationHistory, readReservationArchive } from "@/lib/reservation-archive";
import { ownerReportReservationQuery } from "@/lib/reporting/reservation-query";
import { sameProperty } from "@/lib/reporting/report-options";
import type { OwnerLike } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;
const yearSchema = z.coerce.number().int().min(2020).max(2100);
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const escape = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
async function eran() {
  await connectDb();
  const owner = asPlain(await Owner.findOne({ name: /^ERAN MARON$/i }).lean()) as OwnerLike | null;
  if (!owner) throw Object.assign(new Error("Eran's owner record was not found."), { status: 404 });
  return owner;
}

export async function GET(req: NextRequest) {
  try {
    assertAdmin(req);
    const year = yearSchema.parse(req.nextUrl.searchParams.get("year") || 2026);
    const owner = await eran(), records = await readReservationArchive(String(owner._id || owner.id));
    const matches = records.filter(record => sameProperty(record.snapshot.payload.property, "NMB - 400A") && record.snapshot.payload.checkIn.startsWith(`${year}-`));
    const result = { owner: owner.name, property: "NMB - 400A", year, archivedReservations: matches.length,
      reservations: matches.map(record => ({ reservationId: record.reservationId, confirmationCode: record.snapshot.payload.confirmationCode,
        guest: record.snapshot.payload.guestName, checkIn: record.snapshot.payload.checkIn, checkOut: record.snapshot.payload.checkOut,
        status: record.snapshot.payload.status, totalPayout: record.snapshot.payload.totalPayout, source: record.snapshot.source,
        observedAt: record.snapshot.observedAt, firstSavedAt: record.firstSavedAt, lastSavedAt: record.lastSavedAt })) };
    if (req.nextUrl.searchParams.get("format") === "json") return ok(result, { headers });
    return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>400A Reservation Archive</title><style>body{font:16px system-ui;margin:24px;max-width:1100px;color:#172b26}h1{font-size:26px}button{font:inherit;padding:12px 18px;cursor:pointer}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f1f5f3;padding:16px;border:1px solid #cbd5cf;border-radius:4px}</style><h1>Old 400A: ${year} Archive</h1><p>${matches.length} reservation records retained. 400ANEW is separate.</p><form method="post"><input type="hidden" name="year" value="${year}"><input type="hidden" name="action" value="capture"><button type="submit">Back up current Guesty data</button></form><p>This saves Guesty data and existing reservation snapshots on the server. It does not delete a listing, restore a canceled booking, submit a statement or alter saved edits.</p><pre>${escape(JSON.stringify(result, null, 2))}</pre></html>`, { headers: { ...headers, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'" } });
  } catch (error) { return fail(error); }
}

export async function POST(req: NextRequest) {
  try {
    assertAdmin(req);
    if (req.headers.get("sec-fetch-site") === "cross-site" || (req.headers.get("origin") && req.headers.get("origin") !== req.nextUrl.origin)) {
      return ok({ error: "Run this backup from the Reports archive page." }, { status: 403, headers });
    }
    const json = req.headers.get("content-type")?.startsWith("application/json");
    const input = json ? await req.json() : Object.fromEntries(await req.formData());
    const { year } = z.object({ action: z.literal("capture"), year: yearSchema }).strict().parse(input);
    const owner = await eran(), ownerId = String(owner._id || owner.id);
    await preserveExistingReservationHistory(ownerId);
    await getGuestyReservations(owner, { ...ownerReportReservationQuery(year), refresh: true });
    if (json) return ok({ saved: true, property: "NMB - 400A", year }, { headers });
    return new Response(null, { status: 303, headers: { ...headers, Location: `/api/admin/reservation-archive?year=${year}` } });
  } catch (error) { return fail(error); }
}
