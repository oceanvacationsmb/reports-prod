import { NextRequest } from "next/server";
import { z } from "zod";
import { assertAdmin } from "@/lib/auth";
import { fail, ok } from "@/lib/http";
import { loadTaxReport } from "@/lib/reporting/load-tax-report";

export const runtime = "nodejs";

const querySchema = z.object({
  month: z.coerce.number().int().min(1).max(12),
  year: z.coerce.number().int().min(2000).max(2100)
});

export async function GET(req: NextRequest) {
  try {
    assertAdmin(req);
    const { month, year } = querySchema.parse({
      month: req.nextUrl.searchParams.get("month"),
      year: req.nextUrl.searchParams.get("year")
    });
    const { report } = await loadTaxReport(month, year);
    return ok({ report });
  } catch (error) {
    return fail(error);
  }
}
