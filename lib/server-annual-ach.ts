import { cleaningAccount } from "@/lib/eran-cleaning";
import type { OwnerLike } from "@/lib/types";
import { connectDb } from "@/lib/db";
import { nyCalendarToday } from "@/lib/owner-request-dates";
import { validEffectiveDate, cancelRecording, type CancelInput, historyRow, paymentId, importedPayments, recordReturn, type ReturnInput, mergedAch, periodKey, reviewedLines, verifiedSelection, type Batch, type Instruction, type Review } from "@/lib/reporting/ach-records";
import type { AnnualAchEntry } from "@/lib/reporting/annual-source-import";
import { readAnnualSource } from "@/lib/annual-source-store";
import { LockedStatement, Owner, User } from "@/lib/models";
import { annualAchEntries, eligibleForAnnual1099, inspectAnnualCsv, type ImportOwner } from "@/lib/reporting/annual-source-import";
import { ownerPortalProperties } from "@/lib/reporting/report-options";

async function bankEntries(year: number, owners: ImportOwner[]): Promise<Record<string, AnnualAchEntry[]>> {
  const email = process.env.PRIMARY_ADMIN_EMAIL?.trim().toLowerCase();
  if (!email) return {};
  const account = await User.findOne({ email, role: "admin" }).select("_id").lean();
  if (!account) return {};
  const source = await readAnnualSource(String(account._id), year, "ach");
  if (!source) return {};
  const yearText = String(year);
  const allOwners = await Owner.find({ name: { $not: /^all properties$/i } })
    .select("name properties w9LegalName w9BusinessName archived").lean() as ImportOwner[];
  const includeEran = owners.some(owner => /^eran maron$/i.test(owner.name.trim()));
  const parsed = inspectAnnualCsv(source.content.toString("utf8"), "ach", yearText,
    allOwners.filter((owner) => eligibleForAnnual1099(owner.name) || (includeEran && /^eran maron$/i.test(owner.name.trim())))
      .map((owner) => ({ ...owner, _id: String(owner._id), properties: ownerPortalProperties(owner) })), new Date(), true, includeEran);
  return Object.fromEntries(owners.map((owner) => [owner._id,
    annualAchEntries(owner.name, yearText, parsed.achEntries[owner._id])]));
}

async function ledger() {
  return (await connectDb()).connection.db!.collection<Batch>("ownerachconfirmations");
}

export async function loadAnnualAchEntries(year: number, owners: ImportOwner[]): Promise<Record<string, AnnualAchEntry[]>> {
  const [bank, batches] = await Promise.all([
    bankEntries(year, owners),
    (await ledger()).find({ $or: [{ year }, { "payments.processed": { $regex: "^" + year + "-" } },
      { "payments.effective": { $regex: "^" + year + "-" } }],
      "payments.ownerId": { $in: owners.map(o => o._id) } }).toArray()
  ]);
  if (!batches.length) return bank;
  return Object.fromEntries(owners.map(o => [o._id, mergedAch(o._id, bank[o._id] || [], batches)
    .filter(e => !e.statementPeriod || e.statementPeriod.startsWith(year + "-") || new Date(e.timestamp).getFullYear() === year)]));
}

