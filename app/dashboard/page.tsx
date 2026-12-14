import { redirect } from "next/navigation";
import { DashboardApp } from "@/components/DashboardApp";
import { StaffDashboard } from "@/components/StaffDashboard";
import { userFromCookies, validStaffSession } from "@/lib/auth";

export default async function DashboardPage() {
  const user = await userFromCookies();
  if (!user) redirect("/login");
  if (user.role === "staff") {
    if (!await validStaffSession(user)) redirect("/login");
    return <StaffDashboard user={user} />;
  }
  return <DashboardApp user={user} />;
}
