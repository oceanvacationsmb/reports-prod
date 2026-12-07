import { getSettings } from "@/lib/settings";
import { ownerAnnualReportHtml, ownerStatementHtml } from "@/lib/reporting/sanitize";

export async function sharedReportHtml(html: string, reportKey: string, admin: boolean) {
  if (admin) return html;
  const settings = await getSettings();
  const progress = settings.ownerPropertyProgress === true;
  if (reportKey === "statement") return ownerStatementHtml(html, progress);
  if (reportKey !== "1099") return null;

  const detailed = settings.ownerDetailedAnnualReport === true;
  return ownerAnnualReportHtml(html, detailed, progress) ?? (detailed && progress ? html : null);
}
