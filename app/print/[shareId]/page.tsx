import { isPrimaryAdmin, userFromCookies } from "@/lib/auth";
import { sharedReportHtml } from "@/lib/shared-report-visibility";
import { notFound, redirect } from "next/navigation";
import { asPlain } from "@/lib/http";
import { connectDb } from "@/lib/db";
import { SavedReport } from "@/lib/models";
import { layoutSavedMonthlyReport } from "@/lib/reporting/reports";
import { prepareSharedReportHtml, stripStatementOverview } from "@/lib/reporting/sanitize";

export default async function PrintReportPage({
  params,
  searchParams
}: {
  params: Promise<{ shareId: string }>;
  searchParams: Promise<{ print?: string; ownerCopy?: string }>;
}) {
  const { shareId } = await params;
  const { print, ownerCopy } = await searchParams;
  // Print the generated document so browser headers and footers stay outside the statement.
  if (print === "1" && ownerCopy === "1") {
    redirect(`/api/reports/pdf/${encodeURIComponent(shareId)}?ownerCopy=1&inline=1`);
  }
  await connectDb();
  const savedReport = asPlain(await SavedReport.findOne({ shareId }).lean());
  if (!savedReport) notFound();
  const source = savedReport.reportKey === "statement"
    ? layoutSavedMonthlyReport(savedReport.htmlSnapshot, savedReport.periodLabel) : savedReport.htmlSnapshot;

  const user = await userFromCookies();
  const html = await sharedReportHtml(source, savedReport.reportKey, Boolean(ownerCopy !== "1" && user && isPrimaryAdmin(user)), savedReport.ownerId ? String(savedReport.ownerId) : undefined);
  if (html === null) notFound();

  return (
    <main className="print-report-screen">
      <div className="print-toolbar">
        <button type="button" id="print-report-button" className="primary-action">
          Download PDF
        </button>
      </div>
      <section
        className="print-report-document"
        dangerouslySetInnerHTML={{ __html: prepareSharedReportHtml(savedReport.reportKey === "statement" ? stripStatementOverview(html) : html, shareId) }}
      />
      <script
        dangerouslySetInnerHTML={{
          __html: `
            document.getElementById('print-report-button')?.addEventListener('click', () => {
              window.location.href = '/api/reports/pdf/${shareId}${ownerCopy === "1" ? "?ownerCopy=1" : ""}';
            });
            ${print === "1" ? "window.addEventListener('load', () => setTimeout(() => window.print(), 250));" : ""}
          `
        }}
      />
    </main>
  );
}
