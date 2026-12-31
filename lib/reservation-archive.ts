import { createHash } from "node:crypto";
import { connectDb } from "@/lib/db";
import { GuestyCache, LockedStatement, StatementSnapshot } from "@/lib/models";
import type { NormalizedReservation } from "@/lib/types";

export type ReservationSnapshot = { payload: NormalizedReservation; hash: string; observedAt: Date; source: string };
export type ReservationArchiveRecord = { _id: string; ownerId: string; reservationId: string; snapshot: ReservationSnapshot; savedAt: Date };
export type ReservationArchiveSink = { save(records: ReservationArchiveRecord[]): Promise<void> };

export function reservationArchiveRecords(ownerId: string, rows: NormalizedReservation[], observedAt: Date, source: string): ReservationArchiveRecord[] {
  if (!ownerId) throw new Error("An owner is required for reservation preservation.");
  if (!Number.isFinite(observedAt.getTime())) throw new Error("A valid observation date is required.");
  return rows.map(row => {
    const payload = JSON.parse(JSON.stringify(row)) as NormalizedReservation;
    const hash = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
    const reservationId = row.id && !/^row-\d+$/.test(row.id) ? row.id : row.confirmationCode || `unidentified:${hash}`;
    const id = createHash("sha256").update(JSON.stringify([ownerId, reservationId])).digest("hex");
    return { _id: id, ownerId, reservationId, snapshot: { payload, hash, observedAt, source }, savedAt: new Date() };
  });
}

async function mongoArchiveSink(): Promise<ReservationArchiveSink> {
  const db = (await connectDb()).connection;
  const history = db.collection<{ _id: string; ownerId: string; reservationId: string; snapshot: ReservationSnapshot; firstSavedAt: Date }>("reservationArchiveVersions");
  const latest = db.collection<{ _id: string; ownerId: string; reservationId: string; snapshot: ReservationSnapshot; firstSavedAt: Date; lastSavedAt: Date }>("reservationArchive");
  return { async save(records) {
    // No TTL indexes: cache expiry and listing deletion must not remove these copies.
    for (let start = 0; start < records.length; start += 200) {
      const batch = records.slice(start, start + 200);
      await history.bulkWrite(batch.map(record => ({ updateOne: {
        filter: { _id: `${record._id}:${record.snapshot.hash}` },
        update: { $setOnInsert: { ownerId: record.ownerId, reservationId: record.reservationId, snapshot: record.snapshot, firstSavedAt: record.savedAt } }, upsert: true
      } })));
      await latest.bulkWrite(batch.map(record => ({ updateOne: { filter: { _id: record._id }, upsert: true,
        update: [{ $set: { ownerId: { $literal: record.ownerId }, reservationId: { $literal: record.reservationId },
          firstSavedAt: { $ifNull: ["$firstSavedAt", record.savedAt] }, lastSavedAt: record.savedAt,
          snapshot: { $cond: [{ $gte: [record.snapshot.observedAt, { $ifNull: ["$snapshot.observedAt", new Date(0)] }] }, { $literal: record.snapshot }, "$snapshot"] }
        } }]
      } })));
    }
  } };
}

export async function preserveReservationRows(ownerId: string, rows: NormalizedReservation[], observedAt: Date, source: string, sink?: ReservationArchiveSink) {
  if (!rows.length) return;
  await (sink || await mongoArchiveSink()).save(reservationArchiveRecords(ownerId, rows, observedAt, source));
}

export async function preserveReservationOverrides(ownerId: string, overrides: unknown[]) {
  if (!overrides.length) return;
  const collection = (await connectDb()).connection.collection<{ _id: string; ownerId: string; payload: unknown; firstSavedAt: Date }>("reservationOverrideArchive");
  await collection.bulkWrite(overrides.map(payload => ({ updateOne: {
    filter: { _id: createHash("sha256").update(JSON.stringify([ownerId, payload])).digest("hex") },
    update: { $setOnInsert: { ownerId, payload, firstSavedAt: new Date() } }, upsert: true
  } })));
}

export async function preserveExistingReservationHistory(ownerId: string) {
  const [caches, finals, snapshots] = await Promise.all([
    GuestyCache.find({ ownerId }).select("payload createdAt").lean(),
    LockedStatement.find({ ownerId }).select("reservationLines lockedAt").lean(),
    StatementSnapshot.find({ ownerId }).select("reservationLines createdAt").lean()
  ]);
  const records: ReservationArchiveRecord[] = [];
  for (const doc of caches) if (Array.isArray(doc.payload)) records.push(...reservationArchiveRecords(ownerId, doc.payload, new Date(doc.createdAt || 0), "existing-cache"));
  for (const doc of finals) if (Array.isArray(doc.reservationLines)) records.push(...reservationArchiveRecords(ownerId, doc.reservationLines, new Date(doc.lockedAt || 0), "locked-statement"));
  for (const doc of snapshots) if (Array.isArray(doc.reservationLines)) records.push(...reservationArchiveRecords(ownerId, doc.reservationLines, new Date(doc.createdAt || 0), "statement-snapshot"));
  if (records.length) await (await mongoArchiveSink()).save(records);
  return records.length;
}

export async function readReservationArchive(ownerId: string) {
  return (await connectDb()).connection.collection<{ _id: string; ownerId: string; reservationId: string; snapshot: ReservationSnapshot; firstSavedAt: Date; lastSavedAt: Date }>("reservationArchive")
    .find({ ownerId }).sort({ "snapshot.payload.checkIn": 1 }).toArray();
}
