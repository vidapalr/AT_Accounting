/**
 * Author: Ravi Shanker Vidapalapati
 * Created (16 Dec 2026, tracker 1.61): every finding of the books integrity check as an Excel file, with nothing cut
 * (the screen shows the first ones of each check and links here). Same data as Accounting > Health; reports access.
 */
import { NextResponse } from "next/server";
import ExcelJS from "exceljs";

import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { todayInIndia } from "@/lib/reports/money";
import { getBooksIntegrity } from "@/lib/ledger/integrity";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Sign in first.", { status: 401 });
  if (!canAccess(user, "reports")) return new NextResponse("Not allowed.", { status: 403 });
  const today = todayInIndia();
  // A failure is an error, never an empty (clean-looking) file.
  const report = await getBooksIntegrity(db, user.legal_business_id, today);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Books integrity");
  ws.addRow([`Books integrity check, ${today}`]).font = { bold: true, size: 13 };
  ws.addRow([`Trial balance: debits ${Number(report.trialBalance.debit) / 100}, credits ${Number(report.trialBalance.credit) / 100}. Balance sheet difference: ${Number(report.balanceSheet.difference) / 100}.`]);
  ws.addRow([]);
  ws.addRow(["Check", "Result", "Entry or record", "Date", "What was found", "Amount (Rs)"]).font = { bold: true };
  for (const c of report.checks) {
    if (c.ok) { ws.addRow([c.title, "OK"]); continue; }
    for (const f of c.findings) {
      ws.addRow([c.title, "PROBLEM", f.ref, f.date ?? "", f.text, f.amountPaise === undefined ? "" : Number(f.amountPaise) / 100]);
    }
  }
  ws.columns.forEach((col, i) => { col.width = [44, 10, 26, 12, 80, 14][i]; });
  const buf = await wb.xlsx.writeBuffer();
  return new NextResponse(Buffer.from(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="books-integrity-${today}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
