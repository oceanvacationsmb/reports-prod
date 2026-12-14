import { NextRequest } from "next/server";
import { assertAdmin } from "@/lib/auth";
import { fail } from "@/lib/http";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    assertAdmin(req);
    return fail(Object.assign(new Error("Unlock this statement before editing it."), { status: 409 }));
  } catch (error) {
    return fail(error);
  }
}
