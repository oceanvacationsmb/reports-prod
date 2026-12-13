import { connectDb } from "@/lib/db";
import { nyCalendarToday } from "@/lib/owner-request-dates";
import { mergedAch, periodKey, reviewedLines, verifiedSelection, type Batch, type Instruction, type Review } from "@/lib/reporting/ach-records";
import type { AnnualAchEntry } from "@/lib/reporting/annual-source-import";
import { readAnnualSource } from "@/lib/annual-source-store";
import { Owner, User } from "@/lib/models";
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
    (await ledger()).find({ $or: [{ year }, { "payments.processed": { $regex: "^" + year + "-" } }],
      "payments.ownerId": { $in: owners.map(o => o._id) } }).toArray()
  ]);
  if (!batches.length) return bank;
  return Object.fromEntries(owners.map(o => [o._id, mergedAch(o._id, bank[o._id] || [], batches)
    .filter(e => !e.statementPeriod || e.statementPeriod.startsWith(year + "-") || new Date(e.timestamp).getFullYear() === year)]));
}

export async function reviewAch(year: number, month: number, ownerId: string | undefined, owners: ImportOwner[],
  lines: Instruction[], adminId: string, confirmation?: { processed: string; selected: Instruction[] }): Promise<Review> {
  const collection = await ledger();
  const _id = periodKey(year, month);
  const [batch, bank] = await Promise.all([collection.findOne({ _id }), bankEntries(year, owners)]);
  const recorded = batch?.payments || [];
  const review = { year, month, today: nyCalendarToday(), ownerId, lines: reviewedLines(lines, recorded, bank, year, month) };
  if (!confirmation) return review;
  const { processed, selected } = confirmation;
  const verified = verifiedSelection(review, selected, processed);
  if (!verified) throw Object.assign(new Error("Check the processing date and refresh the ACH instructions. No entries saved."), { status: 409 });
  const recordedAt = new Date();
  const payments = verified.map(({ ownerId, name, account, amount, kind }) =>
    ({ ownerId, name, account, amount, kind, processed, recordedAt, by: adminId }));
  // A single atomic write for the selection. A concurrent confirmation invalidates this review.
  const conflict = () => Object.assign(new Error("Payments changed. Reload the instructions before confirming again."), { status: 409 });
  try {
    if (!batch) await collection.insertOne({ _id, year, month, payments });
    else {
      const result = await collection.updateOne({ _id, payments: { $size: recorded.length } }, { $push: { payments: { $each: payments } } });
      if (result.modifiedCount !== 1) throw conflict();
    }
  } catch (error) {
    if ((error as { code?: number }).code === 11000) throw conflict();
    throw error;
  }
  return { ...review, lines: reviewedLines(lines, [...recorded, ...payments], bank, year, month) };
}
