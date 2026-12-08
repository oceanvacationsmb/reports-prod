import { getSettings } from "@/lib/settings";
import { Owner } from "@/lib/models";
import { ownerGrossSummaryVisible, ownerReportVisibility, ownerReservationGrossVisible } from "@/lib/owner-report-visibility";
import { ownerAnnualReportHtml, ownerStatementHtml, stripStatementOverview } from "@/lib/reporting/sanitize";
import type { OwnerLike } from "@/lib/types";

export async function sharedReportHtml(html: string, reportKey: string, admin: boolean, ownerId?: string) {
  if (admin) return html;
  const owner = ownerId ? await Owner.findById(ownerId)
    .select("name type w9LegalName w9BusinessName allowDetailedStatement allowDetailedAnnualStatement allowStatementGrossSummary reportVisibilityConfigured allowGrossView").lean() as OwnerLike | null : null;
  const { allowGrossView } = await getSettings();
  const visibility = ownerReportVisibility(owner ?? {}, owner ? allowGrossView : false);
  if (reportKey === "statement") return ownerStatementHtml(stripStatementOverview(html), visibility.propertyProgress, visibility.detailedStatement, false, Boolean(owner && ownerReservationGrossVisible(owner)));
  if (reportKey !== "1099") return null;
  return ownerAnnualReportHtml(html, visibility.detailedAnnual, visibility.propertyProgress || Boolean(owner && ownerGrossSummaryVisible(owner, allowGrossView)))
    ?? (visibility.detailedAnnual && visibility.propertyProgress ? html : null);
}
