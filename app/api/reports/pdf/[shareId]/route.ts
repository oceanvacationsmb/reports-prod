import { isPrimaryAdmin, userFromCookies } from "@/lib/auth";
import { sharedReportHtml } from "@/lib/shared-report-visibility";
import { layoutSavedMonthlyReport } from "@/lib/reporting/reports";
import { renderPdf } from "@/lib/reporting/render-pdf";
import { connectDb } from "@/lib/db";
import { SavedReport } from "@/lib/models";
import { stripReportEditControls, stripStatementOverview } from "@/lib/reporting/sanitize";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(req: Request, { params }: { params: Promise<{ shareId: string }> }) {
  try {
    const { shareId } = await params;
    await connectDb();
    const savedReport = await SavedReport.findOne({ shareId }).lean();
    if (!savedReport) return new Response("Saved report not found.", { status: 404 });

    const source = savedReport.reportKey === "statement"
      ? layoutSavedMonthlyReport(savedReport.htmlSnapshot, savedReport.periodLabel) : savedReport.htmlSnapshot;
    const user = await userFromCookies();
    const html = await sharedReportHtml(source, savedReport.reportKey, Boolean(new URL(req.url).searchParams.get("ownerCopy") !== "1" && user && isPrimaryAdmin(user)), savedReport.ownerId ? String(savedReport.ownerId) : undefined);
    if (html === null) return new Response("Saved report not found.", { status: 404 });
    const pdf = await renderPdf(stripReportEditControls(savedReport.reportKey === "statement" ? stripStatementOverview(html) : html), savedReport.reportTitle);
    const filename = `${String(savedReport.reportTitle || "ocean-vacations-report").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "")}.pdf`;

    return new Response(pdf, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store"
      }
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to generate PDF.";
    return new Response(message, { status: 500 });
  }
}
