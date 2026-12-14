import type { NextRequest } from "next/server";
import { assertAdmin } from "@/lib/auth";
import { connectDb } from "@/lib/db";
import { fail, ok } from "@/lib/http";
import { SavedReport } from "@/lib/models";

const pageSize = 50;

export async function GET(request: NextRequest) {
  try {
    assertAdmin(request);
    const params = request.nextUrl.searchParams;
    const reportKey = params.get("kind");
    const ownerId = params.get("ownerId");
    const page = Number(params.get("page") || 1);
    if ((reportKey !== "statement" && reportKey !== "summary") ||
      (ownerId && !/^[a-f0-9]{24}$/i.test(ownerId)) ||
      !Number.isSafeInteger(page) || page < 1 || page > 10000) {
      throw Object.assign(new Error("Invalid archive selection."), { status: 400 });
    }
    await connectDb();
    const reports = await SavedReport.find({
      reportKey,
      ...(reportKey === "statement" && ownerId ? { ownerId } : {})
    })
      .select("reportTitle periodLabel createdAt updatedAt shareId -_id")
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize + 1)
      .lean();
    return ok({ reports: reports.slice(0, pageSize), hasNext: reports.length > pageSize }, {
      headers: { "Cache-Control": "private, no-store" }
    });
  } catch (error) {
    return fail(error);
  }
}
