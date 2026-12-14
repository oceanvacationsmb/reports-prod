import { NextRequest, NextResponse } from "next/server";

export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (["GET", "HEAD", "OPTIONS"].includes(request.method) ||
      (request.method === "POST" && ["/api/auth/login", "/api/auth/logout", "/api/reports"].includes(path))) {
    return NextResponse.next();
  }
  return NextResponse.json({ error: "V1 is read-only. Use V2 for changes." }, { status: 403 });
}

export const config = { matcher: "/api/:path*" };
