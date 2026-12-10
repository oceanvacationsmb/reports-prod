import { NextRequest, NextResponse } from "next/server";
import { userFromRequest, validStaffSession } from "@/lib/auth";

export async function proxy(request: NextRequest) {
  const user = userFromRequest(request);
  if (!user?.managedAdmin) return NextResponse.next();
  if (await validStaffSession(user)) return NextResponse.next();
  if (request.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  }
  return NextResponse.redirect(new URL("/login", request.url));
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|login|api/auth).*)"]
};
