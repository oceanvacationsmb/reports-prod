import { cleaningAccount } from "../eran-cleaning";
import { forStatement, dateValue, type AnnualAchEntry } from "./annual-source-import";

export type Instruction = {
  ownerId: string; account: string; name: string; amount: number; kind: "draft" | "payout"; exportHold?: string;
};
export type Recorded = Instruction & { effective?: string; processed: string; by: string; recordedAt: Date; bankId?: string;
  reversal?: { returned: string; reason: string; returnedAt: Date; returnedBy: string } };
export type ReturnInput = { id: string; returned: string; reason: string; confirmed: true };
export type CancelInput = { id: string; period: string; reason: string; confirmed: true };
export type Cancellation = { original: Recorded; reason: string; cancelledAt: Date; cancelledBy: string };
export type History = Instruction & { effective?: string; id: string; cancelled?: string; imported?: boolean; processed: string; returned?: string; reason?: string };
export function paymentId(row: Recorded) {
  return row.bankId || keyOf(row) + ":" + row.recordedAt.toISOString();
}
export function historyRow(row: Recorded): History {
  const { ownerId, name, account, amount, kind, processed } = row;
  return { ownerId, name, account, amount, kind, processed, effective: row.effective, id: paymentId(row), imported: !!row.bankId,
    returned: row.reversal?.returned, reason: row.reversal?.reason };
}

export function recordReturn(row: Recorded, input: ReturnInput, admin: string, today: string): Recorded {
  if (!input.confirmed || !input.reason.trim() || input.reason.trim().length > 300 ||
      row.reversal || paymentId(row) !== input.id || input.returned < row.processed ||
      !validProcessingDate(input.returned, row.processed.slice(0, 7), today)) {
    throw Object.assign(new Error("Check the return date and reason, then refresh the payment."), { status: 409 });
  }
  return { ...row, reversal: { returned: input.returned, reason: input.reason.trim(), returnedAt: new Date(), returnedBy: admin } };
};
export type Batch = { _id: string; year: number; month: number; payments: Recorded[]; cancellations?: Cancellation[] };

export function cancelRecording(batch: Batch, input: CancelInput, admin: string) {
  const matches = batch.payments.filter(p => paymentId(p) === input.id);
  const original = matches[0];
  if (!input.confirmed || batch._id !== input.period || input.period !== periodKey(batch.year, batch.month) ||
      matches.length !== 1 || original.bankId || original.reversal || !input.reason.trim() || input.reason.trim().length > 300) {
    throw Object.assign(new Error("Check the month and payment status before cancelling this entry."), { status: 409 });
  }
  const cancellation: Cancellation = { original, reason: input.reason.trim(), cancelledAt: new Date(), cancelledBy: admin };
  return { payments: batch.payments.filter(p => p !== original), cancellation };
}
export type Review = {
  year: number; month: number; today: string; ownerId?: string;
  history?: History[];
  lines: (Instruction & { status?: string })[];
};

export const keyOf = (row: Instruction) => row.ownerId + ":" + row.account;
export const periodKey = (year: number, month: number) => year + "-" + String(month).padStart(2, "0");

export function validProcessingDate(date: string, period: string, today: string) {
  return /^\d{4}-\d\d-\d\d$/.test(date) && date >= period + "-01" && date <= today &&
    Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
}

// A submitted batch may close a statement before its bank effective date.
export function validEffectiveDate(effective: string, submitted: string, year: number, month: number) {
  const next = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 7);
  return validProcessingDate(effective, next, next + "-31") && effective >= submitted;
}

