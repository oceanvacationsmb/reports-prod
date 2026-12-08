import { Owner } from "@/lib/models";
import { ownerGrossSummaryVisible, ownerReportVisibility } from "@/lib/owner-report-visibility";
import { ownerAnnualReportHtml, ownerStatementHtml } from "@/lib/reporting/sanitize";
import type { OwnerLike } from "@/lib/types";

export async function sharedReportHtml(html: string, reportKey: string, admin: boolean, ownerId?: string) {
  if (admin) return html;
  const owner = ownerId ? await Owner.findById(ownerId)
    .select("name w9LegalName w9BusinessName allowDetailedStatement allowDetailedAnnualStatement allowStatementGrossSummary reportVisibilityConfigured").lean() as OwnerLike | null : null;
  const visibility = ownerReportVisibility(owner ?? {});
  if (reportKey === "statement") return ownerStatementHtml(html, visibility.propertyProgress, visibility.detailedStatement,
    Boolean(owner && ownerGrossSummaryVisible(owner)));
  if (reportKey !== "1099") return null;
  return ownerAnnualReportHtml(html, visibility.detailedAnnual, visibility.propertyProgress)
    ?? (visibility.detailedAnnual && visibility.propertyProgress ? html : null);
}
