/**
 * Author: Ravi Shanker Vidapalapati
 * Created (2 Jan 2027, owner 2 Jan 18:02): a chitti's statement as Excel, for people who may open Chits, and only for a
 * chitti in their divisions (checked here on the server).
 */
import { NextResponse } from "next/server";

import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { visibleDivisions } from "@/lib/scope";
import { loadChitGroup } from "@/lib/chit-data";
import { chitStatementWorkbook } from "@/lib/chit-statement-excel";
import { todayInIndia } from "@/lib/reports/money";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Sign in first.", { status: 401 });
  if (!canAccess(user, "chits")) return new NextResponse("Not allowed.", { status: 403 });
  const { id } = await params;
  if (!/^[1-9]\d{0,9}$/.test(id)) return new NextResponse("Not found.", { status: 404 });
  const d = await loadChitGroup(db, user.legal_business_id, Number(id), visibleDivisions(user));
  if (!d) return new NextResponse("Not found.", { status: 404 });
  const buf = await chitStatementWorkbook(d, todayInIndia());
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="chitti-${d.group.groupNo}-statement.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
