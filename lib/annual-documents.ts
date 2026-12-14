import { connectDb } from "@/lib/db";
import { nyCalendarToday } from "@/lib/owner-request-dates";

export const annualDocumentLimit = 8 * 1024 * 1024;
export type AnnualDocumentKind = "summary" | "1099";

type AnnualDocument = {
  _id: string;
  ownerId: string;
  year: number;
  kind: AnnualDocumentKind;
  pdf: string;
  inactive?: boolean;
  summaryHtml?: string;
  configurable?: boolean;
};

async function documents() {
  return (await connectDb()).connection.db!.collection<AnnualDocument>("ownerannualdocuments");
}

export function availableAnnualYear(year: number) {
  return Number.isInteger(year) && year >= 2026 && year <= Number(nyCalendarToday().slice(0, 4));
}

export async function saveAnnualDocument(ownerId: string, year: number, kind: AnnualDocumentKind, pdf: Uint8Array, summaryHtml?: string) {
  if (pdf.byteLength > annualDocumentLimit) {
    throw Object.assign(new Error("The PDF exceeds the 8 MB limit."), { status: 413 });
  }
  if (summaryHtml && Buffer.byteLength(summaryHtml) > 2 * 1024 * 1024) {
    throw Object.assign(new Error("The annual report exceeds the snapshot size limit."), { status: 413 });
  }
  const _id = `${ownerId}:${year}:${kind}`;
  await (await documents()).updateOne({ _id }, {
    $set: { ownerId, year, kind, inactive: false, pdf: Buffer.from(pdf).toString("base64"), ...(summaryHtml ? { summaryHtml } : {}) }
  }, { upsert: true });
}

export async function annualDocumentStatus(ownerId: string, year: number, includeInactive = false, allowLegacySummary = true) {
  const ids = [`${ownerId}:${year}:summary`, `${ownerId}:${year}:1099`];
  const records = availableAnnualYear(year) ? await (await documents()).find(
    { _id: { $in: ids }, ownerId, year, ...(allowLegacySummary ? {} : { $or: [{ kind: "1099" }, { summaryHtml: { $exists: true } }] }) }, { projection: { kind: 1, inactive: 1, configurable: { $eq: [{ $type: "$summaryHtml" }, "string"] } } }
  ).toArray() : [];
  const active = (kind: AnnualDocumentKind) => records.some((record) => record.kind === kind && !record.inactive);
  return {
    summary: active("summary"), official1099: active("1099"),
    ...(includeInactive ? {
      summaryNeedsRepublish: records.some((record) => record.kind === "summary" && !record.configurable),
      summaryInactive: records.some((record) => record.kind === "summary" && record.inactive),
      official1099Inactive: records.some((record) => record.kind === "1099" && record.inactive)
    } : {})
  };
}

export async function setAnnualDocumentActive(ownerId: string, year: number, kind: AnnualDocumentKind, active: boolean) {
  const result = await (await documents()).updateOne(
    { _id: `${ownerId}:${year}:${kind}`, ownerId, year, kind }, { $set: { inactive: !active } }
  );
  return result.matchedCount > 0;
}

export async function readAnnualDocument(ownerId: string, year: number, kind: AnnualDocumentKind) {
  return (await documents()).findOne({ _id: `${ownerId}:${year}:${kind}`, ownerId, year, kind, inactive: { $ne: true } });
}
