import { isPrimaryAdmin, userFromCookies } from "@/lib/auth";
import { sharedReportHtml } from "@/lib/shared-report-visibility";
import { layoutSavedMonthlyReport, restoreArchivedStatementInvoices } from "@/lib/reporting/reports";
import { renderPdf } from "@/lib/reporting/render-pdf";
import { connectDb } from "@/lib/db";
import { Expense, SavedReport } from "@/lib/models";
import { prepareSharedReportHtml, stripReportEditControls, stripStatementOverview } from "@/lib/reporting/sanitize";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(req: Request, { params }: { params: Promise<{ shareId: string }> }) {
  try {
    const { shareId } = await params;
    await connectDb();
    const savedReport = await SavedReport.findOne({ shareId }).lean();
    if (!savedReport) return new Response("Saved report not found.", { status: 404 });

    let source = savedReport.htmlSnapshot;
    if (savedReport.reportKey === "statement") {
      source = prepareSharedReportHtml(source, shareId);
      const period = String(savedReport.periodLabel).match(/^([A-Za-z]+) \d+ - [A-Za-z]+ \d+, (\d{4})$/);
      const month = period ? new Date(`${period[1]} 1, ${period[2]}`).getMonth() + 1 : 0;
      if (savedReport.ownerId && month) {
        const expenses = await Expense.find({ ownerId: savedReport.ownerId, year: Number(period![2]), month }).lean();
        source = restoreArchivedStatementInvoices(source, expenses);
      }
      source = layoutSavedMonthlyReport(source, savedReport.periodLabel);
    }
    const user = await userFromCookies();
    const html = await sharedReportHtml(source, savedReport.reportKey, Boolean(new URL(req.url).searchParams.get("ownerCopy") !== "1" && user && isPrimaryAdmin(user)), savedReport.ownerId ? String(savedReport.ownerId) : undefined);
    if (html === null) return new Response("Saved report not found.", { status: 404 });
    const pdf = await renderPdf(stripReportEditControls(savedReport.reportKey === "statement" ? stripStatementOverview(html) : html), savedReport.reportTitle, false, new URL(req.url).origin);
    const filename = `${String(savedReport.reportTitle || "ocean-vacations-report").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "")}.pdf`;

    const disposition = new URL(req.url).searchParams.get("inline") === "1" ? "inline" : "attachment";
    return new Response(pdf, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${disposition}; filename="${filename}"`,
        "Cache-Control": "no-store"
      }
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to generate PDF.";
    return new Response(message, { status: 500 });
  }
}
