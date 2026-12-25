import { NextRequest, NextResponse } from "next/server";
import {
  verifyCredentials,
  createSession,
} from "@/lib/auth";
import { hasTwoStep, startChallenge } from "@/lib/two-step";
import { reserveAttempt, releaseAttempt, tidyAfterLogin } from "@/lib/login-guard";
import { fromThisSite, siteOrigin } from "@/lib/same-origin";
import { loginId } from "@/lib/staff-login-rules";

export async function POST(request: NextRequest) {
  const publicOrigin = siteOrigin(request);

  if (!fromThisSite(request)) {
    return new NextResponse("Forbidden", { status: 403 });
  }

  const form = await request.formData();

  const email = String(form.get("email") ?? "");
  const password = String(form.get("password") ?? "");

  const loginUrl = new URL("/login", publicOrigin);

  if (
    email.length > 190 ||
    password.length > 1024 ||
    !email.trim() ||
    !password
  ) {
    loginUrl.searchParams.set("error", "1");
    return NextResponse.redirect(loginUrl, 303);
  }

  // Count wrong tries per person, however the mobile number was typed (+91, 0, spaces).
  const cleanEmail = loginId(email)?.value ?? email.trim().toLowerCase();
  const ip = (request.headers.get("x-forwarded-for") ?? "").split(",")[0].trim().slice(0, 64);

  try {
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (25 Dec 2026, review FR-01, FR-AUTH-01): the try is written before the password is checked, and a
     * database error stops the sign-in. Before: counted after, and a failed count let every password through.
     */
    const attempt = await reserveAttempt(cleanEmail, ip);
    if (attempt.locked) {
      loginUrl.searchParams.set("error", "3");
      return NextResponse.redirect(loginUrl, 303);
    }

    const user = await verifyCredentials(email, password);

    if (!user) {
      loginUrl.searchParams.set("error", "1"); // the reserved try stays: it was a wrong password
      return NextResponse.redirect(loginUrl, 303);
    }
    await releaseAttempt(attempt.id);

    if (await hasTwoStep(user.id)) {
      await startChallenge(user.id);
      await tidyAfterLogin(cleanEmail);
      return NextResponse.redirect(new URL("/login/code", publicOrigin), 303);
    }

    await createSession(user.id);
    await tidyAfterLogin(cleanEmail);

    return NextResponse.redirect(
      new URL("/dashboard", publicOrigin),
      303
    );
  } catch (error) {
    console.error("Login error:", error);

    loginUrl.searchParams.set("error", "2");
    return NextResponse.redirect(loginUrl, 303);
  }
}