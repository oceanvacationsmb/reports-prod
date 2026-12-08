import { NextRequest } from "next/server";
import { assertOwnerAccess, assertUser, isPrimaryAdmin } from "@/lib/auth";
import { loadOwnerPortal } from "@/lib/owner-portal";
import { readAnnualDocument } from "@/lib/annual-documents";
import { ownerAnnualReportHtml } from "@/lib/reporting/sanitize";
import { renderPdf } from "@/lib/reporting/render-pdf";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  try {
    const user = assertUser(req);
    const requestedOwnerId = req.nextUrl.searchParams.get("ownerId");
    const ownerId = isPrimaryAdmin(user) ? requestedOwnerId || user.ownerId : user.ownerId;
    assertOwnerAccess(user, ownerId);
    if (!ownerId) throw Object.assign(new Error("Owner account is not connected yet."), { status: 400 });

    const year = Number(req.nextUrl.searchParams.get("year")) || new Date().getFullYear();
    const monthText = req.nextUrl.searchParams.get("month");
    const monthNumber = Number(monthText);
    const month = monthText === "full-year"
      ? null
      : monthNumber >= 1 && monthNumber <= 12
        ? monthNumber
        : new Date().getMonth() + 1;
    const overviewOnly = req.nextUrl.searchParams.get("overview") === "1";
    const portal = await loadOwnerPortal(ownerId, year, month, overviewOnly);
    const published = overviewOnly ? await readAnnualDocument(ownerId, year, "summary") : null;
    const annualHtml = published?.summaryHtml ? ownerAnnualReportHtml(published.summaryHtml, false, false) : null;
    const ach = annualHtml?.match(/<section class="report-document annual-ach-section">[\s\S]*?<\/section>/)?.[0] || "";
    const html = overviewOnly
      ? `${portal.report.overviewHtml}<div class="overview-export-details">${portal.report.netReviewHtml || ""}${ach}</div>`
      : portal.report.html;
    const pdf = await renderPdf(html, overviewOnly ? `Financial Overview ${year}` : portal.report.title, overviewOnly, req.nextUrl.origin);
    const period = month ? `${year}-${String(month).padStart(2, "0")}` : String(year);
    const ownerName = portal.owner.name.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "owner";
    const filename = overviewOnly ? `${ownerName}-Financial-Overview-${year}.pdf` : `${ownerName}-Statement-${period}.pdf`;

    return new Response(pdf, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${req.nextUrl.searchParams.get("inline") === "1" ? "inline" : "attachment"}; filename="${filename}"`,
        "Cache-Control": "no-store"
      }
    });
  } catch (error) {
    const status = typeof error === "object" && error && "status" in error ? Number(error.status) : 500;
    const message = error instanceof Error ? error.message : "Unable to generate PDF.";
    return new Response(message, { status });
  }
}
