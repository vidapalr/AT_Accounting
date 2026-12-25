import { NextRequest, NextResponse } from "next/server";
import { createSession } from "@/lib/auth";
import { fromThisSite, siteOrigin } from "@/lib/same-origin";
import { readChallenge, endChallenge, claimTry, finishChallenge, clearChallengeCookie, checkLoginCode } from "@/lib/two-step";

export async function POST(request: NextRequest) {
  const publicOrigin = siteOrigin(request);
  if (!fromThisSite(request)) return new NextResponse("Forbidden", { status: 403 });

  const codeUrl = new URL("/login/code", publicOrigin);
  const loginUrl = new URL("/login", publicOrigin);
  try {
    const challenge = await readChallenge();
    if (!challenge) {
      loginUrl.searchParams.set("error", "4");
      return NextResponse.redirect(loginUrl, 303);
    }
    // Review FR-01, FR-AUTH-02 (25 Dec 2026), Ravi Shanker Vidapalapati: a try is taken before the code is checked,
    // in one step with the expiry and the limit; only the request that ends the challenge may sign in.
    const claim = await claimTry(challenge.hash);
    if (claim !== "ok") {
      await endChallenge(challenge.hash);
      loginUrl.searchParams.set("error", claim === "locked" ? "5" : "4");
      return NextResponse.redirect(loginUrl, 303);
    }
    const typed = String((await request.formData()).get("code") ?? "").slice(0, 40);
    if (!(await checkLoginCode(challenge.userId, typed))) {
      codeUrl.searchParams.set("error", "1");
      return NextResponse.redirect(codeUrl, 303);
    }
    if (!(await finishChallenge(challenge.hash))) {
      // Another request finished (or the time ran out) first: no second session.
      await clearChallengeCookie();
      loginUrl.searchParams.set("error", "4");
      return NextResponse.redirect(loginUrl, 303);
    }
    await clearChallengeCookie();
    await createSession(challenge.userId);
    return NextResponse.redirect(new URL("/dashboard", publicOrigin), 303);
  } catch (error) {
    console.error("Two-step login error:", error);
    loginUrl.searchParams.set("error", "2");
    return NextResponse.redirect(loginUrl, 303);
  }
}
