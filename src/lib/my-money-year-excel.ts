/**
 * Author: Ravi Shanker Vidapalapati
 * Created (1 Jan 2027, tracker: My money Year statements): the tax package as one Excel file, one sheet per part
 * (Profit and loss, Balance sheet, Portfolio, ITR figures, Abhiram Group, Earlier this year). The same figures as the
 * page, from the same YearPackage; amounts in rupees with two decimals.
 */
import ExcelJS from "exceljs";

import type { YearPackage } from "@/lib/my-money-year-data";
import { YEAR_LINE_WORDS, type Line } from "@/lib/my-money-year";

const rs = (p: bigint) => Number(p) / 100;

export async function yearWorkbook(y: YearPackage, ownerName: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const label = `${y.taxYear}-${String((y.taxYear + 1) % 100).padStart(2, "0")}`;
  const sheet = (name: string) => {
    const s = wb.addWorksheet(name);
    s.columns = [{ width: 60 }, { width: 18 }, { width: 18 }, { width: 18 }, { width: 12 }, { width: 14 }];
    s.addRow([`${ownerName}: ${name}, tax year ${label}, figures up to ${y.asOn}`]).font = { bold: true };
    s.addRow([]);
    return s;
  };
  const money = (s: ExcelJS.Worksheet, row: ExcelJS.Row) => { row.eachCell((c, n) => { if (n > 1) c.numFmt = "#,##0.00"; }); return s; };
  const lines = (s: ExcelJS.Worksheet, title: string, rows: Line[], total: bigint, totalLabel: string) => {
    s.addRow([title]).font = { bold: true };
    for (const r of rows) money(s, s.addRow([r.note ? `${r.label} (${r.note})` : r.label, rs(r.amount)]));
    const t = s.addRow([totalLabel, rs(total)]); t.font = { bold: true }; money(s, t);
    s.addRow([]);
  };

  const pl = sheet("Profit and loss");
  lines(pl, "Income", y.pnl.income, y.pnl.totalIncome, "Total income");
  lines(pl, "Spending", y.pnl.spending, y.pnl.totalSpending, "Total spending");
  money(pl, pl.addRow([y.pnl.surplus >= 0n ? "Saved this year" : "Spent more than earned", rs(y.pnl.surplus)])).lastRow!.font = { bold: true };
  for (const n of y.pnl.notTaxed) money(pl, pl.addRow([`Not taxed: ${n.label}`, rs(n.amount)]));
  if (y.pnl.takenFromBusiness > 0n) money(pl, pl.addRow(["Taken from Abhiram Group (not income)", rs(y.pnl.takenFromBusiness)]));

  const bs = sheet("Balance sheet");
  lines(bs, "What I own", y.balance.assets, y.balance.totalAssets, "Total");
  lines(bs, "What I owe", y.balance.liabilities, y.balance.totalLiabilities, "Total");
  money(bs, bs.addRow(["What I own, less what I owe", rs(y.balance.netWorth)])).lastRow!.font = { bold: true };
  if (y.check) {
    bs.addRow([]);
    bs.addRow([`Check from the My money start (${y.check.from}), investments at what was put in`]).font = { bold: true };
    for (const [k, v] of [["Worth at the start", y.check.opening], ["+ Money in", y.check.income], ["- Spent, with loan interest", y.check.spending],
      ["+ Share of the Abhiram Group profit", y.check.businessShare], ["- Income tax paid from the business", y.check.taxFromBusiness], ["Should be now", y.check.expected], ["Is now", y.check.closing],
      ["Difference", y.check.gap], ["+ Investments above what was put in", y.check.valueAbovePutIn]] as Array<[string, bigint]>) money(bs, bs.addRow([k, rs(v)]));
  }

  const pf = sheet("Portfolio");
  pf.addRow(["Investment", "Put in", "Value", "Gain", "Gain %", "Value on"]).font = { bold: true };
  for (const v of y.portfolio) money(pf, pf.addRow([v.name, rs(v.putIn), rs(v.value), rs(v.gain), v.gainPercent, v.valueOn ?? ""])).lastRow!.getCell(5).numFmt = "0.00";
  money(pf, pf.addRow(["Total", rs(y.portfolioTotal.putIn), rs(y.portfolioTotal.value), rs(y.portfolioTotal.value - y.portfolioTotal.putIn)])).lastRow!.font = { bold: true };

  const it = sheet("ITR figures");
  for (const [k, v] of [
    ["Salary (after the standard deduction)", y.itr.salary], ["Business: Abhiram Group, share so far", y.itr.business],
    ["Other sources: interest, dividends, rent, other", y.itr.otherSources], ["Income at slab rates", y.tax.total],
    ["Tax at slab rates, with rebate and cess", y.tax.estimate.total], ["Equity gains short term (20%)", y.itr.gains.short],
    ["Equity gains long term (12.5% above Rs 1,25,000)", y.itr.gains.long], ["Tax on equity gains, with cess", y.tax.gainsTax],
    ["Total tax", y.tax.totalTax], ["TDS on salary", y.tax.paid.salaryTds], ["TDS on business", y.tax.paid.businessTds],
    ["Advance / self-assessment tax", y.tax.paid.challans], [y.tax.balance >= 0n ? "Still to pay" : "Refund due (below zero)", y.tax.balance],
  ] as Array<[string, bigint]>) money(it, it.addRow([k, rs(v)]));
  it.addRow([]);
  it.addRow(["An estimate on the figures so far; the accountant confirms the return."]);

  if (y.proprietor) {
    const ag = sheet("Abhiram Group");
    ag.addRow(["Business bank (books)", "Balance"]).font = { bold: true };
    for (const b of y.banks) money(ag, ag.addRow([`${b.label} · ${b.bank} ${b.last4}`, rs(b.balance)]));
    if (y.equityNow !== null) money(ag, ag.addRow(["Net value to you (in the balance sheet)", rs(y.equityNow)])).lastRow!.font = { bold: true };
  }

  if (y.lines !== "needs-157") {
    const el = sheet("Earlier this year");
    el.addRow(["What", "Amount", "Date", "From"]).font = { bold: true };
    for (const l of y.lines) money(el, el.addRow([YEAR_LINE_WORDS[l.kind], rs(l.amount), l.receivedOn ?? "", l.note ?? ""]));
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
