import { buildOwnerPaymentCheck, type AnnualAchEntry } from "@/lib/reporting/annual-source-import";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const money = (amount: number) => usd.format(amount || 0);

// 2026 approval scope: account, original net, ACH before January, existing adjustment, signed cent.
// Keep these fixed when January settles. A changed statement or prior ledger requires review.
const approvedRounding: ReadonlyArray<readonly [RegExp, number, number, number, number]> = [
  [/^(11313carl|carlhrichards)$/, 5173918, 5178419, 0, 1],
  [/^3104jacobzroya$/, 8930220, 8943719, 0, -1],
  [/^ghorevocabletrust$/, 5385407, 5936491, 551083, 1],
  [/^kobi50812$/, 3488623, 3510624, 0, 1],
  [/^214gtigrouptal$/, 2608893, 2637392, 0, -1],
  [/^214gtigrouptal$/, 2637393, 2637392, 0, -1],
  [/^469cass?af$/, 679114, 679115, 0, 1]
];

export function annualPaymentReceiptHtml(
  year: number,
  summary: Record<string, number | string>,
  entries: AnnualAchEntry[],
  ownerName?: string,
  includeJanuaryCloseout = false,
  overview = false,
  accountName = ownerName,
  adjustmentsOnly = false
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
  // Signed additions to the statement net. Never turn an unexplained ACH gap into a credit.
  const base = typeof payment.annual === "number" ? Math.round(payment.annual * 100) : null;
  const beforeRounding = payment.ownerCredit + waivedRecovery + payment.approvedDifference;
  const prior = processedNet - payment.months[11].net;
  const key = (accountName || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const penny = year === 2026 && hasProcessed && base !== null
    ? approvedRounding.find(([account, net, paid, adjustment, cent]) =>
        account.test(key) && base === net && prior === paid && beforeRounding === adjustment &&
        paid + (payment.lastMonth === 12 && typeof payment.december === "number"
          ? Math.round(payment.december * 100) : 0) === net + adjustment + cent)?.[4] ?? 0
    : 0;
  const adjusted = beforeRounding + penny;
  const finalNet = base === null ? null : base + adjusted;
  const adjustmentRows = [
    payment.ownerCredit ? line("Prior-period owner credit", money(payment.ownerCredit / 100)) : "",
    payment.approvedDifference ? line("Previously approved ACH reconciliation", money(payment.approvedDifference / 100)) : "",
    waivedRecovery ? line("Approved overpayment recovery waived", money(waivedRecovery / 100)) : "",
    penny ? line("Approved rounding adjustment", money(penny / 100)) : "",
    adjusted && finalNet !== null ? line("Final net to owner after adjustments", money(finalNet / 100)) : ""
  ].join("");
  if (adjustmentsOnly) return adjustmentRows;
  const remaining = finalNet === null || !hasProcessed ? null :
    finalNet - processedNet - pendingNet - plannedJanuaryNet;
  const payments = [
    adjustmentRows,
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
  if (adjusted && remaining !== null) {
    const label = hasPending ? "Calculated ACH balance after recorded pending"
      : payment.approvedDifference ? "Closeout balance after approved reconciliation"
      : plannedJanuaryNet ? "Remaining balance after planned Jan 5 ACH" : "Closeout balance";
    return payments + line(label, money(remaining / 100));
  }
  if (overview) return payments;
  return payments + [
    plannedJanuaryNet && remaining !== null
      ? line("Remaining balance after planned Jan 5 ACH", money(remaining / 100)) : "",
    outstanding === null ? "" : line(decemberDraft ? "Calculated full-year ACH balance" : "Calculated ACH balance", money(outstanding / 100)),
    hasPending && remaining !== null ? line("Calculated ACH balance after recorded pending", money(remaining / 100)) : ""
  ].join("");
}
