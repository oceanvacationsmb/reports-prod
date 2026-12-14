import { layoutSavedMonthlyReport } from "@/lib/reporting/reports";
import { isPrimaryAdmin, userFromCookies } from "@/lib/auth";
import { sharedReportHtml } from "@/lib/shared-report-visibility";
import { notFound, redirect } from "next/navigation";
import { connectDb } from "@/lib/db";
import { SavedReport } from "@/lib/models";
import { asPlain } from "@/lib/http";
import { prepareSharedReportHtml } from "@/lib/reporting/sanitize";

export default async function SharedReportPage({ params }: { params: Promise<{ shareId: string }> }) {
  const { shareId } = await params;
  if (/^test-[a-f0-9]{32}$/.test(shareId)) {
    const admin = await userFromCookies();
    if (!admin) redirect("/login");
    if (!isPrimaryAdmin(admin)) notFound();
    const tests = (await connectDb()).connection.db!.collection("statementTestLinks");
    const copy = await tests.findOne({ shareId, expiresAt: { $gt: new Date() } });
    if (!copy) notFound();
    return <main className="shared-report-screen">
      <div className="shared-report-top">Admin test copy · Expires after 24 hours</div>
      <section className="report-preview" dangerouslySetInnerHTML={{ __html: prepareSharedReportHtml(copy.html, shareId) }} />
    </main>;
  }
  await connectDb();
  const savedReport = asPlain(await SavedReport.findOne({ shareId }).lean());
  if (!savedReport) notFound();
  const user = await userFromCookies();
  const html = await sharedReportHtml(savedReport.reportKey === "statement"
      ? layoutSavedMonthlyReport(savedReport.htmlSnapshot, savedReport.periodLabel) : savedReport.htmlSnapshot, savedReport.reportKey, Boolean(user && isPrimaryAdmin(user)), savedReport.ownerId ? String(savedReport.ownerId) : undefined);
  if (html === null) notFound();
  const updated = new Date(savedReport.updatedAt || savedReport.createdAt || Date.now());
  const updatedLabel = Number.isNaN(updated.getTime())
    ? ""
    : updated.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });
  const finalStatement = savedReport.reportKey === "statement";

  return (
    <main className="shared-report-screen">
      <div className="shared-report-top">
        <div>
          <span>Shared report</span>
          {finalStatement ? (
            <p className="share-status">Final statement, last updated {updatedLabel}.</p>
          ) : (
            <h1>{savedReport.reportTitle}</h1>
          )}
        </div>
        {!finalStatement && <p>{savedReport.periodLabel}</p>}
      </div>
      <section
        className="report-preview"
        dangerouslySetInnerHTML={{ __html: prepareSharedReportHtml(html, shareId) }}
      />
    </main>
  );
}
