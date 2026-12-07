import type { NextRequest } from "next/server";

import { requireUser, VIEW_BRANCH_COOKIE } from "@/lib/auth";
import { safeBack } from "@/lib/branch-tabs-core";
import { seeOther } from "@/lib/redirect";

/**
 * Branch tab pressed: remember which of their branches this person is looking at, then back to the page.
 * Only one of their own branches can be chosen (the pages check the scope again anyway).
 */
export async function GET(request: NextRequest) {
  const user = await requireUser();
  const id = Number(request.nextUrl.searchParams.get("b"));
  const back = safeBack(request.nextUrl.searchParams.get("to"));
  const res = seeOther(back);
  if (user.branchTabs?.some((b) => b.id === id)) {
    res.cookies.set(VIEW_BRANCH_COOKIE, String(id), {
      httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 365,
    });
  }
  return res;
}
