/**
 * Author: Ravi Shanker Vidapalapati
 * Created (14 Dec 2026, tracker 1.55, review 11): Running low > "Download the full list (Excel)": every item at or
 * below its minimum in the person's own places, none left first. The page shows 300 at a time; this has them all.
 */
import { NextResponse } from "next/server";
import ExcelJS from "exceljs";

import { getCurrentUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { todayInIndia } from "@/lib/reports/money";
import { loadLowStock, lowItemName, lowQty } from "@/lib/low-stock-data";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Sign in first.", { status: 401 });
  if (!canAccess(user, "stock")) return new NextResponse("Not allowed.", { status: 403 });
  const rows = await loadLowStock(user);
  const today = todayInIndia();
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Running low");
  ws.addRow([`Items to reorder, ${today} (${rows.length})`]).font = { bold: true, size: 13 };
  ws.addRow([]);
  ws.addRow(["Item", "SKU", "Place", "Left", "Minimum"]).font = { bold: true };
  for (const r of rows) ws.addRow([lowItemName(r), String(r.sku ?? ""), String(r.location_name ?? ""), Number(lowQty(r.qty)), Number(lowQty(r.low_stock_level))]);
  ws.columns.forEach((c, i) => { c.width = [44, 18, 24, 10, 10][i]; });
  const buf = await wb.xlsx.writeBuffer();
  return new NextResponse(Buffer.from(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="running-low-${today}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
