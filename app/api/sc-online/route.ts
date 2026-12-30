import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextRequest } from "next/server";
import { z } from "zod";
import { assertAdmin } from "@/lib/auth";
import { connectDb } from "@/lib/db";
import { fail, ok } from "@/lib/http";
import { loadTaxReport } from "@/lib/reporting/load-tax-report";
import { Property } from "@/lib/models";
import { postalAddressFromProperty, singleLineAddress } from "@/lib/reporting/property-address";
import { sameProperty } from "@/lib/reporting/report-options";
import { buildScPlan, checksum, locationSchema, refreshScPlanLocations, scReadiness, scReviewPdf, scWorkbook, SC_TEMPLATE_URL, type ScPlan } from "@/lib/tax-forms/sc-online";

export const runtime = "nodejs";
const periodSchema = z.object({ month: z.coerce.number().int().min(1).max(12), year: z.coerce.number().int().min(2000).max(2100) });
type Draft = { id: string; plan: ScPlan; status: "draft" | "ready_for_supervised_test"; revision: number; createdAt: Date; updatedAt: Date;
  createdBy: string; template: string; templateHash: string; workbook: string; workbookHash: string; report: string; reviewPdf: string;
  reviewedBy?: string; reviewedAt?: Date; sourceDraftId?: string; audit: Array<{ action: string; at: Date; by: string }> };
async function drafts() { return (await connectDb()).connection.collection<Draft>("scOnlineDrafts"); }
function publicDraft(draft: Draft) {
  return { id: draft.id, plan: draft.plan, status: draft.status, revision: draft.revision, createdAt: draft.createdAt, updatedAt: draft.updatedAt,
    workbookHash: draft.workbookHash, templateHash: draft.templateHash, reviewedAt: draft.reviewedAt, portalConnected: false, submissionEnabled: false };
}
function requestError(error: unknown) {
  return error instanceof z.ZodError ? ok({ error: "Invalid SC filing request. Only draft preparation and review are available." }, { status: 400 }) : fail(error);
}

async function currentLocationDraft(draft: Draft, by: string, collection: Awaited<ReturnType<typeof drafts>>) {
  const refreshed = refreshScPlanLocations(draft.plan, await Property.find().lean());
  if (!refreshed.changed) return draft;
  const { _id, reviewedAt, reviewedBy, ...snapshot } = draft as Draft & { _id?: unknown };
  const now = new Date(), plan = refreshed.plan;
  const workbook = scWorkbook(Buffer.from(draft.template, "base64"), plan.locations);
  const report = JSON.parse(draft.report);
  for (const group of report.groups || []) for (const row of group.rows || []) {
    const location = plan.locations.find(location => sameProperty(location.property, row.property));
    if (location) row.address = singleLineAddress({ street: [location.street1, location.street2, location.unit ? `${location.unitType || "UNIT"} ${location.unit}` : ""].filter(Boolean).join(", "), city: location.city, state: "SC", postalCode: location.zip });
  }
  // Preserve the old snapshot and its review. Updated locations start a new, unreviewed draft.
  const next: Draft = { ...snapshot, id: randomUUID(), sourceDraftId: draft.id, revision: 1, status: "draft", plan,
    createdAt: now, updatedAt: now, createdBy: by, workbook: workbook.toString("base64"), workbookHash: checksum(workbook),
    reviewPdf: (await scReviewPdf(plan)).toString("base64"),
    report: JSON.stringify({ ...report, locationSettingsRefreshedAt: now, sourceDraftId: draft.id, locations: plan.locations }, null, 2),
    audit: [{ action: "refreshed_location_settings", at: now, by }] };
  await collection.insertOne(next);
  return next;
}

