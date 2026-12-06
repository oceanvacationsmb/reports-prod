import { connectDb } from "@/lib/db";

export const annualSourceLimit = 10_000_000;
export type AnnualSourceKind = "ach" | "guesty";

type SourceFile = { _id: string; filename: string; encoded: string };

async function collection() {
  return (await connectDb()).connection.db!.collection<SourceFile>("ownerannualsourcefiles");
}

export async function readAnnualSource(account: string, year: number, kind: AnnualSourceKind) {
  const file = await (await collection()).findOne({ _id: `${account}:${year}:${kind}` });
  return file ? { filename: file.filename, content: Buffer.from(file.encoded, "base64") } : null;
}

export async function saveAnnualSource(account: string, year: number, kind: AnnualSourceKind, filename: string, content: Uint8Array) {
  if (!content.byteLength || content.byteLength > annualSourceLimit) {
    throw Object.assign(new Error("Choose a CSV smaller than 10 MB."), { status: 413 });
  }
  await (await collection()).updateOne({ _id: `${account}:${year}:${kind}` },
    { $set: { filename, encoded: Buffer.from(content).toString("base64") } }, { upsert: true });
}
