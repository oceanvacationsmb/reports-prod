import { readOwnerTin } from "@/lib/owner-w9";
import { ownerGrossSummaryVisible, ownerReportVisibility } from "@/lib/owner-report-visibility";
import type { OwnerLike } from "@/lib/types";
import { annualReportCalendarPeriod, ownerAnnualReportHtml } from "@/lib/reporting/sanitize";
import { renderPdf } from "@/lib/reporting/render-pdf";
import { NextRequest } from "next/server";
import { PDFDocument } from "pdf-lib";
import { assertAdmin, assertUser, isPrimaryAdmin } from "@/lib/auth";
import { connectDb } from "@/lib/db";
import { fail, ok } from "@/lib/http";
import { listFinalMonths } from "@/lib/locked-statement-store";
import { buildOwnerReport, restoreAnnualInvoiceLinks } from "@/lib/reporting/reports";
import { loadAnnualAchEntries } from "@/lib/server-annual-ach";
import { getSettings } from "@/lib/settings";
import { getGuestyReservations } from "@/lib/guesty";
import { reservationQueryForPeriod } from "@/lib/reporting/reservation-query";
import { asPlain } from "@/lib/http";
import type { ExpenseLike, PropertyLike } from "@/lib/types";
import { Expense, Owner, Property } from "@/lib/models";
import { eligibleForAnnual1099 } from "@/lib/reporting/annual-source-import";
import { annualDocumentLimit, annualDocumentStatus, availableAnnualYear, readAnnualDocument, saveAnnualDocument, setAnnualDocumentActive } from "@/lib/annual-documents";

export const runtime = "nodejs";
export const maxDuration = 60;

const privateHeaders = { "Cache-Control": "private, no-store" };
const problem = (message: string, status: number) => Object.assign(new Error(message), { status });

function selection(req: NextRequest) {
  const user = assertUser(req);
  const admin = isPrimaryAdmin(user);
  const params = req.nextUrl.searchParams;
  const ownerId = admin ? params.get("ownerId") : user.role === "owner" ? user.ownerId : null;
  if (!ownerId || !/^[a-f\d]{24}$/i.test(ownerId)) throw problem("Select an owner.", 400);
  return { admin, ownerId, year: Number(params.get("year")), kind: params.get("download") };
}

