import { NextRequest } from "next/server";
import { z } from "zod";
import { assertAdmin, assertUser, hashPassword, validStaffSession } from "@/lib/auth";
import { connectDb } from "@/lib/db";
import { fail, ok } from "@/lib/http";
import { Owner, User } from "@/lib/models";

const noCache = { headers: { "Cache-Control": "private, no-store" } };
const password = z.string().min(8).refine((value) => Buffer.byteLength(value) <= 72, "Password must be 72 bytes or fewer.");
const username = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9._-]{2,39}$/, "Enter a username with 3–40 letters, numbers, dots, underscores or hyphens.");
const userId = z.string().regex(/^[a-f0-9]{24}$/i);
const errorWithStatus = (message: string, status: number) => Object.assign(new Error(message), { status });

export async function GET(req: NextRequest) {
  try {
    const user = assertUser(req);
    await connectDb();
    if (user.role === "staff" && req.nextUrl.searchParams.get("owners") === "1") {
      if (!await validStaffSession(user)) throw errorWithStatus("Sign in again.", 403);
      const owners = await Owner.find({ archived: { $ne: true }, name: { $not: /^all properties$/i } }).select("name properties").sort({ name: 1 }).lean();
      return ok({ owners }, noCache);
    }
    assertAdmin(req);
    const users = await User.find({ role: "staff" }).select("username displayName createdAt").sort({ username: 1 }).lean();
    return ok({ users }, noCache);
  } catch (error) { return fail(error); }
}

export async function POST(req: NextRequest) {
  try {
    assertAdmin(req);
    const input = z.object({ username, displayName: z.string().trim().min(1).max(80), password }).parse(await req.json());
    await connectDb();
    const email = `${input.username}@staff-login.invalid`;
    if (await User.exists({ $or: [{ username: input.username }, { email }] })) {
      throw errorWithStatus("That username is already in use.", 409);
    }
    await User.create({ username: input.username, displayName: input.displayName, email,
      role: "staff", passwordHash: await hashPassword(input.password), staffSessionVersion: 0 });
    return ok({ created: true }, noCache);
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return fail(errorWithStatus("That username is already in use.", 409));
    return fail(error);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    assertAdmin(req);
    const input = z.object({ id: userId, password }).parse(await req.json());
    await connectDb();
    const result = await User.updateOne({ _id: input.id, role: "staff" }, {
      $set: { passwordHash: await hashPassword(input.password), resetPasswordTokenHash: "", resetPasswordExpiresAt: null },
      $inc: { staffSessionVersion: 1 }
    });
    if (!result.matchedCount) throw errorWithStatus("Staff user not found.", 404);
    return ok({ updated: true }, noCache);
  } catch (error) { return fail(error); }
}
