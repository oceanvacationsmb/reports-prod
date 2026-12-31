import type { NextRequest } from "next/server";
import { PDFDocument } from "pdf-lib";
import { assertAdmin } from "@/lib/auth";
import { connectDb } from "@/lib/db";
import { fail } from "@/lib/http";
import { buildOwnerBatchPrint } from "@/lib/owner-batch-server";
import { renderPdf } from "@/lib/reporting/render-pdf";

export const runtime = "nodejs";
export const maxDuration = 180;

async function combine(month: number, year: number, tax: PDFDocument, draft: boolean) {
  const title = `Closeout ${year}-${String(month).padStart(2, "0")}${draft ? " - Draft Taxes" : ""}`;
  const statements = await PDFDocument.load(await renderPdf(await buildOwnerBatchPrint(month, year, "owners"), title));
  const packet = await PDFDocument.create();
  packet.setTitle(title);
  for (const source of [tax, statements]) {
    for (const page of await packet.copyPages(source, source.getPageIndices())) packet.addPage(page);
  }
  return pdfResponse(await packet.save(), title);
}

function pdfResponse(bytes: Uint8Array, title: string) {
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${title}.pdf"`,
      "Cache-Control": "private, no-store"
    }
  });
}

async function prepare(request: NextRequest) {
  try {
    assertAdmin(request);
    const year = Number(request.nextUrl.searchParams.get("year"));
    const month = Number(request.nextUrl.searchParams.get("month"));
    if (!Number.isInteger(year) || year < 2000 || year > 2100 ||
      !Number.isInteger(month) || month < 1 || month > 12) {
      return new Response("Choose a valid accounting month.", { status: 400 });
    }
    const section = request.nextUrl.searchParams.get("section");
    if (section !== null) {
      if (request.method !== "GET" || (section !== "ach" && section !== "statements" && section !== "owners")) {
        return new Response("Invalid closeout section.", { status: 400 });
      }
      const title = `${section === "ach" ? "ACH instructions" : section === "owners" ? "Statements and ACH" : "Owner statements"} ${year}-${String(month).padStart(2, "0")}`;
      const html = await buildOwnerBatchPrint(month, year, section);
      return pdfResponse(await renderPdf(html, title), title);
    }
    if (request.method === "POST") {
      const bytes = Buffer.from(await request.arrayBuffer());
      if (!bytes.length || bytes.length > 4_000_000 || bytes.subarray(0, 5).toString() !== "%PDF-") {
        return new Response("The local tax preview is invalid or too large.", { status: 400 });
      }
      const tax = await PDFDocument.load(bytes);
      if (!tax.getPageCount()) return new Response("The local tax preview has no pages.", { status: 400 });
      return await combine(month, year, tax, request.nextUrl.searchParams.get("draft") === "1");
    }

    const history = (await connectDb()).connection.collection<{ pdf: string }>("taxReportHistory");
    const saved = await history.findOne({ year, month, archive: "monthly" });
    if (!saved) return new Response("The monthly tax packet is not archived.", { status: 409 });
    return await combine(month, year, await PDFDocument.load(Buffer.from(saved.pdf, "base64")), false);
  } catch (error) {
    return fail(error);
  }
}

export const GET = prepare;
export const POST = prepare;
