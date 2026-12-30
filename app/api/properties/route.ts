import { NextRequest } from "next/server";
import { z } from "zod";
import { assertAdmin } from "@/lib/auth";
import { connectDb } from "@/lib/db";
import { Property } from "@/lib/models";
import { asPlain, fail, ok } from "@/lib/http";
import { assertSavedTaxLocation, propertyLocationFields, propertyLocationUpdate } from "@/lib/property-tax-settings";
import { ensurePropertyTaxSettings } from "@/lib/ensure-property-tax-settings";

const schema = z.object({
  ...propertyLocationFields,
  excludeFromTaxReport: z.boolean().optional(),
  name: z.string().min(1),
  reportAddress: z.string().optional().default(""),
  street: z.string().optional().default(""),
  city: z.string().optional().default(""),
  state: z.string().optional().default(""),
  postalCode: z.string().optional().default(""),
  managedFrom: z.string().optional().default(""),
  managedTo: z.string().optional().default(""),
  jurisdictionId: z.string().optional().default(""),
  municipality: z.string().optional().default(""),
  taxFlags: z.object({
    SC: z.boolean().optional(),
    MB: z.boolean().optional(),
    NMB: z.boolean().optional(),
    SSB: z.boolean().optional(),
    HC: z.boolean().optional(),
    GTC: z.boolean().optional()
  }).default({})
});

export async function GET(req: NextRequest) {
  try {
    assertAdmin(req);
    await connectDb();
    await ensurePropertyTaxSettings();
    const properties = await Property.find().sort({ name: 1 }).lean();
    return ok({ properties: asPlain(properties) });
  } catch (error) {
    return fail(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    assertAdmin(req);
    await connectDb();
    const body = propertyLocationUpdate(schema.parse(await req.json()));
    const property = await Property.findOneAndUpdate({ name: body.name }, { $set: body }, { upsert: true, new: true }).lean();
    assertSavedTaxLocation(body, property);
    return ok({ property: asPlain(property) }, { status: 201 });
  } catch (error) {
    return fail(error);
  }
}
