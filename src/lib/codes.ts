import "server-only";
import type { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";

import { freeSku, skuBase, supplierPart } from "@/lib/readable-codes";

type Queryable = Pool | PoolConnection;

type CodeSpec = {
  /** Table and column are fixed names in our own code, never user input. */
  table: string;
  column: string;
  prefix: string;
  width: number;
  /** Extra filter, e.g. "legal_business_id = ?". */
  where?: string;
  params?: unknown[];
};

/**
 * Next running code such as SUP-0007. It looks at the highest number already
 * used with this prefix, so deleting or editing rows never reuses a number.
 */
export async function nextCode(db: Queryable, spec: CodeSpec): Promise<string> {
  const start = spec.prefix.length + 1;
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT MAX(CAST(SUBSTRING(${spec.column}, ${start}) AS UNSIGNED)) AS top
       FROM ${spec.table}
      WHERE ${spec.column} REGEXP ?
        ${spec.where ? `AND ${spec.where}` : ""}`,
    [`^${spec.prefix}[0-9]+$`, ...(spec.params ?? [])]
  );
  const next = Number(rows[0]?.top ?? 0) + 1;
  return `${spec.prefix}${String(next).padStart(spec.width, "0")}`;
}

/** EAN-13 check digit for the first 12 digits. */
export function ean13CheckDigit(first12: string): number {
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    sum += Number(first12[i]) * (i % 2 === 0 ? 1 : 3);
  }
  return (10 - (sum % 10)) % 10;
}

/**
 * Shop-own barcode (EAN-13, the 200 range is reserved for in-store use, so it
 * never clashes with a manufacturer barcode). Scannable by any normal scanner.
 */
export async function nextBarcode(db: Queryable): Promise<string> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT MAX(CAST(SUBSTRING(barcode, 4, 9) AS UNSIGNED)) AS top
       FROM acct_product_variants
      WHERE barcode REGEXP '^200[0-9]{10}$'`
  );
  const next = Number(rows[0]?.top ?? 0) + 1;
  const first12 = `200${String(next).padStart(9, "0")}`;
  return `${first12}${ean13CheckDigit(first12)}`;
}

/** A supplier's short code for SKUs (saved one, else the first two letters of the name; before migration 112, the name). */
export async function supplierShortCode(db: Queryable, businessId: number, supplierId: number | null): Promise<string> {
  if (!supplierId) return "";
  try {
    const [r] = await db.query<RowDataPacket[]>(`SELECT supplier_name, short_code FROM acct_suppliers WHERE legal_business_id = ? AND id = ?`, [businessId, supplierId]);
    return r[0] ? supplierPart(String(r[0].supplier_name), r[0].short_code ? String(r[0].short_code) : null) : "";
  } catch {
    const [r] = await db.query<RowDataPacket[]>(`SELECT supplier_name FROM acct_suppliers WHERE legal_business_id = ? AND id = ?`, [businessId, supplierId]);
    return r[0] ? supplierPart(String(r[0].supplier_name), null) : "";
  }
}

/** The next free readable SKU (KURTA-M-RED-SR, then -2 …); `exceptId` leaves an item's own SKU out when renaming it. */
export async function nextReadableSku(db: Queryable, businessId: number, p: { name: string; size?: string | null; colour?: string | null; supplier?: string }, exceptId = 0): Promise<string> {
  const base = skuBase(p);
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT sku FROM acct_product_variants WHERE legal_business_id = ? AND id <> ? AND (sku = ? OR sku LIKE ?)`,
    [businessId, exceptId, base, `${base}-%`]
  );
  return freeSku(base, rows.map((r) => String(r.sku)));
}
