import { NextRequest, NextResponse } from "next/server";
import { destroySession } from "@/lib/auth";
import { fromThisSite, siteOrigin } from "@/lib/same-origin";

export async function POST(request: NextRequest) {
  if (!fromThisSite(request)) {
    return new NextResponse("Forbidden", { status: 403 });
  }

  // Review FR-01, FR-AUTH-05 (25 Dec 2026), Ravi Shanker Vidapalapati: this device is always signed out; when the
  // server session could not be ended the login page says so (error 6).
  const to = new URL("/login", siteOrigin(request));
  if ((await destroySession()) === "server-kept") to.searchParams.set("error", "6");
  return NextResponse.redirect(to, 303);
}
