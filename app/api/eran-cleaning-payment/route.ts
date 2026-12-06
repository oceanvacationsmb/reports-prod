import { NextRequest } from "next/server";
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
  amountCents: z.number().int().positive().max(10_000_000).nullable()
});

const problem = (message: string, status: number) => Object.assign(new Error(message), { status });

export async function POST(request: NextRequest) {
  try {
    assertAdmin(request);
    const input = schema.safeParse(await request.json());
    if (!input.success) throw problem("Enter the amount of the confirmed cleaning payment.", 400);
    const { ownerId, year, month, amountCents } = input.data;
    await connectDb();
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
    const field = `cleaningPaymentConfirmations.${cleaningPaymentKey(year, month)}`;
    await Owner.updateOne({ _id: ownerId }, amountCents === null ? { $unset: { [field]: "" } }
      : { $set: { [field]: { amountCents, confirmedAt: new Date().toISOString() } } });
    return ok({ saved: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return fail(error);
  }
}
