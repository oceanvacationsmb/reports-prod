import { buildOwnerPaymentCheck, type AnnualAchEntry } from "@/lib/reporting/annual-source-import";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const money = (amount: number) => usd.format(amount || 0);

export function annualPaymentCode(difference: number) {
  const overpaid = difference > 0;
  return `<span class="annual-ach-code ${overpaid ? "ovp" : "udp"}">${overpaid ? "OVP +" : "UDP "}${money(difference / 100)}</span>`;
}

export function annualPaymentReceiptHtml(
  year: number,
  summary: Record<string, number | string>,
  entries: AnnualAchEntry[],
  waiver?: number,
  ownerName?: string
) {
  const payment = buildOwnerPaymentCheck(year, summary, entries, ownerName);
  const hasVerifiedAch = payment.difference !== null;
  const line = (label: string, value: string) => `<div data-annual-ach-receipt-row><dt>${label}</dt><dd>${value}</dd></div>`;
  const deposit = summary.directVrboDeposit;
  return [
    line("Verified net ACH", hasVerifiedAch ? money(-payment.processedNet / 100) : "—"),
    line("Pending December excluded", hasVerifiedAch && payment.decemberPending && typeof payment.december === "number"
      ? money(-payment.december) : "—"),
    payment.difference === null ? "" : payment.reconciled
      ? line("Approved ACH reconciliation adjustment", money(payment.difference / 100)) + line("Remaining ACH balance", money(0))
      : payment.difference > 0 && waiver === payment.difference
      ? line("Overpayment waived", money(payment.difference / 100)) + line("Remaining ACH balance", `✓ ${money(0)}`)
      : payment.difference < 0 ? line("Amount due to owner", money(-payment.difference / 100))
      : payment.difference ? line("ACH difference", annualPaymentCode(payment.difference)) : "",
    line("Net ACH received", hasVerifiedAch ? money(payment.processedNet / 100) : "—"),
    line("Vrbo direct deposit received", typeof deposit === "number" ? money(deposit) : "—"),
    line("Total received", hasVerifiedAch && typeof deposit === "number"
      ? money(payment.processedNet / 100 + deposit) : "—")
  ].join("");
}
