import { NextRequest } from "next/server";
import { assertAdmin } from "@/lib/auth";
import { connectDb } from "@/lib/db";
import { fail, ok } from "@/lib/http";
import { adminNotes, type AdminNote } from "@/lib/admin-notes";

async function store(req: NextRequest) {
  const admin = assertAdmin(req);
  const { connection } = await connectDb();
  if (!connection.db) throw new Error("Database is unavailable.");
  return adminNotes(connection.db.collection<AdminNote>("adminnotes"), admin.id);
}

export async function GET(req: NextRequest) {
  try {
    return ok({ notes: await (await store(req)).list() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return fail(error); }
}

export async function POST(req: NextRequest) {
  try {
    const notes = await store(req);
    const body = await req.json();
    return ok({ note: await notes.create(body?.text) }, { status: 201 });
  } catch (error) { return fail(error); }
}

export async function PATCH(req: NextRequest) {
  try {
    const notes = await store(req);
    const body = await req.json();
    return ok({ note: await notes.update(body?.id, body?.text) });
  } catch (error) { return fail(error); }
}

export async function DELETE(req: NextRequest) {
  try {
    await (await store(req)).remove(req.nextUrl.searchParams.get("id"));
    return ok({ removed: true });
  } catch (error) { return fail(error); }
}
