import "server-only";

import ExcelJS from "exceljs";

import { getBrand } from "@/lib/brand";
import { db } from "@/lib/db";
import type { RowDataPacket } from "mysql2";
import { loadStockValue } from "@/lib/stock-value-data";
import { copyColumns, markupValue, parsePercent, totals, valueRows, VALUE_WORDS, type ValueKind, type ValueRow } from "@/lib/stock-value-core";
import type { ScopedUser } from "@/lib/scope";

/** What a copy of the stock value list holds, as asked on screen. Figures are always worked out again here. */
export type CopyRequest = {
  mode: "company" | "place";
  divisionId: number | null;
  placeId: number | null;
  columns: ValueKind[];
  forBank: boolean;
  percent: string;
  overrides: Record<string, string>;
};

export function readCopyRequest(raw: unknown): CopyRequest | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const kinds: ValueKind[] = ["COST", "LATEST", "SELLING", "MARKUP"];
  const id = (v: unknown) => { const n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : null; };
  const overrides: Record<string, string> = {};
  if (o.overrides && typeof o.overrides === "object") {
    for (const [k, v] of Object.entries(o.overrides as Record<string, unknown>).slice(0, 20000)) {
      if (/^\d+(:\d+)?$/.test(k) && /^\d{1,13}(\.\d{1,2})?$/.test(String(v))) overrides[k] = String(v);
    }
  }
  return {
    mode: o.mode === "place" ? "place" : "company",
    divisionId: id(o.divisionId), placeId: id(o.placeId),
    columns: Array.isArray(o.columns) ? o.columns.filter((c): c is ValueKind => kinds.includes(c as ValueKind)) : ["COST"],
    forBank: o.forBank === true,
    percent: typeof o.percent === "string" ? o.percent : "10",
    overrides,
  };
}

const rupees = (p: bigint) => Number(p) / 100;

/** Builds the copy: the rows, the columns shown, the totals and a plain title. */
export async function buildCopy(user: ScopedUser & { legal_business_id: number }, req: CopyRequest) {
  // The bank copy is at cost, with today's buying price and selling price if chosen; never the marked-up figure.
  const chosen = req.forBank ? req.columns.filter((c) => c !== "MARKUP") : req.columns;
  const columns = copyColumns(chosen, req.forBank);
  const bp = parsePercent(req.percent) ?? 1000;
  const overrides: Record<string, bigint> = {};
  for (const [k, v] of Object.entries(req.overrides)) overrides[k] = BigInt(Math.round(Number(v) * 100));
  const rows = valueRows(await loadStockValue(user, { divisionId: req.divisionId, placeId: req.placeId }), req.mode);
  const sum = totals(rows, bp, overrides);
  let where = "Whole company";
  if (req.placeId) {
    const [p] = await db.execute<RowDataPacket[]>(`SELECT location_name FROM acct_inventory_locations WHERE id = ? AND legal_business_id = ?`, [req.placeId, user.legal_business_id]);
    where = String(p[0]?.location_name ?? "One place");
  } else if (req.divisionId) {
    const [d] = await db.execute<RowDataPacket[]>(`SELECT name FROM acct_divisions WHERE id = ? AND legal_business_id = ?`, [req.divisionId, user.legal_business_id]);
    where = String(d[0]?.name ?? "One division");
  }
  const brand = await getBrand(user.legal_business_id);
  const pct = (bp / 100).toFixed(bp % 100 ? 2 : 0);
  const label = (k: ValueKind) => (k === "MARKUP" ? `Cost + ${pct}% (not the stock value)` : VALUE_WORDS[k]);
  return { rows, columns, bp, overrides, sum, where, brand, label };
}

const cellValue = (r: ValueRow, k: ValueKind, bp: number, overrides: Record<string, bigint>): number | string => {
  if (r.minus) return "—";
  if (k === "COST") return rupees(r.costPaise);
  if (k === "LATEST") return r.latestPaise === null ? "—" : rupees(r.latestPaise);
  if (k === "SELLING") return r.sellingPaise === null ? "—" : rupees(r.sellingPaise);
  return rupees(markupValue(r, bp, overrides));
};

export async function copyWorkbook(copy: Awaited<ReturnType<typeof buildCopy>>, asOn: string): Promise<Buffer> {
  const { rows, columns, bp, overrides, sum, where, brand, label } = copy;
  const book = new ExcelJS.Workbook();
  const ws = book.addWorksheet("Stock value");
  ws.addRow([`${brand.groupName}: stock value list`]).font = { bold: true, size: 14 };
  ws.addRow([`${where}, as on ${asOn}. Stock at cost is the weighted average cost in the books.`]);
  ws.addRow([]);
  const head = ["Item", "Code", "Place", "Quantity", "Cost per piece", ...columns.map(label)];
  ws.addRow(head).font = { bold: true };
  for (const r of rows) {
    ws.addRow([r.name, r.sku, r.place, Number(r.qtyMilli) / 1000, r.unitCostPaise === null ? "—" : rupees(r.unitCostPaise),
      ...columns.map((k) => cellValue(r, k, bp, overrides))]);
  }
  const totalFor = (k: ValueKind) => rupees(k === "COST" ? sum.cost : k === "LATEST" ? sum.latest : k === "SELLING" ? sum.selling : sum.markup);
  ws.addRow(["Total", "", "", Number(sum.qtyMilli) / 1000, "", ...columns.map(totalFor)]).font = { bold: true };
  ws.addRow([]);
  const notes: string[] = [];
  if (sum.minusRows) notes.push(`${sum.minusRows} item(s) show below zero on the books and are left out of the totals.`);
  if (columns.includes("LATEST") && sum.noLatest) notes.push(`${sum.noLatest} item(s) were never bought on a supplier bill: counted at cost in "today's buying price".`);
  if (columns.includes("SELLING") && sum.noSelling) notes.push(`${sum.noSelling} item(s) have no selling price set: left out of "selling price".`);
  if (columns.includes("MARKUP")) notes.push(`"Cost + ${(bp / 100).toFixed(bp % 100 ? 2 : 0)}%" is a planning figure, not the value of the stock.`);
  for (const n of notes) ws.addRow([n]);
  ws.columns.forEach((c, i) => { c.width = i === 0 ? 40 : i === 2 ? 26 : 16; });
  for (let c = 4; c <= head.length; c++) ws.getColumn(c).numFmt = c === 4 ? "#,##0.###" : "#,##0.00";
  return Buffer.from(await book.xlsx.writeBuffer());
}