export async function GET(req: NextRequest) {
  try {
    const admin = assertAdmin(req);
    const collection = await drafts();
    const id = req.nextUrl.searchParams.get("id");
    if (!id) {
      const period = periodSchema.parse(Object.fromEntries(req.nextUrl.searchParams));
      const draft = await collection.findOne({ "plan.month": period.month, "plan.year": period.year }, { sort: { createdAt: -1 } });
      return ok({ draft: draft ? publicDraft(await currentLocationDraft(draft, admin.id, collection)) : null }, { headers: { "Cache-Control": "private, no-store" } });
    }
    z.string().uuid().parse(id);
    const draft = await collection.findOne({ id });
    if (!draft) return ok({ error: "SC draft not found." }, { status: 404 });
    const file = req.nextUrl.searchParams.get("file");
    if (!file) return ok({ draft: publicDraft(draft) }, { headers: { "Cache-Control": "private, no-store" } });
    const revision = z.coerce.number().int().positive().parse(req.nextUrl.searchParams.get("revision"));
    if (revision !== draft.revision) return ok({ error: "This draft changed. Reopen it to download the current files." }, { status: 409 });
    if (!["locations", "template", "report", "report-pdf"].includes(file)) return ok({ error: "Invalid file." }, { status: 400 });
    const report = file === "report";
    const isPdf = file === "report-pdf";
    const body = report ? Buffer.from(draft.report) : Buffer.from(isPdf ? draft.reviewPdf : file === "template" ? draft.template : draft.workbook, "base64");
    const name = file === "template" ? "LocationsTemplate.xls" : `SC-${draft.plan.year}-${String(draft.plan.month).padStart(2, "0")}-${file}-DRAFT.${report ? "json" : isPdf ? "pdf" : "xls"}`;
    return new Response(new Uint8Array(body), { headers: { "Content-Type": report ? "application/json" : isPdf ? "application/pdf" : "application/vnd.ms-excel",
      "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  } catch (error) { return requestError(error); }
}

export async function POST(req: NextRequest) {
  try {
    const admin = assertAdmin(req);
    const { month, year } = periodSchema.extend({ action: z.literal("prepare") }).strict().parse(await req.json());
    const { report, properties } = await loadTaxReport(month, year);
    // Fill missing display addresses from the same property catalog, never from guessed nicknames.
    for (const group of report.groups) for (const row of group.rows) {
      if (!row.address) row.address = singleLineAddress(postalAddressFromProperty(properties.find(p => sameProperty(p.name, row.property))));
    }
    const plan = buildScPlan(report, month, year, properties);
    const template = await readFile(path.join(process.cwd(), "assets/sc/LocationsTemplate.xls"));
    const workbook = scWorkbook(template, plan.locations);
    const now = new Date();
    const draft: Draft = { id: randomUUID(), plan, status: "draft", revision: 1, createdAt: now, updatedAt: now, createdBy: admin.id,
      template: template.toString("base64"), templateHash: checksum(template), workbook: workbook.toString("base64"), workbookHash: checksum(workbook), reviewPdf: (await scReviewPdf(plan)).toString("base64"),
      report: JSON.stringify({ ...report, source: "Monthly tax report snapshot", templateSource: SC_TEMPLATE_URL, preparedAt: now, mode: "draft", submitted: false }, null, 2),
      audit: [{ action: "prepared", at: now, by: admin.id }] };
    await (await drafts()).insertOne(draft);
    return ok({ draft: publicDraft(draft) }, { status: 201 });
  } catch (error) { return requestError(error); }
}

export async function PATCH(req: NextRequest) {
  try {
    const admin = assertAdmin(req);
    const body = z.object({ id: z.string().uuid(), revision: z.number().int().positive(), locations: z.array(locationSchema).max(1000), reviewed: z.boolean() }).strict().parse(await req.json());
    const collection = await drafts();
    const old = await collection.findOne({ id: body.id });
    if (!old) return ok({ error: "SC draft not found." }, { status: 404 });
    if (refreshScPlanLocations(old.plan, await Property.find().lean()).changed) {
      return ok({ error: "Tax Settings changed. Close and reopen SC Filing to load the updated locations before reviewing." }, { status: 409 });
    }
    if (body.locations.length !== old.plan.locations.length || body.locations.some((r, i) => r.property !== old.plan.locations[i].property || r.amount !== old.plan.locations[i].amount)) {
      return ok({ error: "Property coverage and amounts must come from the server report. Prepare a new draft to update them." }, { status: 400 });
    }
    if (body.locations.some((row, i) => (Object.keys(row) as Array<keyof typeof row>).some(key => row[key] !== old.plan.locations[i][key]))) {
      return ok({ error: "Change addresses, units and municipality codes in Owner Settings > Tax Settings, then prepare an updated draft." }, { status: 400 });
    }
    const readiness = scReadiness({ ...old.plan, locations: body.locations }, body.reviewed);
    if (body.reviewed && readiness.blockers.length) return ok({ error: "Resolve the location checks before confirming review." }, { status: 400 });
    const workbook = scWorkbook(Buffer.from(old.template, "base64"), body.locations), now = new Date();
    const draft = await collection.findOneAndUpdate({ id: body.id, revision: body.revision }, {
      $set: { plan: { ...old.plan, locations: body.locations, blockers: readiness.blockers }, status: readiness.status, workbook: workbook.toString("base64"), workbookHash: checksum(workbook), reviewPdf: (await scReviewPdf({ ...old.plan, locations: body.locations, blockers: readiness.blockers })).toString("base64"), updatedAt: now,
        ...(body.reviewed ? { reviewedBy: admin.id, reviewedAt: now } : {}) },
      ...(!body.reviewed ? { $unset: { reviewedBy: "", reviewedAt: "" } } : {}),
      $inc: { revision: 1 }, $push: { audit: { action: body.reviewed ? "reviewed_for_test" : "updated_draft", at: now, by: admin.id } }
    }, { returnDocument: "after" });
    if (!draft) return ok({ error: "This draft changed in another window. Reopen it before saving." }, { status: 409 });
    return ok({ draft: publicDraft(draft) });
  } catch (error) { return requestError(error); }
}
