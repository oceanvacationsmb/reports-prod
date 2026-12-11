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
  const pendingFinal = hasVerifiedAch && payment.decemberPending && typeof payment.annual === "number" &&
    typeof payment.december === "number"
    ? Math.round(payment.annual * 100) - payment.processedNet : null;
  const effectiveDate = new Intl.DateTimeFormat("en-US", {
    month: "short", day: "numeric", year: "numeric", timeZone: "UTC"
  }).format(Date.UTC(year + 1, 0, 5));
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
    pendingFinal === null && payment.difference !== null && payment.difference > 0 && !payment.reconciled
      ? line("ACH overpayment credit", money(payment.difference / 100)) : "",
    pendingFinal === null || pendingFinal === 0 ? "" :
      line(`Final ACH ${pendingFinal < 0 ? "draft" : "payout"} pending · effective ${effectiveDate}`, money(pendingFinal / 100)),
    pendingFinal === null ? "" : line("ACH total including pending", money((payment.processedNet + pendingFinal) / 100)),
    payment.difference === null ? "" : line(pendingFinal === null ? "Remaining ACH balance" : "Remaining ACH balance after pending",
      money(pendingFinal !== null || payment.reconciled ? 0 : Math.max(0, -payment.difference) / 100))
  ].join("");
}
