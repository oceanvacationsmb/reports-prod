import { NextRequest } from "next/server";
import { assertAdmin } from "@/lib/auth";
import { annualSourceLimit, readAnnualSource, saveAnnualSource } from "@/lib/annual-source-store";
import { fail, ok } from "@/lib/http";

export const runtime = "nodejs";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const problem = (message: string, status: number) => Object.assign(new Error(message), { status });

function selection(req: NextRequest) {
  const user = assertAdmin(req);
  const year = Number(req.nextUrl.searchParams.get("year"));
  const kind = req.nextUrl.searchParams.get("kind");
  if (!Number.isInteger(year) || year < 2026 || year > 2100 || (kind !== "ach" && kind !== "guesty")) {
    throw problem("Choose an annual report year and CSV type.", 400);
  }
  return { account: user.id, year, kind } as const;
}

export async function GET(req: NextRequest) {
  try {
    const { account, year, kind } = selection(req);
    const file = await readAnnualSource(account, year, kind);
    if (!file) return new Response(null, { status: 404, headers });
    return new Response(new Uint8Array(file.content), { headers: {
      ...headers, "Content-Type": "application/octet-stream",
      "X-Annual-Source-Filename": encodeURIComponent(file.filename)
    } });
  } catch (error) {
    return fail(error);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const { account, year, kind } = selection(req);
    const encodedName = req.headers.get("x-annual-source-filename") || "";
    if (encodedName.length > 600) throw problem("Choose a CSV file.", 400);
    const filename = decodeURIComponent(encodedName);
    if (!/\.csv$/i.test(filename) || /[\x00-\x1f/\\]/.test(filename)) throw problem("Choose a CSV file.", 400);
    if (!req.body || Number(req.headers.get("content-length")) > annualSourceLimit) {
      throw problem("Choose a CSV smaller than 10 MB.", 413);
    }
    const reader = req.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > annualSourceLimit) {
          await reader.cancel();
          throw problem("Choose a CSV smaller than 10 MB.", 413);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    await saveAnnualSource(account, year, kind, filename, Buffer.concat(chunks, total));
    return ok({ saved: true }, { headers });
  } catch (error) {
    return fail(error);
  }
}
