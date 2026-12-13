import type { OwnerLike } from "@/lib/types";

export const cleaningAccount = "Mid-month cleaning";
export const eranCleaningStartYear = 2027;
export type CleaningPaymentSplit = {
  year: number;
  month: number;
  midMonthDueDate: string;
  finalDueDate: string;
  monthTotalCents: number;
  firstPaymentCents: number;
  confirmedCents: number | null;
  processed?: string;
  confirmedAt?: string;
};

export function usesEranCleaningSplit(owner: Pick<OwnerLike, "name" | "type">, year: number) {
  return year >= eranCleaningStartYear && owner.type === "draft" && owner.name.trim().toUpperCase() === "ERAN MARON";
}

export function cleaningPaymentKey(year: number, month: number) {
  return `${year}-${String(month).padStart(2, "0")}`;
}

export function confirmedCleaningPayment(owner: OwnerLike, year: number, month?: number) {
  if (!usesEranCleaningSplit(owner, year)) return 0;
  if (month) return (owner.cleaningPaymentConfirmations?.[cleaningPaymentKey(year, month)]?.amountCents ?? 0) / 100;
  return Object.entries(owner.cleaningPaymentConfirmations ?? {}).reduce((sum, [key, value]) =>
    sum + (key.startsWith(`${year}-`) ? value.amountCents : 0), 0) / 100;
}

export function eranCleaningReminderPeriod(today: string) {
  const [year, , day] = today.split("-").map(Number);
  return year >= eranCleaningStartYear && day >= 10 && day <= 15 ? today.slice(0, 7) : "";
}
