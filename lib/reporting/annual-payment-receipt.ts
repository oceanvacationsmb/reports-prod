import { buildOwnerPaymentCheck, type AnnualAchEntry } from "@/lib/reporting/annual-source-import";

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
  return [
    !payment.reconciled && hasVerifiedAch && payment.decemberPending && typeof payment.december === "number" && payment.december !== 0
      ? line("Pending December excluded", money(-payment.december)) : "",
    !payment.reconciled && payment.difference ? line("ACH reconciliation adjustment", money(payment.difference / 100)) : "",
    line("Net ACH received", hasVerifiedAch ? money(payment.processedNet / 100) : "—"),
    line("Vrbo direct deposit received", typeof deposit === "number" ? money(deposit) : "—"),
    line("Total received", hasVerifiedAch && typeof deposit === "number"
      ? money(payment.processedNet / 100 + deposit) : "—"),
    payment.reconciled ? `<div data-annual-ach-receipt-row data-ach-reconciled><dt>Remaining ACH balance</dt><dd>${money(0)}</dd></div>` : ""
  ].join("");
}
