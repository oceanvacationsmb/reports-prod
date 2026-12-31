import { NextRequest } from "next/server";
import { z } from "zod";
import { assertAdmin } from "@/lib/auth";
import { connectDb } from "@/lib/db";
import { GuestyCache, LockedStatement, Owner, ReservationOverride, SavedReport, StatementSnapshot } from "@/lib/models";
import { apiKeyFromGuestyUrl, guestyCacheKey } from "@/lib/guesty";
import { asPlain, fail, ok } from "@/lib/http";
import { getSettings } from "@/lib/settings";
import { normalizeGuestyPayload } from "@/lib/reporting/normalize";
import { ownerReportReservationQuery } from "@/lib/reporting/reservation-query";
import { traceReservations, type TraceOverride } from "@/lib/reporting/reservation-trace";
import type { NormalizedReservation, OwnerLike } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;
const querySchema = z.object({ year: z.coerce.number().int().min(2020).max(2100).default(2026), format: z.enum(["html", "json"]).default("html") });
const escape = (value: unknown): string => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);

// Deliberately read-only: never refresh/delete a cache, restore a booking, or rewrite a statement.
export async function GET(req: NextRequest) {
  try {
    assertAdmin(req);
    const { year, format } = querySchema.parse(Object.fromEntries(req.nextUrl.searchParams));
    await connectDb();
    const owner = asPlain(await Owner.findOne({ name: /^ERAN MARON$/i }).lean()) as OwnerLike | null;
    if (!owner) return ok({ error: "Eran's owner record was not found." }, { status: 404 });
    const ownerId = String(owner._id || owner.id), property = "NMB - 400A", query = ownerReportReservationQuery(year);
    const settings = await getSettings();
    const overrides = asPlain(await ReservationOverride.find({ ownerId }).lean()) as TraceOverride[];
    const cache = await GuestyCache.findOne({ ownerId, cacheKey: guestyCacheKey(query) }).lean();
    const cachedRows = Array.isArray(cache?.payload) ? cache.payload as NormalizedReservation[] : [];
    const sources: Array<{ name: string; error?: string; [key: string]: unknown }> = [{ name: "Stored full-year cache",
      found: Boolean(cache), active: Boolean(cache && new Date(cache.expiresAt).getTime() > Date.now()), createdAt: cache?.createdAt, expiresAt: cache?.expiresAt,
      ...traceReservations(owner, cachedRows, overrides, settings, property, year) }];
    const keys = new Set<string>();
    for (const [name, reportUrl] of [["Current all-properties report (statement reader source)", owner.guestyAllPropertiesUrl || owner.guestyReportUrl], ["Current owner statement report", owner.guestyReportUrl]]) {
      const key = apiKeyFromGuestyUrl(reportUrl);
      if (!key) { sources.push({ name: name!, error: "Report is not configured." }); continue; }
      if (keys.has(key)) { sources.push({ name: name!, sameSourceAsPrevious: true }); continue; }
      keys.add(key);
      const url = new URL("https://report.guesty.com/api/shared-reservations-reports");
      for (const [key, value] of Object.entries({ timezone: "America/New_York", limit: "1000", skip: "0", startDate: query.startDate, endDate: query.endDate })) url.searchParams.set(key, value);
      try {
        const response = await fetch(url, { headers: { Accept: "application/json", authorization: key, "content-type": "application/json" }, cache: "no-store", signal: AbortSignal.timeout(15000) });
        if (!response.ok) { sources.push({ name: name!, error: `Guesty returned HTTP ${response.status}.` }); continue; }
        const payload = await response.json(), rows = normalizeGuestyPayload(payload);
        const total = [payload?.total, payload?.totalCount, payload?.count, payload?.pagination?.total].find(value => typeof value === "number" && value >= rows.length);
        sources.push({ name: name!, ...traceReservations(owner, rows, overrides, settings, property, year), reportedTotal: total,
          possibleTruncation: rows.length >= 1000 || (typeof total === "number" && total > rows.length) });
      } catch { sources.push({ name: name!, error: "Guesty could not be read within the diagnostic timeout." }); }
    }
    const exactProperty = /^NMB\s*-?\s*400A$/i;
    const finals = asPlain(await LockedStatement.find({ ownerId, year }).select("month locked reservationLines propertyFigures").sort({ month: 1 }).lean()) as Array<{ month: number; locked?: boolean; reservationLines?: NormalizedReservation[]; propertyFigures?: Array<{ property: string }> }>;
    const snapshots = asPlain(await StatementSnapshot.find({ ownerId, year }).select("month reservationLines").lean()) as Array<{ month: number; reservationLines?: NormalizedReservation[] }>;
    const saved = asPlain(await SavedReport.find({ ownerId, reportKey: "statement", periodLabel: new RegExp(`\\b${year}\\b`), htmlSnapshot: /400A|Quintin/i }).select("periodLabel createdAt").sort({ createdAt: -1 }).lean());
    const result = { version: "400A-read-only-v1", owner: owner.name, property, year, checkedAt: new Date().toISOString(),
      note: "400ANEW is a different listing. No caches, reservations or statements were changed. Live sources read one page of up to 1000 rows.",
      assignedProperties: owner.properties || [], sources,
      lockedMonths: finals.map(final => ({ month: final.month, locked: final.locked !== false, savedReservationCount: final.reservationLines ? final.reservationLines.filter(row => exactProperty.test(row.property)).length : null,
        has400APropertyFigures: Boolean(final.propertyFigures?.some(row => exactProperty.test(row.property))) })),
      archivedSnapshotMatches: snapshots.map(snapshot => ({ month: snapshot.month, matches: snapshot.reservationLines?.filter(row => exactProperty.test(row.property)).map(row => ({ confirmationCode: row.confirmationCode, guest: row.guestName, checkIn: row.checkIn, checkOut: row.checkOut })) || [] })).filter(row => row.matches.length),
      savedStatementMentions: saved };
    const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
    if (format === "json") return ok(result, { headers });
    const sections = sources.map(source => `<h2>${escape(source.name)}</h2><pre>${escape(JSON.stringify(source, null, 2))}</pre>`).join("");
    return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>400A Reservation Trace</title><style>body{font:16px system-ui;margin:24px;max-width:1100px;color:#172b26;background:#fff}h1{font-size:26px}h2{font-size:20px;margin-top:28px}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f1f5f3;padding:16px;border:1px solid #cbd5cf;border-radius:4px}</style><h1>Eran: 400A Reservation Trace</h1><p>${escape(result.note)}</p>${sections}<h2>Saved statement records</h2><pre>${escape(JSON.stringify({ lockedMonths: result.lockedMonths, archivedSnapshotMatches: result.archivedSnapshotMatches, savedStatementMentions: result.savedStatementMentions }, null, 2))}</pre></html>`,
      { headers: { ...headers, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'" } });
  } catch (error) { return fail(error); }
}
