import type { FinalMonthInput } from "../locked-statements";
import type { ExpenseLike } from "../types";

// Approved one-time 2026 corrections. Never infer a credit from a bank difference.
function approval(name: string, year: number, month: number) {
  if (year !== 2026) return;
  const key = name.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  if (key === "214gtigrouptal" && month === 12) return { amount: 285, label: "Approved December closeout credit" };
  if (key === "11315jesse" && month === 11) return { amount: 385, label: "Credit for charges after management ended" };
}

export function creditedRecurring(name: string, year: number, month: number, items: ExpenseLike[]) {
  const credit = approval(name, year, month);
  if (!credit || !items.length || items.some(item => item.amount < 0) ||
      items.reduce((sum, item) => sum + Math.round(item.amount * 100), 0) !== credit.amount * 100) return items;
  return [...items, { ownerId: items[0].ownerId, year, month, property: "Recurring", type: credit.label,
    amount: -credit.amount, vendor: "Ocean Vacations", notes: "One-time owner credit" }];
}

// Keep the signed original intact. This is a separate credit on the current copy.
export function creditedLock<T extends FinalMonthInput>(name: string, lock: T): T {
  const credit = approval(name, lock.year, lock.month);
  const t = lock.totals;
  if (!credit || t.recurringCharges !== credit.amount || t.ownerPayout !== -credit.amount ||
      t.netAccommodation || t.pmc || t.expenses || t.ownerStay || lock.expenses?.length) return lock;
  const items = lock.recurring?.length ? lock.recurring : [{ label: "Original recurring charges", amount: credit.amount }];
  if (items.some(line => line.amount < 0) || items.reduce((sum, line) => sum + Math.round(line.amount * 100), 0) !== credit.amount * 100) return lock;
  return { ...lock, totals: { ...t, recurringCharges: 0, ownerPayout: 0 },
    recurring: [...items, { label: credit.label, amount: -credit.amount, property: "Recurring" }] };
}

export function creditedCopy(name: string, lock: FinalMonthInput, html: string) {
  const updated = creditedLock(name, lock);
  if (updated === lock) return html;
  const credit = approval(name, lock.year, lock.month)!;
  const price = "$" + credit.amount.toFixed(2);
  const charge = /<dt>Recurring Charges<\/dt>\s*<dd>([^<]+)<\/dd>/i;
  const net = /<dt>Net To Owner<\/dt>\s*<dd>([^<]+)<\/dd>/i;
  if (html.match(charge)?.[1] !== "-" + price || html.match(net)?.[1] !== "-" + price)
    throw new Error("Review the original recurring charge before applying the closeout credit.");
  return html.replace(charge, () => "<dt>Original recurring charges</dt><dd>-" + price +
    "</dd></div><div><dt>" + credit.label + "</dt><dd>" + price +
    "</dd></div><div><dt>Recurring Charges</dt><dd>$0.00</dd>")
    .replace(net, () => "<dt>Net To Owner</dt><dd>$0.00</dd>");
}
