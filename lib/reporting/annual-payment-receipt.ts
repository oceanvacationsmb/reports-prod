import { buildOwnerPaymentCheck, showsAnnualDirectVrbo, type AnnualAchEntry } from "@/lib/reporting/annual-source-import";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const money = (amount: number) => usd.format(amount || 0);

export function annualPaymentReceiptHtml(
  year: number,
  summary: Record<string, number | string>,
  entries: AnnualAchEntry[],
  ownerName?: string
) {
  const payment = buildOwnerPaymentCheck(year, summary, entries, ownerName);
  const hasVerifiedAch = payment.difference !== null;
  const line = (label: string, value: string) => `<div data-annual-ach-receipt-row><dt>${label}</dt><dd>${value}</dd></div>`;
  const deposit = summary.directVrboDeposit;
  const showDirectVrbo = showsAnnualDirectVrbo(ownerName ?? "");
  return [
    !payment.reconciled && hasVerifiedAch && payment.decemberPending && typeof payment.december === "number" && payment.december !== 0
      ? line("Pending December excluded", money(-payment.december)) : "",
    line("ACH processed", hasVerifiedAch ? money(payment.processedNet / 100) : "—"),
    payment.decemberCredit ? line("December statement payout", money(Number(payment.december))) : "",
    payment.decemberCredit ? line("Adjustment/Credit (ACH already paid)", money(-payment.decemberCredit / 100)) : "",
    payment.decemberCredit ? line("December payout remaining", money(Number(payment.december) - payment.decemberCredit / 100)) : "",
    showDirectVrbo ? line("Vrbo direct deposit received", typeof deposit === "number" ? money(deposit) : "—") : "",
    showDirectVrbo ? line("Total received", hasVerifiedAch && typeof deposit === "number"
      ? money(payment.processedNet / 100 + deposit) : "—") : "",
    payment.difference === null ? "" : line("Remaining ACH balance",
      money(payment.reconciled ? 0 : Math.max(0, -payment.difference) / 100))
  ].join("");
}
