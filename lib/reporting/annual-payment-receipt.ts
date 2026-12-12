import { buildOwnerPaymentCheck, type AnnualAchEntry } from "@/lib/reporting/annual-source-import";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const money = (amount: number) => usd.format(amount || 0);

export function annualPaymentReceiptHtml(
  year: number,
  summary: Record<string, number | string>,
  entries: AnnualAchEntry[],
  ownerName?: string,
  includeJanuaryCloseout = false,
  overview = false
) {
  const payment = buildOwnerPaymentCheck(year, summary, entries, ownerName);
  const transactions = payment.months.slice(payment.firstMonth - 1, payment.lastMonth)
    .flatMap((month) => month.transactions);
  const processedNet = payment.processedNet;
  const hasProcessed = transactions.some((entry) => !entry.pending);
  const pending = transactions.filter((entry) => entry.pending);
  const hasPending = pending.length > 0;
  const pendingNet = pending.reduce((sum, entry) => sum + (entry.kind === "draft" ? -entry.amount : entry.amount), 0);
  const totalPayout = typeof payment.annual === "number"
    ? Math.round(payment.annual * 100) + payment.ownerCredit : null;
  const outstanding = totalPayout !== null && hasProcessed ? totalPayout - processedNet : null;
  const decemberDraft = typeof payment.december === "number" && payment.december < 0
    ? Math.round(payment.december * 100) : 0;
  const priorDifference = outstanding === null ? null : outstanding - decemberDraft;
  // Approved closeout for the former 7401 owner. Match both verified totals.
  const waivedRecovery = year === 2026 && /^v\s*(?:and|&)\s*c\s+llc$/i.test(ownerName?.trim() ?? "") &&
    processedNet === 875840 && outstanding === -4500 ? 4500 : 0;
  const plannedJanuaryNet = includeJanuaryCloseout && year === 2026 && payment.decemberPending &&
    !hasPending && !waivedRecovery && !(summary.agreedAnnualPayout === 1 && outstanding === 0) &&
    typeof payment.december === "number"
    ? Math.round(payment.december * 100) : 0;
  const line = (label: string, value: string) => `<div data-annual-ach-receipt-row><dt>${label}</dt><dd>${value}</dd></div>`;
  const payments = [
    !overview && payment.ownerCredit ? line("Prior-period owner credit", money(payment.ownerCredit / 100)) : "",
    payment.ownerCredit && totalPayout !== null ? line("Total owner payout", money(totalPayout / 100)) : "",
    line("ACH processed", hasProcessed ? money(processedNet / 100) : "—"),
    !overview && decemberDraft ? line("December statement draft due to Ocean Vacations", money(-decemberDraft / 100)) : "",
    !overview && decemberDraft && priorDifference
      ? line("Prior-period ACH reconciliation difference", money(priorDifference / 100)) : "",
    !overview && payment.ownerCredit ? line("December statement payout", money(Number(payment.december))) : "",
    hasPending ? line("Recorded pending ACH", money(pendingNet / 100)) : "",
    hasPending ? line("Ocean Vacations ACH total including recorded pending", money((processedNet + pendingNet) / 100)) : "",
    plannedJanuaryNet ? line(plannedJanuaryNet < 0 ? "Planned ACH draft · Jan 5, 2027" : "Planned ACH payout · Jan 5, 2027",
      money(plannedJanuaryNet / 100)) : "",
    plannedJanuaryNet && hasProcessed ? line("Projected net ACH after Jan 5", money((processedNet + plannedJanuaryNet) / 100)) : "",
  ].join("");
  if (overview) return payments;
  return payments + [
    plannedJanuaryNet && outstanding !== null
      ? line("Remaining balance after planned Jan 5 ACH", money((outstanding - plannedJanuaryNet + payment.approvedDifference) / 100)) : "",
    outstanding === null ? "" : line(decemberDraft ? "Calculated full-year ACH balance" : "Calculated ACH balance", money(outstanding / 100)),
    waivedRecovery ? line("Approved overpayment recovery waived", money(waivedRecovery / 100)) : "",
    waivedRecovery ? line("Closeout balance", money((outstanding! + waivedRecovery) / 100)) : "",
    payment.approvedDifference ? line("Previously approved ACH reconciliation", money(payment.approvedDifference / 100)) : "",
    payment.approvedDifference && outstanding !== null
      ? line("Closeout balance after approved reconciliation", money((outstanding - (plannedJanuaryNet || pendingNet) + payment.approvedDifference) / 100)) : "",
    outstanding === null || !hasPending ? "" :
      line("Calculated ACH balance after recorded pending", money((outstanding - pendingNet + payment.approvedDifference) / 100))
  ].join("");
}
