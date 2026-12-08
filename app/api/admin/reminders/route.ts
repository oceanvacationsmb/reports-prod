import { ObjectId } from "mongodb";
import { NextRequest } from "next/server";
import { assertAdmin } from "@/lib/auth";
import { connectDb } from "@/lib/db";
import { fail, ok } from "@/lib/http";

async function updates(req: NextRequest) {
  assertAdmin(req);
  const { connection } = await connectDb();
  if (!connection.db) throw new Error("Database is unavailable.");
  return connection.db.collection("ownerprofileupdates");
}

export async function GET(req: NextRequest) {
  try {
    const collection = await updates(req);
    const items = await collection.find({ dismissed: false }).project({ ownerName: 1, createdAt: 1 })
      .sort({ createdAt: -1 }).limit(100).toArray();
    return ok({ items }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return fail(error);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const collection = await updates(req);
    const id = req.nextUrl.searchParams.get("id") || "";
    if (!/^[a-f0-9]{24}$/i.test(id)) return ok({ error: "Invalid notification ID." }, { status: 400 });
    await collection.updateOne({ _id: new ObjectId(id) }, { $set: { dismissed: true } });
    return ok({ dismissed: true });
  } catch (error) {
    return fail(error);
  }
}
