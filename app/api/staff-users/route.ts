import { NextRequest } from "next/server";
import { effectiveStaffReports } from "@/lib/staff-access";
import { z } from "zod";
import { assertUser, hashPassword, isAccountAdmin, staffSessionAccount } from "@/lib/auth";
import { connectDb } from "@/lib/db";
import { fail, ok } from "@/lib/http";
import { Owner, User } from "@/lib/models";

const noCache = { headers: { "Cache-Control": "private, no-store" } };
const password = z.string().min(8).refine((value) => Buffer.byteLength(value) <= 72, "Password must be 72 bytes or fewer.");
const username = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9._-]{2,39}$/, "Enter a username with 3–40 letters, numbers, dots, underscores or hyphens.");
const userId = z.string().regex(/^[a-f0-9]{24}$/i);
const errorWithStatus = (message: string, status: number) => Object.assign(new Error(message), { status });

const accessSchema = z.enum(["admin", "user"]);
const reportsSchema = z.array(z.enum(["statement", "income", "gri", "1099"])).max(4).transform((items) => [...new Set(items)]);
function requireAccountAdmin(req: NextRequest) {
  if (!isAccountAdmin(assertUser(req))) throw errorWithStatus("Primary admin access required.", 403);
}

export async function GET(req: NextRequest) {
  try {
    const user = assertUser(req);
    await connectDb();
    if (user.role === "staff" && req.nextUrl.searchParams.get("owners") === "1") {
      const account = await staffSessionAccount(user);
      if (!account) throw errorWithStatus("Sign in again.", 403);
      const owners = await Owner.find({ archived: { $ne: true }, name: { $not: /^all properties$/i } }).select("name properties").sort({ name: 1 }).lean();
      return ok({ owners, permissions: effectiveStaffReports(account.username, account.staffReports) }, noCache);
    }
    requireAccountAdmin(req);
    const users = await User.find({ role: "staff" }).select("username displayName staffAccess staffReports createdAt").sort({ username: 1 }).lean();
    return ok({ users: users.map((user: { username: string; staffReports?: Parameters<typeof effectiveStaffReports>[1] }) => ({ ...user, staffReports: effectiveStaffReports(user.username, user.staffReports) })) }, noCache);
  } catch (error) { return fail(error); }
}

export async function POST(req: NextRequest) {
  try {
    requireAccountAdmin(req);
    const input = z.object({ username, displayName: z.string().trim().min(1).max(80), password, access: accessSchema.default("user"), reports: reportsSchema.optional() }).parse(await req.json());
    await connectDb();
    const email = `${input.username}@staff-login.invalid`;
    if (await User.exists({ $or: [{ username: input.username }, { email }] })) {
      throw errorWithStatus("That username is already in use.", 409);
    }
    await User.create({ username: input.username, displayName: input.displayName, email,
      role: "staff", staffAccess: input.access, staffReports: effectiveStaffReports(input.username, input.reports), passwordHash: await hashPassword(input.password), staffSessionVersion: 0 });
    return ok({ created: true }, noCache);
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return fail(errorWithStatus("That username is already in use.", 409));
    return fail(error);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    requireAccountAdmin(req);
    const input = z.object({ id: userId, password: password.optional(), access: accessSchema.optional(), reports: reportsSchema.optional() })
      .refine((value) => value.password !== undefined || (value.access !== undefined && value.reports !== undefined)).parse(await req.json());
    await connectDb();
    const updates = {
      ...(input.password !== undefined ? { passwordHash: await hashPassword(input.password), resetPasswordTokenHash: "", resetPasswordExpiresAt: null } : {}),
      ...(input.access !== undefined ? { staffAccess: input.access } : {}),
      ...(input.reports !== undefined ? { staffReports: input.reports } : {})
    };
    const result = await User.updateOne({ _id: input.id, role: "staff" }, { $set: updates, $inc: { staffSessionVersion: 1 } });
    if (!result.matchedCount) throw errorWithStatus("Staff user not found.", 404);
    return ok({ updated: true }, noCache);
  } catch (error) { return fail(error); }
}
