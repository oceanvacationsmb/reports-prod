import { previewReportVisibility } from "@/lib/owner-report-visibility";
import { NextRequest } from "next/server";
import { z } from "zod";
import { assertAdmin, assertUser, hashPassword, isPrimaryAdmin } from "@/lib/auth";
import { connectDb } from "@/lib/db";
import { Owner, User } from "@/lib/models";
import { asPlain, fail, ok } from "@/lib/http";
import { normalizeOwnerRateInput } from "@/lib/reporting/rates";
import { ownerTinUpdate, ownerW9Fields } from "@/lib/owner-w9";

const charge = z.object({ label: z.string(), amount: z.coerce.number() });
const taxFlags = z.object({
  SC: z.boolean().optional(),
  MB: z.boolean().optional(),
  NMB: z.boolean().optional(),
  SSB: z.boolean().optional(),
  HC: z.boolean().optional(),
  GTC: z.boolean().optional()
}).default({});

const ownerSchema = z.object({
  ...ownerW9Fields,
  portalGreetingName: z.string().trim().max(80).optional(),
  allowDetailedStatement: z.boolean().optional(),
  allowDetailedAnnualStatement: z.boolean().optional(),
  allowStatementGrossSummary: z.boolean().optional(),
  reportVisibilityConfigured: z.boolean().optional(),
  mailingAddress: z.string().trim().max(500).optional(),
  name: z.string().min(1),
  email: z.string().optional().default(""),
  type: z.enum(["draft", "payout", "split"]).default("draft"),
  percent: z.coerce.number().default(0),
  projectedRevenue: z.number().finite().nonnegative().optional(),
  propertyRevenueProjections: z.array(z.object({
    property: z.string().trim().min(1), amount: z.number().finite().nonnegative()
  })).optional(),
  salesFeePercent: z.coerce.number().default(0),
  splitOwnerPercent: z.coerce.number().default(0),
  cleaningFee: z.coerce.number().default(0),
  propertyOwnerStayCleaningFees: z.array(z.object({ property: z.string().trim().min(1), amount: z.number().finite().nonnegative() })).optional(),
  cleaningCaps: z.array(z.object({ property: z.string().optional(), maxAmount: z.coerce.number() })).default([]),
  taxFlags,
  guestyReportUrl: z.string().optional().default(""),
  guestyAllPropertiesUrl: z.string().optional().default(""),
  properties: z.array(z.string()).default([]),
  recurringCharges: z.array(charge).default([]),
  monthlyRecurringCharges: z.array(charge.extend({ month: z.coerce.number() })).default([]),
  specificDateRecurringCharges: z.array(charge.extend({ month: z.coerce.number(), day: z.coerce.number() })).default([]),
  dateRangeRecurringCharges: z.array(charge.extend({ startDate: z.string(), endDate: z.string(), schedule: z.enum(["", "monthly", "annual"]).optional().transform((value) => value || undefined) })).default([]),
  portalPassword: z.string().min(10).refine((value) => Buffer.byteLength(value, "utf8") <= 72, "Use a password of at most 72 bytes.").optional().or(z.literal(""))
});

export async function GET(req: NextRequest) {
  try {
    const user = assertUser(req);
    await connectDb();
    const owners = isPrimaryAdmin(user)
      ? await Owner.find().select("+w9TinType +w9TinLast4").sort({ name: 1 }).lean()
      : user.ownerId
        ? await Owner.find({ _id: user.ownerId }).lean()
        : [];
    return ok({ owners: asPlain(owners.map((owner: { name?: string; reportVisibilityConfigured?: boolean }) =>
      previewReportVisibility(owner) ? { ...owner, allowDetailedStatement: true, allowDetailedAnnualStatement: true, allowStatementGrossSummary: true } : owner)) });
  } catch (error) {
    return fail(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    assertAdmin(req);
    await connectDb();
    const body = ownerSchema.parse(normalizeOwnerRateInput(await req.json()));
    const { portalPassword, w9Tin, w9TinType, ...ownerData } = body;
    const portalEmail = portalPassword ? body.email?.trim().toLowerCase() : undefined;
    if (portalPassword) {
      if (!portalEmail) throw Object.assign(new Error("Enter an owner email before setting a portal password."), { status: 400 });
      const login = await User.findOne({ email: portalEmail }).select("role ownerId").lean();
      if (login) {
        throw Object.assign(new Error("This email already belongs to another login."), { status: 409 });
      }
    }
    const owner = await Owner.create({ ...ownerData, ...ownerTinUpdate(w9Tin, w9TinType) });

    if (portalPassword && portalEmail) {
      await User.updateOne(
        { email: portalEmail, role: "owner", ownerId: owner._id },
        {
          $set: {
            email: portalEmail,
            passwordHash: await hashPassword(portalPassword),
            role: "owner",
            ownerId: owner._id,
            displayName: body.name
          }
        },
        { upsert: true }
      );
    }

    const saved = owner.toObject();
    delete saved.w9TinEncrypted;
    return ok({ owner: asPlain(saved) }, { status: 201 });
  } catch (error) {
    return fail(error);
  }
}