export async function reviewAch(year: number, month: number, ownerId: string | undefined, owners: (ImportOwner & Pick<OwnerLike, "cleaningPaymentConfirmations">)[],
  lines: Instruction[], adminId: string, confirmation?: { effective?: string; processed: string; selected: Instruction[] }, reversal?: ReturnInput | CancelInput): Promise<Review> {
  const collection = await ledger();
  const _id = periodKey(year, month);
  const [batch, bank] = await Promise.all([collection.findOne({ _id }), bankEntries(year, owners)]);
  const recorded = batch?.payments || [];
  const imports = [];
  const visible = owners.filter(o => !ownerId || o._id === ownerId);
  for (const owner of visible) {
    const split = recorded.find(row => !row.reversal && row.ownerId === owner._id && row.account === cleaningAccount);
    const saved = owner.cleaningPaymentConfirmations?.[_id];
    if (split?.amount !== (saved?.processed ? saved.amountCents : undefined) || split?.processed !== saved?.processed) {
      throw Object.assign(new Error("Cleaning confirmation changed. Reload the ACH instructions."), { status: 409 });
    }
    const remaining = mergedAch(owner._id, bank[owner._id] || [], batch ? [batch] : [])
      .filter(e => !e.statementPeriod);
    bank[owner._id] = remaining;
    imports.push(...importedPayments(owner._id, owner.name, remaining, year, month, recorded));
  }
  const history = [...recorded.filter(r => visible.some(o => o._id === r.ownerId)), ...imports];
  const review = { year, month, today: nyCalendarToday(), ownerId, history: history.map(historyRow),
    lines: reviewedLines(lines, recorded, bank, year, month) };
  for (const c of batch?.cancellations ?? []) {
    if (visible.some(o => o._id === c.original.ownerId)) {
      review.history.push({ ...historyRow(c.original), cancelled: c.cancelledAt.toISOString(), reason: c.reason });
    }
  }
  if (reversal) {
    const row = history.find(r => paymentId(r) === reversal.id);
    const stale = () => Object.assign(new Error("Payment changed. Refresh before recording a return."), { status: 409 });
    if (!row) throw stale();
    let payments: Batch["payments"];
    let cancellation: ReturnType<typeof cancelRecording>["cancellation"] | undefined;
    if ("period" in reversal) {
      if (!batch || !recorded.includes(row)) throw stale();
      ({ payments, cancellation } = cancelRecording(batch, reversal, adminId));
    } else {
      const updated = recordReturn(row, reversal, adminId, review.today);
      payments = recorded.includes(row) ? recorded.map(p => p === row ? updated : p) : [...recorded, updated];
    }
    const db = await connectDb();
    await db.connection.transaction(async session => {
      if (row.account === cleaningAccount) {
        const field = "cleaningPaymentConfirmations." + _id;
        if (await LockedStatement.exists({ ownerId: row.ownerId, year, month, locked: true }).session(session))
          throw Object.assign(new Error("Unlock the statement before changing this cleaning draft."), { status: 409 });
        const result = await Owner.updateOne({ _id: row.ownerId, [field + ".confirmedAt"]: row.recordedAt.toISOString() },
          { $unset: { [field]: "" } }, { session });
        if (!result.modifiedCount) throw stale();
      }
      if (!batch) await collection.insertOne({ _id, year, month, payments }, { session });
      else if (!(await collection.updateOne({ _id, payments: recorded }, {
        $set: { payments }, ...(cancellation ? { $push: { cancellations: cancellation } } : {})
      }, { session })).modifiedCount) throw stale();
    });
    // The caller reloads the instructions, including any changed cleaning balance.
    return { ...review, lines: [], history: [] };
  }
  if (!confirmation) return review;
  const { processed, selected, effective } = confirmation;
  const verified = verifiedSelection(review, selected, processed);
  if (!verified || (effective !== undefined && !validEffectiveDate(effective, processed, year, month))) throw Object.assign(new Error("Check the processing date and refresh the ACH instructions. No entries saved."), { status: 409 });
  const recordedAt = new Date();
  const payments = verified.map(({ ownerId, name, account, amount, kind }) =>
    ({ ownerId, name, account, amount, kind, processed, ...(effective ? { effective } : {}), recordedAt, by: adminId }));
  // A single atomic write for the selection. A concurrent confirmation invalidates this review.
  const conflict = () => Object.assign(new Error("Payments changed. Reload the instructions before confirming again."), { status: 409 });
  try {
    if (!batch) await collection.insertOne({ _id, year, month, payments });
    else {
      const result = await collection.updateOne({ _id, payments: recorded }, { $push: { payments: { $each: payments } } });
      if (result.modifiedCount !== 1) throw conflict();
    }
  } catch (error) {
    if ((error as { code?: number }).code === 11000) throw conflict();
    throw error;
  }
  return { ...review, history: [...review.history, ...payments.map(historyRow)], lines: reviewedLines(lines, [...recorded, ...payments], bank, year, month) };
}
