import { NextRequest } from "next/server";
import { z } from "zod";
import { assertUser, hashPassword, sessionCookieOptions, signSession, verifyPassword } from "@/lib/auth";
import { connectDb } from "@/lib/db";
import { ownerRequestMime, gmailAccessToken, sendStatementMime } from "@/lib/gmail-statement-delivery";
import { fail, ok } from "@/lib/http";
import { Owner, User } from "@/lib/models";
import { ownerTinUpdate } from "@/lib/owner-w9";

const schema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  phone: z.string().trim().max(40),
  mailingAddress: z.string().trim().max(500),
  ein: z.string().trim().regex(/^(?:[0-9]{2}-?[0-9]{7})?$/),
  currentPassword: z.string().max(200).default(""),
  password: z.union([z.literal(""), z.string().min(10).refine((value) => Buffer.byteLength(value) <= 72)]).default("")
});

function problem(message: string, status: number) {
  return Object.assign(new Error(message), { status });
}

async function profileAccount(req: NextRequest) {
  const user = assertUser(req);
  if (user.role !== "owner" || !user.ownerId) throw problem("Owner access required.", 403);
  const db = await connectDb();
  const login = await User.findOne({ _id: user.id, ownerId: user.ownerId, role: "owner" }).lean();
  if (!login) throw problem("Owner account is unavailable.", 404);
  return { user, db, login };
}

export async function GET(req: NextRequest) {
  try {
    const { user, login } = await profileAccount(req);
    const owner = await Owner.findById(user.ownerId).select("phone mailingAddress +w9TinType +w9TinLast4").lean();
    if (!owner) throw problem("Owner account is unavailable.", 404);
    return ok({ email: login.email, phone: owner.phone || "", mailingAddress: owner.mailingAddress || "",
      einLast4: owner.w9TinType === "EIN" ? owner.w9TinLast4 || "" : "" }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return fail(error);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const { user, db, login } = await profileAccount(req);
    const parsed = schema.safeParse(await req.json());
    if (!parsed.success) throw problem("Check the email, EIN and password fields. New passwords need at least 10 characters.", 400);
    const { email, phone, mailingAddress, ein, currentPassword, password } = parsed.data;
    const changesSensitiveFields = email !== login.email || Boolean(ein || password);
    if (changesSensitiveFields && (!currentPassword || !await verifyPassword(currentPassword, login.passwordHash))) {
      throw problem("Enter your current password to change your email, EIN, or password.", 403);
    }
    const tax = ownerTinUpdate(ein, "EIN");
    const passwordHash = password ? await hashPassword(password) : login.passwordHash;
    const session = await db.startSession();
    try {
      await session.withTransaction(async () => {
        const savedLogin = await User.updateOne({ _id: login._id, email: login.email, passwordHash: login.passwordHash },
          { $set: { email, passwordHash, ...(password || email !== login.email ? { resetPasswordTokenHash: "", resetPasswordExpiresAt: null } : {}) } }, { session });
        if (!savedLogin.matchedCount) throw problem("Your account changed. Reload your profile and try again.", 409);
        const owner = await Owner.findByIdAndUpdate(user.ownerId, { $set: { email, phone, mailingAddress, ...tax } }, { session });
        if (!owner) throw problem("Owner account is unavailable.", 404);
        if (!db.connection.db) throw new Error("Database is unavailable.");
        await db.connection.db.collection("ownerprofileupdates").insertOne({
          ownerId: user.ownerId, ownerName: owner.name, createdAt: new Date(), dismissed: false
        }, { session });
      });
    } catch (error) {
      if ((error as { code?: number }).code === 11000) throw problem("This email already belongs to another login.", 409);
      throw error;
    } finally {
      await session.endSession();
    }

    let managementEmailSent = false;
    try {
      const mode = process.env.GMAIL_STATEMENT_MODE;
      if (mode === "live" || mode === "test") {
        const result = await sendStatementMime(await gmailAccessToken(), ownerRequestMime({
          subject: mode === "test" ? "[TEST] Owner profile updated" : "Owner profile updated",
          message: `${login.displayName || "An owner"} updated their profile. Open the admin dashboard to review the update.`
        }));
        managementEmailSent = !result.error;
      }
    } catch {
      // The dashboard notification was saved with the profile.
    }

    const response = ok({ saved: true, managementEmailSent, einLast4: tax.w9TinLast4 });
    response.cookies.set({ ...sessionCookieOptions(), value: signSession({ ...user, email }) });
    return response;
  } catch (error) {
    return fail(error);
  }
}
