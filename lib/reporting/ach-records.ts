import { cleaningAccount } from "../eran-cleaning";
import { forStatement, dateValue, type AnnualAchEntry } from "./annual-source-import";

export type Instruction = {
  ownerId: string; account: string; name: string; amount: number; kind: "draft" | "payout";
};
export type Recorded = Instruction & { processed: string; by: string; recordedAt: Date };
export type Batch = { _id: string; year: number; month: number; payments: Recorded[] };
export type Review = {
  year: number; month: number; today: string; ownerId?: string;
  lines: (Instruction & { status?: string })[];
};

export const keyOf = (row: Instruction) => row.ownerId + ":" + row.account;
export const periodKey = (year: number, month: number) => year + "-" + String(month).padStart(2, "0");

export function validProcessingDate(date: string, period: string, today: string) {
  return /^\d{4}-\d\d-\d\d$/.test(date) && date >= period + "-01" && date <= today &&
    Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
}

// Replace one matching bank row per confirmation, including a scheduled row
// that settled on a different day. Keep separate equal-value split payments.
export function mergedAch(ownerId: string, bank: AnnualAchEntry[], batches: Batch[]) {
  const remaining = [...bank];
  const manual: AnnualAchEntry[] = [];
  for (const batch of batches) {
    for (const row of batch.payments) {
      if (row.ownerId !== ownerId) continue;
      const [year, month, day] = row.processed.split("-");
      const date = [month, day, year].join("/");
      const timestamp = dateValue(date);
      const match = (e: AnnualAchEntry) => e.amount === row.amount && e.kind === row.kind;
      let i = remaining.findIndex(e => match(e) && e.timestamp === timestamp);
      if (i < 0) i = remaining.findIndex(e => match(e) && e.pending && forStatement(e, batch.year, batch.month));
      if (i >= 0) remaining.splice(i, 1);
      manual.push({ date, timestamp, amount: row.amount, kind: row.kind, pending: false, statementPeriod: batch._id, cleaningSplit: row.account === cleaningAccount });
    }
  }
  return [...remaining, ...manual];
}

export function reviewedLines(lines: Instruction[], recorded: Recorded[], bank: Record<string, AnnualAchEntry[]>, year: number, month: number) {
  return lines.map(line => {
    const prior = recorded.find(p => keyOf(p) === keyOf(line));
    const imported = bank[line.ownerId]?.filter(e => forStatement(e, year, month)) ?? [];
    const status = prior ? "Recorded " + prior.processed + (prior.kind !== line.kind || prior.amount !== line.amount
      ? " (" + prior.kind + " $" + (prior.amount / 100).toFixed(2) + ", instructions changed)" : "")
      : imported.some(e => !e.pending) ? "Bank activity on file - review"
      : imported.some(e => !lines.some(r => r.ownerId === line.ownerId && r.kind === e.kind && r.amount === e.amount))
        ? "Pending amount differs - review" : undefined;
    return { ...line, status };
  });
}

export function verifiedSelection(review: Review, selected: Instruction[], date: string) {
  if (!validProcessingDate(date, periodKey(review.year, review.month), review.today) ||
      !selected.length || new Set(selected.map(keyOf)).size !== selected.length) return null;
  const allowed = review.lines.filter(line => !line.status && selected.some(row =>
    keyOf(row) === keyOf(line) && row.kind === line.kind && row.amount === line.amount && row.name === line.name));
  return allowed.length === selected.length ? allowed : null;
}
