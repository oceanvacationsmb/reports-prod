import { layoutPublishedAnnualPropertyBreakdown } from "@/lib/reporting/reports";
import { Owner } from "@/lib/models";
import { ownerGrossSummaryVisible, ownerReportVisibility, ownerReservationGrossVisible } from "@/lib/owner-report-visibility";
import { ownerAnnualReportHtml, ownerStatementHtml, statementWithDecemberSummary } from "@/lib/reporting/sanitize";
import type { OwnerLike } from "@/lib/types";

export async function sharedReportHtml(html: string, reportKey: string, admin: boolean, ownerId?: string) {
  if (reportKey === "1099") html = layoutPublishedAnnualPropertyBreakdown(html);
  if (admin) return html;
  const owner = ownerId ? await Owner.findById(ownerId)
    .select("name type w9LegalName w9BusinessName grossViewEnabled").lean() as OwnerLike | null : null;
  const visibility = ownerReportVisibility(owner ?? {});
  if (reportKey === "statement") return ownerStatementHtml(statementWithDecemberSummary(html), visibility.propertyProgress, visibility.detailedStatement, false, Boolean(owner && ownerReservationGrossVisible(owner)));
  if (reportKey !== "1099") return null;
  return ownerAnnualReportHtml(html, visibility.detailedAnnual, visibility.propertyProgress || Boolean(owner && ownerGrossSummaryVisible(owner)))
    ?? (visibility.detailedAnnual && visibility.propertyProgress ? html : null);
}