// Replace one matching bank row per confirmation, including a scheduled row
// that settled on a different day. Keep separate equal-value split payments.
export function mergedAch(ownerId: string, bank: AnnualAchEntry[], batches: Batch[]) {
  const remaining = [...bank];
  const manual: AnnualAchEntry[] = [];
  for (const batch of batches) {
    for (const row of batch.payments) {
      if (row.ownerId !== ownerId) continue;
      const [year, month, day] = (row.effective || row.processed).split("-");
      const date = [month, day, year].join("/");
      const timestamp = dateValue(date);
      const match = (e: AnnualAchEntry) => e.amount === row.amount && e.kind === row.kind;
      let i = remaining.findIndex(e => match(e) && e.timestamp === timestamp);
      if (i < 0) i = remaining.findIndex(e => match(e) && e.pending && forStatement(e, batch.year, batch.month));
      if (i >= 0) remaining.splice(i, 1);
      manual.push({ ...(row.effective ? { submitted: row.processed } : {}), ...(row.reversal ? { returned: row.reversal.returned } : {}), date, timestamp, amount: row.amount, kind: row.kind, pending: false, statementPeriod: batch._id, cleaningSplit: row.account === cleaningAccount });
    }
  }
  return [...remaining, ...manual];
}

// Skip previously returned IDs when several imported payments are identical.
export function importedPayments(ownerId: string, name: string, remaining: AnnualAchEntry[], year: number, month: number, stored: Recorded[]): Recorded[] {
  const counts = new Map<string, number>();
  return remaining.filter(e => !e.pending && !e.statementPeriod && forStatement(e, year, month)).map(e => {
    const d = new Date(e.timestamp);
    const processed = periodKey(d.getFullYear(), d.getMonth() + 1) + "-" + String(d.getDate()).padStart(2, "0");
    const key = ["bank", ownerId, processed, e.kind, e.amount].join(":");
    let n = (counts.get(key) || 0) + 1;
    while (stored.some(r => r.bankId === key + ":" + n)) n++;
    counts.set(key, n);
    return { ownerId, name, account: "Bank import", kind: e.kind, amount: e.amount, processed,
      recordedAt: d, by: "import", bankId: key + ":" + n };
  });
}

// A settled final draft must stay intact. Only replace the returned split itself.
export function allowCleaningAfterFinal(rows: Recorded[], ownerId: string, amount: number | null) {
  const ownerRows = rows.filter(r => r.ownerId === ownerId);
  if (!ownerRows.some(r => !r.reversal && r.account !== cleaningAccount)) return true;
  const latestSplit = ownerRows.filter(r => r.account === cleaningAccount).at(-1);
  return !!latestSplit?.reversal && latestSplit.amount === amount;
}

export function reviewedLines(lines: Instruction[], recorded: Recorded[], bank: Record<string, AnnualAchEntry[]>, year: number, month: number) {
  return lines.map(line => {
    const prior = recorded.find(p => !p.reversal && keyOf(p) === keyOf(line));
    const imported = bank[line.ownerId]?.filter(e => !e.returned && forStatement(e, year, month)) ?? [];
    const status = prior ? "Recorded " + prior.processed + (prior.kind !== line.kind || prior.amount !== line.amount
      ? " (" + prior.kind + " $" + (prior.amount / 100).toFixed(2) + ", instructions changed)" : "")
      : imported.some(e => !e.pending) ? "Bank activity on file - review"
      : imported.some(e => !lines.some(r => r.ownerId === line.ownerId && r.kind === e.kind && r.amount === e.amount))
        ? "Pending amount differs - review" : undefined;
    // A pending bank entry can be confirmed later, but must not be sent again.
    const exportHold = line.exportHold || (imported.some(e => e.pending) ? "Pending at bank" : undefined);
    return { ...line, status, ...(exportHold ? { exportHold } : {}) };
  });
}

export function verifiedSelection(review: Review, selected: Instruction[], date: string) {
  if (!validProcessingDate(date, periodKey(review.year, review.month), review.today) ||
      review.history?.some(h => h.returned && date < h.returned && selected.some(s => keyOf(s) === keyOf(h))) ||
      !selected.length || new Set(selected.map(keyOf)).size !== selected.length) return null;
  const allowed = review.lines.filter(line => !line.status && selected.some(row =>
    keyOf(row) === keyOf(line) && row.kind === line.kind && row.amount === line.amount && row.name === line.name));
  return allowed.length === selected.length ? allowed : null;
}
