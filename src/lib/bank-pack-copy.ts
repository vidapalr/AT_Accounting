import "server-only";

import ExcelJS from "exceljs";

import { drawingPower, packFromJson, type BankTerms, type DrawingPower, type MonthFigures } from "@/lib/bank-pack-core";

const rs = (p: bigint) => Number(p) / 100;

export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
}

/** A saved version read back with its drawing power worked out again from the saved figures and terms. */
export function openSaved(json: string): { f: MonthFigures; terms: BankTerms; used: bigint | null; dp: DrawingPower } | null {
  const v = packFromJson(json);
  if (!v) return null;
  return { ...v, dp: drawingPower(v.f, v.terms, v.used) };
}

/** The pack as an Excel file: Summary, Profit, Balance sheet, Drawing power. Stock always at cost. */
export async function packWorkbook(p: { brandName: string; version: number; f: MonthFigures; terms: BankTerms; dp: DrawingPower }): Promise<Buffer> {
  const { f, terms, dp } = p;
  const book = new ExcelJS.Workbook();
  const title = `${p.brandName}: monthly statement for ${monthLabel(f.month)} (version ${p.version})`;
  const sheet = (name: string) => {
    const ws = book.addWorksheet(name);
    ws.addRow([title]).font = { bold: true, size: 13 };
    ws.addRow([`${f.from} to ${f.to}${f.partial ? " (month not over: figures up to this day)" : ""}. Stock is valued at cost.`]);
    ws.addRow([]);
    ws.getColumn(1).width = 44;
    ws.getColumn(2).width = 18;
    ws.getColumn(2).numFmt = "#,##0.00";
    return ws;
  };
  const rows = (ws: ExcelJS.Worksheet, list: [string, bigint | string][], boldFrom?: string[]) => {
    for (const [k, v] of list) {
      const r = ws.addRow([k, typeof v === "bigint" ? rs(v) : v]);
      if (boldFrom?.includes(k)) r.font = { bold: true };
    }
  };

  rows(sheet("Summary"), [
    ["Sales (after discounts and returns)", f.sales],
    ["Goods bought (at cost)", f.purchases],
    ["Supplier bills in the month", String(f.purchaseBills)],
    ["Opening stock (at cost)", f.openingStock],
    ["Closing stock (at cost)", f.closingStock],
    ["Money customers owe", f.debtors],
    ["Money owed to suppliers", f.creditors],
    ["Cash and bank", f.cash],
    ["Loans", f.loans],
    ["Gross profit", f.gross],
    ["Operating profit", f.operating],
    ["Net profit", f.net],
    ["Drawing power", dp.drawingPower],
  ], ["Net profit", "Drawing power"]);

  rows(sheet("Profit"), [
    ["Sales (after discounts and returns)", f.sales],
    ["  of which returns taken off", f.returns],
    ["Cost of goods sold", f.costOfGoods],
    ["Gross profit", f.gross],
    ["Running expenses", f.runningExpenses],
    ["Operating profit", f.operating],
    ["Set-up costs", f.setupCosts],
    ["Net profit", f.net],
  ], ["Gross profit", "Operating profit", "Net profit"]);

  const bs = sheet("Balance sheet");
  bs.addRow(["Assets"]).font = { bold: true };
  rows(bs, f.assets.map((a) => [a.name, a.amount]));
  rows(bs, [["Total assets", f.totalAssets]], ["Total assets"]);
  bs.addRow([]);
  bs.addRow(["Liabilities"]).font = { bold: true };
  rows(bs, f.liabilities.map((a) => [a.name, a.amount]));
  bs.addRow(["Capital"]).font = { bold: true };
  rows(bs, f.capital.map((a) => [a.name, a.amount]));
  rows(bs, [["Profit to date (not yet moved to capital)", f.profitToDate], ["Total liabilities and capital", f.totalLiabilitiesAndCapital]], ["Total liabilities and capital"]);

  const list: [string, bigint | string][] = [
    ["Closing stock (at cost)", f.closingStock],
    ["Less: money owed to suppliers", f.creditors],
    ["Paid stock", dp.paidStock],
    [`Stock margin ${terms.stockMarginPct}%: counts`, dp.fromStock],
    ["Money customers owe", f.debtors],
    [`Less: older than ${terms.debtorDays} days`, f.debtorsOld],
    ["Debts that count", dp.goodDebts],
    [`Debtors margin ${terms.debtorMarginPct}%: counts`, dp.fromDebts],
    ["Drawing power", dp.drawingPower],
  ];
  if (terms.limitPaise !== null) list.push(["OD limit", terms.limitPaise]);
  if (dp.canDraw !== null) list.push(["Can draw (smaller of the two)", dp.canDraw]);
  if (dp.used !== null) list.push(["OD used at month end", dp.used]);
  if (dp.headroom !== null) list.push([dp.headroom < 0n ? "Over by" : "Still available", dp.headroom < 0n ? -dp.headroom : dp.headroom]);
  rows(sheet("Drawing power"), list, ["Drawing power", "Can draw (smaller of the two)"]);
  return Buffer.from(await book.xlsx.writeBuffer());
}
