import { NextRequest } from "next/server";
import { nyCalendarToday } from "@/lib/owner-request-dates";
import { allowCleaningAfterFinal, validProcessingDate, type Batch } from "@/lib/reporting/ach-records";
import { cleaningAccount } from "@/lib/eran-cleaning";
import { z } from "zod";
import { assertAdmin } from "@/lib/auth";
import { connectDb } from "@/lib/db";
import { cleaningPaymentKey, eranCleaningStartYear, usesEranCleaningSplit } from "@/lib/eran-cleaning";
import { fail, ok } from "@/lib/http";
import { loadOwnerPortal } from "@/lib/owner-portal";
import { LockedStatement, Owner } from "@/lib/models";

const schema = z.object({
  ownerId: z.string().regex(/^[a-f0-9]{24}$/i),
  year: z.number().int().min(eranCleaningStartYear).max(2100),
  month: z.number().int().min(1).max(12),
  processed: z.string().optional(),
  previousConfirmation: z.string().nullable(),
  amountCents: z.number().int().positive().max(10_000_000).nullable()
});

const problem = (message: string, status: number) => Object.assign(new Error(message), { status });

export async function POST(request: NextRequest) {
  try {
    const admin = assertAdmin(request);
    if (!request.headers.get("content-type")?.startsWith("application/json") ||
        request.headers.get("sec-fetch-site") === "cross-site") throw problem("Invalid request.", 403);
    const input = schema.safeParse(await request.json());
    if (!input.success) throw problem("Enter the amount of the confirmed cleaning payment.", 400);
    const { ownerId, year, month, amountCents } = input.data;
    const db = await connectDb();
    const period = cleaningPaymentKey(year, month);
    const { processed, previousConfirmation } = input.data;
    if (amountCents !== null && (!processed || !validProcessingDate(processed, period, nyCalendarToday()))) {
      throw problem("Enter the actual bank processing date, no earlier than this statement month and no later than today.", 400);
    }
    const owner = await Owner.findById(ownerId).select("name type").lean();
    if (!owner || !usesEranCleaningSplit(owner, year)) throw problem("Cleaning split is unavailable for this owner.", 404);
    if (await LockedStatement.exists({ ownerId, year, month, locked: true })) {
      throw problem("This statement is locked. Unlock it before changing its confirmed payment.", 409);
    }
    if (amountCents !== null) {
      const { report } = await loadOwnerPortal(ownerId, year, month);
      if (!report.cleaningSplit || amountCents > report.cleaningSplit.monthTotalCents) {
        throw problem("The confirmed amount cannot exceed cleaning fees for this statement month.", 400);
      }
    }
    const field = "cleaningPaymentConfirmations." + period;
    const ledger = db.connection.db!.collection<Batch>("ownerachconfirmations");
    await db.connection.transaction(async session => {
      const current = await Owner.findById(ownerId).select("name type cleaningPaymentConfirmations").session(session).lean();
      if (!current || !usesEranCleaningSplit(current, year)) throw problem("Owner unavailable.", 409);
      const previous = current.cleaningPaymentConfirmations?.[period];
      if ((previous?.confirmedAt ?? null) !== previousConfirmation ||
          await LockedStatement.exists({ ownerId, year, month, locked: true }).session(session)) {
        throw problem("This statement changed. Reload it before confirming.", 409);
      }
      const batch = await ledger.findOne({ _id: period }, { session });
      const existing = batch?.payments ?? [];
      if (previous?.processed || existing.some(r => !r.reversal && r.ownerId === ownerId && r.account === cleaningAccount))
        throw problem("Use Record return with a reason before replacing a processed ACH.", 409);
      if (processed && existing.some(r => r.ownerId === ownerId && r.account === cleaningAccount && r.reversal && processed < r.reversal.returned))
        throw problem("A replacement cannot precede the bank return.", 409);
      if (!allowCleaningAfterFinal(existing, ownerId, amountCents)) {
        throw problem("The remaining draft is already recorded. Review the payments before changing the split.", 409);
      }
      const payments = [...existing];
      const recordedAt = new Date();
      if (amountCents !== null && processed) payments.push({ ownerId, name: current.name, account: cleaningAccount,
        kind: "draft", amount: amountCents, processed, recordedAt, by: admin.id });
      await ledger.updateOne({ _id: period }, { $set: { year, month, payments } }, { session, upsert: true });
      await Owner.updateOne({ _id: ownerId }, amountCents === null ? { $unset: { [field]: "" } }
        : { $set: { [field]: { amountCents, processed, confirmedAt: recordedAt.toISOString() } } }, { session });
      await db.connection.db!.collection("cleaningconfirmationhistory").insertOne({
        ownerId, period, previous: previous ?? null, amountCents, processed: processed ?? null, recordedAt, by: admin.id
      }, { session });
    });
    return ok({ saved: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return fail(error);
  }
}
