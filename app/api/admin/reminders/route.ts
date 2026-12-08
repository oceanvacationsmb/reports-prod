import { ObjectId } from "mongodb";
import { NextRequest } from "next/server";
import { assertAdmin } from "@/lib/auth";
import { connectDb } from "@/lib/db";
import { fail, ok } from "@/lib/http";

async function reminderCollections(req: NextRequest) {
  assertAdmin(req);
  const { connection } = await connectDb();
  if (!connection.db) throw new Error("Database is unavailable.");
  return {
    profiles: connection.db.collection("ownerprofileupdates"),
    requests: connection.db.collection<{ _id: string }>("ownerrequestdeliveries")
  };
}

export async function GET(req: NextRequest) {
  try {
    const { profiles, requests } = await reminderCollections(req);
    const [items, incoming] = await Promise.all([
      profiles.find({ dismissed: false }).project({ ownerName: 1, createdAt: 1 }).sort({ createdAt: -1 }).limit(100).toArray(),
      requests.find({
        status: "sent", subject: { $exists: true }, deletedAt: { $exists: false },
        readAt: { $exists: false }, dashboardDismissedAt: { $exists: false }
      }).project({ ownerName: 1, subject: 1, createdAt: 1 }).sort({ createdAt: -1 }).limit(100).toArray()
    ]);
    return ok({ items, incoming }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return fail(error);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { profiles, requests } = await reminderCollections(req);
    const id = req.nextUrl.searchParams.get("id") || "";
    if (req.nextUrl.searchParams.get("kind") === "request") {
      if (!/^[a-f0-9]{24}:[a-f0-9-]{36}$/i.test(id)) return ok({ error: "Invalid request ID." }, { status: 400 });
      await requests.updateOne({ _id: id, status: "sent" }, { $set: { dashboardDismissedAt: new Date() } });
      return ok({ dismissed: true });
    }
    if (!/^[a-f0-9]{24}$/i.test(id)) return ok({ error: "Invalid notification ID." }, { status: 400 });
    await profiles.updateOne({ _id: new ObjectId(id) }, { $set: { dismissed: true } });
    return ok({ dismissed: true });
  } catch (error) {
    return fail(error);
  }
}
