import { notFound, redirect } from "next/navigation";
import { isPrimaryAdmin, userFromCookies } from "@/lib/auth";
import { connectDb } from "@/lib/db";
import { Owner } from "@/lib/models";
import { OwnerMode } from "@/components/OwnerMode";

export default async function OwnerModePage() {
  const user = await userFromCookies();
  if (!user) redirect("/login");
  if (!isPrimaryAdmin(user)) notFound();

  await connectDb();
  const owners: { _id: unknown; name: string; archived?: boolean }[] = await Owner
    .find({ name: { $not: /^all properties$/i } }).select("name archived").sort({ archived: 1, name: 1 }).lean();
  return <OwnerMode user={user} owners={owners.map((owner) => ({
    id: String(owner._id), name: owner.name, archived: owner.archived === true
  }))} />;
}
