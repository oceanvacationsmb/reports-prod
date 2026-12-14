import { createHash, randomUUID } from "node:crypto";
import { Types } from "mongoose";
import { PDFDocument } from "pdf-lib";
import type { NextRequest } from "next/server";
import { assertAdmin } from "@/lib/auth";
import { connectDb } from "@/lib/db";
import { fail, ok } from "@/lib/http";

export const runtime = "nodejs";

type Snapshot = { id: string; year: number; month: number; createdAt: Date; pdf: string; archive?: "monthly" };

async function collection() {
  return (await connectDb()).connection.collection<Snapshot>("taxReportHistory");
}

export async function GET(request: NextRequest) {
  try {
    assertAdmin(request);
    const history = await collection();
    const id = request.nextUrl.searchParams.get("id");
    if (!id) {
      const filter = request.nextUrl.searchParams.get("archive") === "monthly"
        ? { archive: "monthly" as const } : { archive: { $exists: false } };
      const reports = await history.find(filter, { projection: { _id: 0, pdf: 0 } })
        .sort({ year: -1, month: -1, createdAt: -1 }).limit(120).toArray();
      const response = ok({ reports });
      response.headers.set("Cache-Control", "private, no-store");
      return response;
    }
    if (!/^[0-9a-f-]{36}$/.test(id)) return Response.json({ error: "Invalid report ID." }, { status: 400 });
    const report = await history.findOne({ id });
    if (!report) return Response.json({ error: "Report not found." }, { status: 404 });
    return new Response(new Uint8Array(Buffer.from(report.pdf, "base64")), {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="tax-report-${report.year}-${String(report.month).padStart(2, "0")}.pdf"`
      }
    });
  } catch (error) {
    return fail(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    assertAdmin(request);
    const year = Number(request.nextUrl.searchParams.get("year"));
    const month = Number(request.nextUrl.searchParams.get("month"));
    if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
      return Response.json({ error: "Invalid accounting month." }, { status: 400 });
    }
    const bytes = Buffer.from(await request.arrayBuffer());
    if (bytes.length > 4_000_000 || bytes.subarray(0, 5).toString() !== "%PDF-") {
      return Response.json({ error: "Invalid or oversized tax report PDF." }, { status: 400 });
    }
    const history = await collection();
    const snapshot = { year, month, createdAt: new Date(), pdf: bytes.toString("base64") };
    if (request.nextUrl.searchParams.get("archive") === "monthly") {
      const profiles = JSON.parse(process.env.TAX_TEST_FILING_PROFILES || "{}") as Record<string, { account?: string }>;
      if (["horry", "myrtle", "north-myrtle"].some((kind) => !String(profiles[kind]?.account || "").trim())) {
        return Response.json({ error: "Filing accounts are missing. The previous monthly tax packet was kept." }, { status: 409 });
      }
      const document = await PDFDocument.load(bytes);
      if (!document.getPageCount()) return Response.json({ error: "The tax packet has no pages." }, { status: 400 });
      const key = createHash("sha256").update(`monthly-tax-packet:${year}:${month}`).digest("hex");
      const id = `${key.slice(0, 8)}-${key.slice(8, 12)}-${key.slice(12, 16)}-${key.slice(16, 20)}-${key.slice(20, 32)}`;
      await history.updateOne({ _id: new Types.ObjectId(key.slice(0, 24)), archive: "monthly" },
        { $set: { ...snapshot, id, archive: "monthly" } }, { upsert: true });
      return ok({ id });
    }
    const id = randomUUID();
    await history.insertOne({ id, ...snapshot });
    return ok({ id });
  } catch (error) {
    return fail(error);
  }
}
