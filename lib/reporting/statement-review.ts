import { forStatement, type AnnualAchEntry } from "./annual-source-import";
import { formatMoney, savedMonthlyAmount } from "./reports";

export function checkStatementCopy(html: string, summary: Record<string, number | string>, draft: boolean,
  entries: AnnualAchEntry[], year: number, month: number) {
  // Compare the exact cents rendered by the master, including half-cent ties.
  // For example, 4733.775 * 100 falls just below 473377.5 in binary.
  const cents = (value: unknown) => {
    if ((typeof value !== "number" && typeof value !== "string") ||
        !String(value).trim() || !Number.isFinite(Number(value))) return NaN;
    return Number(formatMoney(Number(value)).replace(/[$,.]/g, ""));
  };
  const expected = cents(draft ? summary.draftDue ?? summary.ownerPayout : summary.ownerPayout);
  if (!Number.isSafeInteger(expected) || cents(savedMonthlyAmount(html)) !== expected)
    return "Cannot verify the monthly payout or draft against the Statement.";
  const lines = html.match(/<dl class="payout-statement-lines payout-monthly-lines"[^>]*>[\s\S]*?<\/dl>/i)?.[0] ?? html;
  const checks = [
    ["Net Accommodation", "netAccommodation", 1], ["(?:Property Management Commission|PMC)", "pmc", -1],
    ["Management Reimbursements", "expenses", -1], ["Recurring Charges", "recurringCharges", -1],
    ["Owner Stay Cleaning", "ownerStay", -1]
  ] as const;
  for (const [label, key, sign] of checks) {
    const match = lines.match(new RegExp("<dt>" + label + "(?:(?!</dt>)[\\s\\S])*</dt>\\s*<dd[^>]*>(-?\\$[\\d,]+\\.\\d\\d)</dd>", "i"));
    if (summary[key] !== undefined && (match ? cents(match[1].replace(/[$,]/g, "")) : 0) !== sign * cents(summary[key]))
      return label + " differs from the Statement.";
  }
  if (!draft && /Projected Gross Revenue|Gross Rental So Far|<dt>Gross Payout<\/dt>/i.test(html))
    return "Owner copy includes restricted gross figures.";
  const payments = entries.filter(e => !e.pending && !e.returned && !e.cleaningSplit && forStatement(e, year, month));
  const paid = payments.reduce((sum, e) => sum + (e.kind === "draft" ? -1 : 1) * e.amount, 0);
  if (payments.length && paid !== (draft ? -expected : expected))
    return "Review confirmed ACH against the statement and any approved credits before delivery.";
}
