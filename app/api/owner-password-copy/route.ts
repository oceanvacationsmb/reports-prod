import { NextRequest } from "next/server";
import { z } from "zod";
import { assertAdmin, verifyPassword } from "@/lib/auth";
import { connectDb } from "@/lib/db";
import { fail, ok } from "@/lib/http";
import { User } from "@/lib/models";
import { sealOwnerPassword, unsealOwnerPassword } from "@/lib/owner-password-copy";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const problem = (message: string, status: number) => Object.assign(new Error(message), { status });

async function ownerLogins(req: NextRequest) {
  assertAdmin(req);
  const ownerId = req.nextUrl.searchParams.get("ownerId");
  if (!ownerId || !/^[a-f0-9]{24}$/i.test(ownerId)) throw problem("Choose an owner.", 400);
  const db = (await connectDb()).connection.db!;
  const records = db.collection<{ _id: string; encryptedPassword: string }>("ownerpasswordcopies");
  const logins = await User.find({ ownerId, role: "owner" }).select("email username passwordHash").lean() as {
    _id: unknown; email?: string; username?: string; passwordHash: string;
  }[];
  return { records, logins };
}

export async function GET(req: NextRequest) {
  try {
    const { records, logins } = await ownerLogins(req);
    const copies = await Promise.all(logins.map(async (login) => {
      const loginId = String(login._id);
      const record = await records.findOne({ _id: loginId });
      const reveal = req.nextUrl.searchParams.get("reveal") === loginId;
      const value = reveal && record ? unsealOwnerPassword(record.encryptedPassword, loginId) : null;
      const password = value && await verifyPassword(value, login.passwordHash) ? value : null;
      return { id: loginId, email: login.email, username: login.username, hasCopy: Boolean(record), password };
    }));
    return ok({ logins: copies }, { headers });
  } catch (error) { return fail(error); }
}

export async function POST(req: NextRequest) {
  try {
    const { records, logins } = await ownerLogins(req);
    const parsed = z.object({ loginId: z.string(), password: z.string().min(1).max(72) }).safeParse(await req.json());
    if (!parsed.success) throw problem("Enter the current login password.", 400);
    const { loginId, password } = parsed.data;
    const login = logins.find((item) => String(item._id) === loginId);
    if (!login) throw problem("That login is unavailable.", 404);
    if (!await verifyPassword(password, login.passwordHash)) throw problem("This password does not match the existing login.", 400);
    await records.updateOne({ _id: loginId }, { $set: { encryptedPassword: sealOwnerPassword(password, loginId) } }, { upsert: true });
    return ok({ saved: true }, { headers });
  } catch (error) { return fail(error); }
}
