import { readFile } from "node:fs/promises";
import path from "node:path";
import type { NextRequest } from "next/server";
import { assertAdmin } from "@/lib/auth";
import { fail } from "@/lib/http";
import { readablePdf } from "@/lib/tax-forms/decrypt-pdf";

export const runtime = "nodejs";

const templates = new Map([
  ["horry", "Horry.pdf"],
  ["myrtle", "Myrtle.pdf"],
  ["north-myrtle", "NMB.pdf"]
]);

export async function GET(request: NextRequest) {
  try {
    assertAdmin(request);
    const kind = request.nextUrl.searchParams.get("kind") || "";
    const filename = templates.get(kind);
    if (!filename) return Response.json({ error: "Unknown template." }, { status: 404 });
    const bytes = await readablePdf(await readFile(path.join(process.cwd(), filename)));
    const profiles = JSON.parse(process.env.TAX_TEST_FILING_PROFILES || "{}") as Record<string, unknown>;
    return new Response(new Uint8Array(bytes), {
      headers: { "Content-Type": "application/pdf", "Cache-Control": "private, no-store",
        "X-Tax-Profile": encodeURIComponent(JSON.stringify(profiles[kind] || {})) }
    });
  } catch (error) {
    return fail(error);
  }
}
