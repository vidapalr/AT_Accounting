/**
 * Author: Ravi Shanker Vidapalapati
 * Created (16 Dec 2026, tracker 1.61 review D16b "Owner money selection restricted to 500"): the Tax paid screen asks
 * this for the Owner money withdrawals of exactly the date and amount typed, searched in the database over all dates
 * (not a list of the latest 500). Read only; tax access needed; one company only.
 */
import { NextResponse } from "next/server";

import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { parseRupees } from "@/lib/reports/money";
import { MATCH_LIMIT, ownerMoneyMatches } from "@/lib/tax/challan-save";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Sign in first.", { status: 401 });
  if (!canAccess(user, "tax")) return new NextResponse("Not allowed.", { status: 403 });
  const url = new URL(req.url);
  const date = String(url.searchParams.get("date") ?? "");
  const amount = parseRupees(String(url.searchParams.get("amount") ?? ""));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !amount || amount <= 0n) return NextResponse.json({ choices: [], more: false, limit: MATCH_LIMIT });
  const found = await ownerMoneyMatches(db, user.legal_business_id, date, amount);
  return NextResponse.json({ ...found, limit: MATCH_LIMIT }, { headers: { "Cache-Control": "no-store" } });
}