export async function GET(req: NextRequest) {
  try {
    const { admin: signedInAdmin, ownerId, year, kind } = selection(req);
    const admin = signedInAdmin && req.nextUrl.searchParams.get("ownerPreview") !== "1";
    await connectDb();
    const owner = asPlain(await Owner.findById(ownerId).lean()) as OwnerLike | null;
    if (!admin && !owner) throw problem("Owner not found.", 404);
    const { detailedAnnual: detailed, propertyProgress: progress } = ownerReportVisibility(owner ?? {});
    const grossOverview = Boolean(owner && ownerGrossSummaryVisible(owner));
    const requestedReview = req.nextUrl.searchParams.get("review");
    const reviewRestricted = !admin && requestedReview === "gross" &&
      !(detailed && (progress || grossOverview));
    const hide1099 = !admin && Boolean(owner && /^eran maron$/i.test(owner.name.trim()));
    if (hide1099 && kind === "1099") throw problem("Document unavailable.", 404);
    const htmlPreview = req.nextUrl.searchParams.get("format") === "html";
    if (htmlPreview && (admin || kind !== "summary")) throw problem("Document unavailable.", 404);
    if (!kind) {
      const status = await annualDocumentStatus(ownerId, year, admin, admin);
      if (hide1099) status.official1099 = false;
      return ok(reviewRestricted ? { ...status, summary: false, reviewRestricted } : status, { headers: privateHeaders });
    }
    if (reviewRestricted) throw problem("The gross annual report is unavailable under your current report settings.", 403);
    if (!availableAnnualYear(year) || (kind !== "summary" && kind !== "1099")) throw problem("Document unavailable.", 404);
    const document = await readAnnualDocument(ownerId, year, kind);
    if (!document) throw problem("Document unavailable.", 404);
    const filename = kind === "summary" ? `Annual-Owner-Summary-${year}.pdf` : `1099-${year}.pdf`;
    let pdf = Buffer.from(document.pdf, "base64");
    let annualHtml: string | undefined;
    if (kind === "summary" && owner) {
      const [settings, properties, expenses, locks, rows, ach] = await Promise.all([
        getSettings(), Property.find().lean(), Expense.find({ ownerId, year }).lean(), listFinalMonths(ownerId, year),
        owner.guestyReportUrl || owner.guestyAllPropertiesUrl
          ? getGuestyReservations(owner, reservationQueryForPeriod(`${year}-01-01`, `${year}-12-31`)) : [],
        loadAnnualAchEntries(year, [{ ...owner, _id: ownerId }])
      ]);
      annualHtml = buildOwnerReport(owner, rows, asPlain(expenses) as ExpenseLike[], settings, {
        reportKey: "1099", current1099: true, year, annualRecipientCopy: true, lockedMonths: locks,
        annualAchEntries: ach[ownerId]
      }, asPlain(properties) as PropertyLike[]).html;
    }
    if (!admin && kind === "summary") {
      if (annualHtml) {
        let html = ownerAnnualReportHtml(annualHtml, detailed && requestedReview !== "net", progress || grossOverview);
        if (!html) throw problem("Document unavailable.", 404);
        if (owner && !/^eran maron$/i.test(owner.name.trim()) && !html.includes('class="annual-owner-tax-id"')) {
          const taxRecord = await Owner.findOne({ _id: ownerId, w9TinType: "EIN" }).select("+w9TinType +w9TinEncrypted").lean();
          const ein = readOwnerTin(taxRecord);
          if (ein?.type === "EIN" && /^\d{2}-\d{7}$/.test(ein.value)) {
            const line = `<div class="annual-owner-tax-id">EIN ${ein.value}</div>`;
            html = html.includes('<address class="annual-owner-mailing-address"')
              ? html.replace(/(<address class="annual-owner-mailing-address"[^>]*>[\s\S]*?<\/address>)/, `$1${line}`)
              : html.replace(/(<div class="annual-owner-details">\s*<strong>[^<]*<\/strong>(?:\s*<div class="annual-owner-dba">[^<]*<\/div>)?)/, `$1${line}`);
          }
        }
        const expenses = await Expense.find({ ownerId, year }).lean() as unknown as ExpenseLike[];
        html = restoreAnnualInvoiceLinks(html, expenses);
        if (htmlPreview) return ok({ html }, { headers: privateHeaders });
        pdf = Buffer.from(await renderPdf(html, `Annual Owner Summary ${year}`, false, req.nextUrl.origin));
      } else {
        throw problem("The annual report needs to be republished.", 404);
      }
    }
    if (admin && annualHtml) {
      const html = annualReportCalendarPeriod(annualHtml);
      pdf = Buffer.from(await renderPdf(html, `Annual Owner Summary ${year}`, false, req.nextUrl.origin));
    }
    const disposition = req.nextUrl.searchParams.get("inline") === "1" ? "inline" : "attachment";
    return new Response(new Uint8Array(pdf), {
      headers: {
        ...privateHeaders,
        "Content-Type": "application/pdf",
        "Content-Disposition": `${disposition}; filename="${filename}"`,
        "X-Content-Type-Options": "nosniff"
      }
    });
  } catch (error) {
    return fail(error);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    assertAdmin(req);
    const { ownerId, year } = selection(req);
    const { kind, active } = await req.json();
    if (!availableAnnualYear(year) || (kind !== "summary" && kind !== "1099") || typeof active !== "boolean") {
      throw problem("Choose an annual document and visibility.", 400);
    }
    if (!await setAnnualDocumentActive(ownerId, year, kind, active)) throw problem("Document unavailable.", 404);
    return ok(await annualDocumentStatus(ownerId, year, true), { headers: privateHeaders });
  } catch (error) {
    return fail(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    assertAdmin(req);
    const { ownerId, year } = selection(req);
    if (!availableAnnualYear(year)) throw problem("Select the current or an earlier reporting year.", 400);
    if (req.headers.get("content-type") !== "application/pdf") throw problem("Choose a PDF file.", 415);
    const size = Number(req.headers.get("content-length"));
    if (size > annualDocumentLimit) throw problem("Choose a PDF under 8 MB.", 413);
    await connectDb();
    const owner = await Owner.findById(ownerId).select("name").lean();
    if (!owner || !eligibleForAnnual1099(owner.name)) throw problem("Owner unavailable.", 404);
    if (!req.body) throw problem("Choose a PDF file.", 400);
    const reader = req.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > annualDocumentLimit) {
          await reader.cancel();
          throw problem("The PDF exceeds the 8 MB limit.", 413);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const pdf = Buffer.concat(chunks, total);
    try {
      if (!Buffer.from(pdf.subarray(0, 5)).equals(Buffer.from("%PDF-"))) throw new Error("Invalid PDF header");
      const parsed = await PDFDocument.load(pdf);
      if (!parsed.getPageCount()) throw new Error("Empty PDF");
    } catch {
      throw problem("Choose a readable PDF with at least one page.", 400);
    }
    await saveAnnualDocument(ownerId, year, "1099", pdf);
    return ok({ saved: true }, { headers: privateHeaders });
  } catch (error) {
    return fail(error);
  }
}
