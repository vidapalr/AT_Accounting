/**
 * Author: Ravi Shanker Vidapalapati
 * Created (1 Jan 2027, tracker: My money Year statements): My money > Year statements as Excel. Owner only, and only
 * this owner's own figures (personal money is private to the owner who records it).
 */
import { NextResponse } from "next/server";

import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { todayInIndia } from "@/lib/reports/money";
import { parseTaxYear, taxYearOf } from "@/lib/tax/tax-year";
import { loadYearPackage } from "@/lib/my-money-year-data";
import { yearWorkbook } from "@/lib/my-money-year-excel";

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Sign in first.", { status: 401 });
  if (user.role !== "GROUP_OWNER") return new NextResponse("Not allowed.", { status: 403 });
  const today = todayInIndia();
  const year = Math.min(parseTaxYear(new URL(request.url).searchParams.get("year") ?? undefined, today), taxYearOf(today));
  const y = await loadYearPackage(db, user.legal_business_id, user.id, year, today);
  const buf = await yearWorkbook(y, user.full_name);
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="year-statements-${year}-${String((year + 1) % 100).padStart(2, "0")}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
