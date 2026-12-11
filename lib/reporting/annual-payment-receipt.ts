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
  const yearEndCredit = hasVerifiedAch && payment.decemberPending && typeof payment.december === "number" &&
    typeof payment.annual === "number" && payment.december < 0 && !payment.reconciled && payment.difference! <= 0
    ? Math.max(0, payment.processedNet - Math.round(payment.annual * 100)) : 0;
  const deposit = summary.directVrboDeposit;
  const showDirectVrbo = showsAnnualDirectVrbo(ownerName ?? "");
  return [
    line("ACH processed", hasVerifiedAch ? money(payment.processedNet / 100) : "—"),
    payment.decemberCredit ? line("December statement payout", money(Number(payment.december))) : "",
    payment.decemberCredit ? line("Adjustment/Credit (ACH already paid)", money(-payment.decemberCredit / 100)) : "",
    payment.decemberCredit ? line("December payout remaining", money(Number(payment.december) - payment.decemberCredit / 100)) : "",
    showDirectVrbo ? line("Vrbo direct deposit received", typeof deposit === "number" ? money(deposit) : "—") : "",
    showDirectVrbo ? line("Total received", hasVerifiedAch && typeof deposit === "number"
      ? money(payment.processedNet / 100 + deposit) : "—") : "",
    payment.difference !== null && payment.difference > 0 && !payment.reconciled
      ? line("ACH overpayment credit", money(payment.difference / 100)) : "",
    yearEndCredit ? line("ACH balance before December", money(Math.max(0, -payment.difference!) / 100)) : "",
    yearEndCredit ? line("Pending December statement", money(Number(payment.december))) : "",
    yearEndCredit ? line("Year-end ACH overpayment credit", money(yearEndCredit / 100)) : "",
    payment.difference === null ? "" : line("Remaining ACH balance",
      money(payment.reconciled || yearEndCredit ? 0 : Math.max(0, -payment.difference) / 100))
  ].join("");
}
