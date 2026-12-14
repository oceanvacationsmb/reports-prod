import { layoutSavedMonthlyReport } from "@/lib/reporting/reports";
import { sharedReportHtml } from "@/lib/shared-report-visibility";
import { NextRequest } from "next/server";
import { assertUser, isPrimaryAdmin } from "@/lib/auth";
import { connectDb } from "@/lib/db";
import { SavedReport } from "@/lib/models";
import { asPlain, fail, ok } from "@/lib/http";

export async function GET(req: NextRequest, { params }: { params: Promise<{ shareId: string }> }) {
  try {
    const { shareId } = await params;
    await connectDb();
    const user = assertUser(req);
    const admin = isPrimaryAdmin(user);
    if (!admin && !user.ownerId) throw Object.assign(new Error("Owner access denied."), { status: 403 });
    const savedReport = await SavedReport.findOne(admin ? { shareId } : { shareId, ownerId: user.ownerId }).lean();
    if (!savedReport) throw Object.assign(new Error("Saved report not found."), { status: 404 });
    const htmlSnapshot = await sharedReportHtml(savedReport.reportKey === "statement"
      ? layoutSavedMonthlyReport(savedReport.htmlSnapshot, savedReport.periodLabel) : savedReport.htmlSnapshot, savedReport.reportKey, admin, savedReport.ownerId ? String(savedReport.ownerId) : undefined);
    if (htmlSnapshot === null) throw Object.assign(new Error("Saved report not found."), { status: 404 });
    return ok({ savedReport: asPlain({ ...savedReport, htmlSnapshot }) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return fail(error);
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ shareId: string }> }) {
  try {
    const user = assertUser(req);
    const { shareId } = await params;
    await connectDb();
    if (!isPrimaryAdmin(user)) throw Object.assign(new Error("Admin access required."), { status: 403 });
    const query = { shareId };
    const savedReport = await SavedReport.findOneAndDelete(query).lean();
    if (!savedReport) throw Object.assign(new Error("Saved report not found."), { status: 404 });
    return ok({ deleted: true, savedReport: asPlain(savedReport) });
  } catch (error) {
    return fail(error);
  }
}
