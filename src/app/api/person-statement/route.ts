import { NextResponse } from "next/server";
import ExcelJS from "exceljs";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { getBrand } from "@/lib/brand";
import { isDate, todayInIndia } from "@/lib/reports/money";
import { inPlace, placeLabel, placed } from "@/lib/capital-by-place";
import { loadInvestorMovements, loadOwnerMovements, loadPlaces } from "@/lib/capital-by-place-data";
import { passbook } from "@/lib/person-statement";
import { loadLinkedSuppliers, loadSupplierSide } from "@/lib/person-data";

type Row = RowDataPacket & Record<string, string | number | null>;
const rs = (p: bigint) => (p === 0n ? null : Number(p) / 100);

/** Money in each place > Statement as Excel: the passbook, and the supplier account when linked. Owner only. */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Sign in first.", { status: 401 });
  if (user.role !== "GROUP_OWNER") return new NextResponse("Not allowed.", { status: 403 });
  const url = new URL(request.url);
  const businessId = user.legal_business_id;
  const today = todayInIndia();
  const to = isDate(url.searchParams.get("to") ?? "") && url.searchParams.get("to")! <= today ? url.searchParams.get("to")! : today;
  const fromRaw = url.searchParams.get("from") ?? "";
  const from = isDate(fromRaw) && fromRaw <= to ? fromRaw : undefined;
  const person = url.searchParams.get("person") ?? "owner";
  const place = url.searchParams.get("place") ?? undefined;
  const partyId = /^p[1-9]\d*$/.test(person) ? Number(person.slice(1)) : null;

  const places = await loadPlaces(businessId);
  let name = `${user.full_name} (owner)`;
  let movements;
  if (partyId === null) movements = (await loadOwnerMovements(businessId, to)).movements;
  else {
    const [p] = await db.execute<Row[]>(`SELECT full_name FROM acct_funding_parties WHERE legal_business_id = ? AND id = ?`, [businessId, partyId]);
    if (!p[0]) return new NextResponse("Not Found", { status: 404 });
    name = String(p[0].full_name);
    movements = await loadInvestorMovements(businessId, to, partyId);
  }
  const book = passbook(movements.map((m) => placed(m, places)).filter((m) => inPlace(m, place)), (m) => placeLabel(m, places), { from, to });
  const brand = await getBrand(businessId);

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Money invested");
  ws.addRow([`${brand.groupName}: statement of ${name}`]).font = { bold: true, size: 13 };
  ws.addRow([`${from ?? "From the start"} to ${to}`]);
  ws.addRow([]);
  ws.addRow(["Date", "What", "Place", "Ref", "Paid to", "Transfer", "Money in", "Paid back", "Profit paid", "Balance still in"]).font = { bold: true };
  if (from) ws.addRow([from, "Brought forward", "", "", "", "", null, null, null, Number(book.opening) / 100]);
  for (const l of book.lines) ws.addRow([l.date, l.what, l.place, l.ref, l.paidTo ?? "", l.transferNo ?? "", rs(l.putIn), rs(l.back), rs(l.profit), Number(l.balance) / 100]);
  ws.addRow(["Total", "", "", "", "", "", Number(book.putIn) / 100, Number(book.back) / 100, Number(book.profit) / 100, Number(book.closing) / 100]).font = { bold: true };
  ws.columns.forEach((c, i) => { c.width = [12, 34, 18, 14, 18, 12, 14, 14, 14, 16][i]; if (i >= 6) c.numFmt = "#,##0.00"; });

  if (partyId !== null) {
    for (const s of await loadLinkedSuppliers(businessId, partyId)) {
      const side = await loadSupplierSide(businessId, s);
      const sh = wb.addWorksheet(`Supplier ${s.code}`.slice(0, 31));
      sh.addRow([`${name} as supplier: ${s.name}`]).font = { bold: true, size: 13 };
      sh.addRow([]);
      sh.addRow(["Date", "What", "Ref", "Paid to", "Transfer", "Bill", "Paid or returned", "We owe"]).font = { bold: true };
      for (const r of side.rows.filter((x) => (!from || x.date >= from) && x.date <= to)) {
        sh.addRow([r.date, r.kind === "BILL" ? "Supplier bill" : r.kind === "PAYMENT" ? "Paid" : r.kind === "RETURN" ? "Goods returned" : "Refund from them", r.ref, r.paidTo ?? "", r.transferNo ?? "", r.effect > 0n ? Number(r.effect) / 100 : null, r.effect < 0n ? Number(-r.effect) / 100 : null, Number(r.balance) / 100]);
      }
      sh.columns.forEach((c, i) => { c.width = [12, 18, 14, 18, 12, 14, 16, 14][i]; if (i >= 5) c.numFmt = "#,##0.00"; });
    }
  }
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="statement-${person}-${to}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
