import { NextRequest } from "next/server";
import { assertAdmin } from "@/lib/auth";
import { connectDb } from "@/lib/db";
import { fail, ok } from "@/lib/http";
import { LockedStatement, SavedReport } from "@/lib/models";

type LockedStatementEntry = {
  year: number;
  month: number;
  periodLabel: string;
  shareId: string;
  locked: boolean;
};

export async function GET(req: NextRequest) {
  try {
    assertAdmin(req);
    const ownerId = req.nextUrl.searchParams.get("ownerId");
    if (!ownerId || !/^[a-f0-9]{24}$/i.test(ownerId)) {
      throw Object.assign(new Error("Choose a valid owner."), { status: 400 });
    }

    await connectDb();
    const statements: LockedStatementEntry[] = await LockedStatement.find({ ownerId })
      .select("year month periodLabel shareId locked -_id")
      .sort({ year: -1, month: -1 })
      .lean();
    const shares = await SavedReport.find({
      ownerId,
      reportKey: "statement",
      shareId: { $in: statements.map((statement) => statement.shareId) }
    }).distinct("shareId");
    const availableShares = new Set(shares);
    return ok({
      entries: statements.map((statement) => ({
        ...statement,
        shareAvailable: availableShares.has(statement.shareId)
      }))
    });
  } catch (error) {
    return fail(error);
  }
}
