/**
 * Author: Ravi Shanker Vidapalapati
 * Created (2 Jan 2027, owner 2 Jan 18:02 "we need one consolidate statement for each chitti"): the chitti's statement
 * as Excel: every money record with the chitti's balance, the per-member summary, and its expenses. The same figures
 * as the Statement tab (chitStatement in chit.ts). Member PAN and Aadhaar are never in the file.
 */
import ExcelJS from "exceljs";

import { chitStatement } from "@/lib/chit";
import type { loadChitGroup } from "@/lib/chit-data";

const rs = (p: bigint | null) => (p === null ? null : Number(p) / 100);

export async function chitStatementWorkbook(d: NonNullable<Awaited<ReturnType<typeof loadChitGroup>>>, asOn: string): Promise<Buffer> {
  const st = chitStatement(d);
  const wb = new ExcelJS.Workbook();
  const money = (row: ExcelJS.Row, from: number) => row.eachCell((c, n) => { if (n >= from) c.numFmt = "#,##0.00"; });
  const s = wb.addWorksheet("Statement");
  s.columns = [{ width: 12 }, { width: 44 }, { width: 24 }, { width: 8 }, { width: 14 }, { width: 14 }, { width: 12 }, { width: 16 }, { width: 14 }];
  s.addRow([`${d.group.name} (${d.group.groupNo}): statement up to ${asOn}`]).font = { bold: true };
  s.addRow([`Chit value ${rs(d.group.value)?.toLocaleString("en-IN")} · ${d.group.members} members · ${d.group.months} months${d.group.status === "CANCELLED" ? " · CANCELLED" : ""}`]);
  s.addRow([]);
  s.addRow(["Date", "What", "Member", "Month", "Money in", "Money out", "Our fee", "For chit holder", "Balance"]).font = { bold: true };
  for (const r of st.rows) money(s.addRow([r.date, r.what, r.member ?? "", r.month ?? "", rs(r.moneyIn || null), rs(r.moneyOut || null), rs(r.fee), rs(r.held), rs(r.balance)]), 5);
  const t = s.addRow(["", "Total", "", "", rs(st.totals.moneyIn), rs(st.totals.moneyOut), rs(st.totals.fees), rs(st.totals.held), rs(st.totals.balance)]);
  t.font = { bold: true }; money(t, 5);

  const m = wb.addWorksheet("Members");
  m.columns = [{ width: 8 }, { width: 28 }, { width: 16 }, { width: 16 }, { width: 14 }, { width: 18 }];
  m.addRow(["Ticket", "Member", "Phone", "Paid in (net)", "Lifted in month", "Received at lift"]).font = { bold: true };
  for (const p of st.perMember) {
    const mem = d.members.find((x) => x.id === p.memberId);
    money(m.addRow([mem?.ticketNo ?? "", p.name, mem?.phone ?? "", rs(p.paid), p.liftedMonth ?? "", rs(p.received)]), 4);
  }

  const e = wb.addWorksheet("Expenses");
  e.columns = [{ width: 12 }, { width: 14 }, { width: 20 }, { width: 44 }, { width: 14 }, { width: 12 }];
  e.addRow(["Date", "Number", "Kind", "What", "Amount", "Status"]).font = { bold: true };
  for (const x of d.expenses) money(e.addRow([x.date, x.expenseNo, x.category, x.description, rs(x.amount), x.status]), 5);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
