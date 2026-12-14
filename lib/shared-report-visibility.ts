import { layoutPublishedAnnualPropertyBreakdown } from "@/lib/reporting/reports";
import { Owner } from "@/lib/models";
import { ownerAnnualReportHtml, monthlyOwnerCopy } from "@/lib/reporting/sanitize";
import type { OwnerLike } from "@/lib/types";

export async function sharedReportHtml(html: string, reportKey: string, admin: boolean, ownerId?: string) {
  if (reportKey === "1099") html = layoutPublishedAnnualPropertyBreakdown(html);
  if (admin && reportKey !== "1099") return html;
  const owner = ownerId ? await Owner.findById(ownerId)
    .select("name type w9LegalName w9BusinessName grossViewEnabled").lean() as OwnerLike | null : null;
  if (reportKey === "statement") return monthlyOwnerCopy(html, owner ?? {});
  if (reportKey !== "1099") return null;
  if (/^eran maron$/i.test(owner?.name.trim() || "")) return null;
  return ownerAnnualReportHtml(html, false, false);
}
