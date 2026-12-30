import { NextRequest } from "next/server";
import { z } from "zod";
import { assertAdmin, assertOwnerAccess, assertUser, hashPassword } from "@/lib/auth";
import { connectDb } from "@/lib/db";
import { Owner, User } from "@/lib/models";
import { asPlain, fail, ok } from "@/lib/http";
import { normalizeOwnerRateInput } from "@/lib/reporting/rates";
import { ownerTinUpdate, ownerW9Fields, readOwnerTin } from "@/lib/owner-w9";
import { ensurePropertyTaxSettings } from "@/lib/ensure-property-tax-settings";

const taxFlags = z.object({
  SC: z.boolean().optional(),
  MB: z.boolean().optional(),
  NMB: z.boolean().optional(),
  SSB: z.boolean().optional(),
  HC: z.boolean().optional(),
  GTC: z.boolean().optional()
});

const patchSchema = z.object({
  ...ownerW9Fields,
  portalGreetingName: z.string().trim().max(80).optional(),
  allowDetailedStatement: z.boolean().optional(),
  allowDetailedAnnualStatement: z.boolean().optional(),
  allowStatementGrossSummary: z.boolean().optional(),
  reportVisibilityConfigured: z.boolean().optional(),
  grossViewEnabled: z.boolean().optional(),
  mailingAddress: z.string().trim().max(500).optional(),
  archived: z.boolean().optional(),
  name: z.string().min(1).optional(),
  email: z.string().optional(),
  type: z.enum(["draft", "payout", "split"]).optional(),
  percent: z.coerce.number().optional(),
  managementStartMonth: z.string().regex(/^(?:\d{4}-(?:0[1-9]|1[0-2]))?$/).optional(),
  projectedRevenue: z.number().finite().nonnegative().optional(),
  propertyRevenueProjections: z.array(z.object({
    property: z.string().trim().min(1), amount: z.number().finite().nonnegative()
  })).optional(),
  salesFeePercent: z.coerce.number().optional(),
  splitOwnerPercent: z.coerce.number().optional(),
  cleaningFee: z.coerce.number().optional(),
  propertyOwnerStayCleaningFees: z.array(z.object({ property: z.string().trim().min(1), amount: z.number().finite().nonnegative() })).optional(),
  cleaningCaps: z.array(z.object({ property: z.string().optional(), maxAmount: z.coerce.number() })).optional(),
  taxFlags: taxFlags.optional(),
  guestyReportUrl: z.string().optional(),
  guestyAllPropertiesUrl: z.string().optional(),
  properties: z.array(z.string()).optional(),
  recurringCharges: z.array(z.object({ label: z.string(), amount: z.coerce.number() })).optional(),
  monthlyRecurringCharges: z.array(z.object({ month: z.coerce.number(), label: z.string(), amount: z.coerce.number() })).optional(),
  specificDateRecurringCharges: z.array(z.object({ month: z.coerce.number(), day: z.coerce.number(), label: z.string(), amount: z.coerce.number() })).optional(),
  dateRangeRecurringCharges: z.array(z.object({ startDate: z.string(), endDate: z.string(), schedule: z.enum(["", "monthly", "annual"]).optional().transform((value) => value || undefined), label: z.string(), amount: z.coerce.number() })).optional(),
  portalPassword: z.string().min(10).refine((value) => Buffer.byteLength(value, "utf8") <= 72, "Use a password of at most 72 bytes.").optional().or(z.literal(""))
});

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (req.nextUrl.searchParams.get("w9") === "full") {
      assertAdmin(req);
      await connectDb();
      const owner = await Owner.findById(id).select("+w9TinType +w9TinEncrypted").lean();
      if (!owner) throw Object.assign(new Error("Owner not found."), { status: 404 });
      return ok({ taxId: readOwnerTin(owner) }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const user = assertUser(req);
    assertOwnerAccess(user, id);
    await connectDb();
    const owner = await Owner.findById(id).lean();
    if (!owner) throw Object.assign(new Error("Owner not found."), { status: 404 });
    return ok({ owner: asPlain(owner) });
  } catch (error) {
    return fail(error);
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    assertAdmin(req);
    await connectDb();
    const body = patchSchema.parse(normalizeOwnerRateInput(await req.json()));
    const { portalPassword, w9Tin, w9TinType, ...updates } = body;
    const taxUpdate = ownerTinUpdate(w9Tin, w9TinType);
    const portalEmail = portalPassword ? (updates.email ?? (await Owner.findById(id).select("email").lean())?.email)?.trim().toLowerCase() : undefined;
    if (portalPassword) {
      if (!portalEmail) throw Object.assign(new Error("Enter an owner email before setting a portal password."), { status: 400 });
      const login = await User.findOne({ email: portalEmail }).select("role ownerId").lean();
      if (login && (login.role !== "owner" || String(login.ownerId) !== id)) {
        throw Object.assign(new Error("This email already belongs to another login."), { status: 409 });
      }
    }
    const owner = await Owner.findByIdAndUpdate(id, { $set: { ...updates, ...taxUpdate } }, { new: true })
      .select("+w9TinType +w9TinLast4").lean();
    if (!owner) throw Object.assign(new Error("Owner not found."), { status: 404 });
    await ensurePropertyTaxSettings(owner.properties || []);
    if ((updates.w9LegalName !== undefined && (owner.w9LegalName || "") !== updates.w9LegalName) ||
        (updates.w9BusinessName !== undefined && (owner.w9BusinessName || "") !== updates.w9BusinessName) ||
        (w9Tin && (owner.w9TinLast4 !== taxUpdate.w9TinLast4 || owner.w9TinType !== w9TinType))) {
      throw new Error("W-9 information did not save. Restart the local preview and try again.");
    }

    if (portalPassword && portalEmail) {
      await User.updateOne(
        { email: portalEmail, role: "owner", ownerId: owner._id },
        {
          $set: {
            email: portalEmail,
            passwordHash: await hashPassword(portalPassword),
            role: "owner",
            ownerId: owner._id,
            displayName: owner.name
          }
        },
        { upsert: true }
      );
    }

    return ok({ owner: asPlain(owner) });
  } catch (error) {
    return fail(error);
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    assertAdmin(req);
    await connectDb();
    await Owner.deleteOne({ _id: id });
    await User.deleteMany({ ownerId: id });
    return ok({ ok: true });
  } catch (error) {
    return fail(error);
  }
}
