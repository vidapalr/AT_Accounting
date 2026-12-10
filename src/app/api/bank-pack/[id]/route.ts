import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { scopeOf } from "@/lib/scope";
import { getBrand } from "@/lib/brand";
import { openSaved, packWorkbook } from "@/lib/bank-pack-copy";

type Row = RowDataPacket & Record<string, string | number | null>;

/** Reports > Monthly bank pack: the Excel of one saved version, exactly as saved (whole-group logins with Reports). */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Sign in first.", { status: 401 });
  if (!canAccess(user, "reports") || !scopeOf(user).all) return new NextResponse("Not allowed.", { status: 403 });
  const { id } = await context.params;
  if (!/^[1-9]\d{0,17}$/.test(id)) return new NextResponse("Not Found", { status: 404 });
  const [rows] = await db.execute<Row[]>(
    `SELECT pack_month, version, figures_json FROM acct_bank_packs WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE'`,
    [user.legal_business_id, id]
  );
  const saved = rows[0] ? openSaved(String(rows[0].figures_json)) : null;
  if (!rows[0] || !saved) return new NextResponse("Not Found", { status: 404 });
  const brand = await getBrand(user.legal_business_id);
  const buf = await packWorkbook({ brandName: brand.groupName, version: Number(rows[0].version), ...saved });
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="monthly-statement-${rows[0].pack_month}-v${rows[0].version}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
