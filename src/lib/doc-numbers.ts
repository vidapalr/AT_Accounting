import type { Connection, Pool, PoolConnection, RowDataPacket } from "mysql2/promise";

/**
 * Document numbers look like BB_DD_RR_TT_0001:
 *   BB = the company (setting doc_business_code, else the first letters of the group name)
 *   DD = the division (setting doc_division_code_<id>, else the first letters of its name); GP for group level
 *   RR = the branch (letters of its branch code); HQ when there is no branch
 *   TT = the kind of paper (SA sale, EX expense, AD advance, TF transfer, ...)
 * One place for every kind of paper, so nothing about one company is fixed in code.
 * Migration 087 keeps the first company's existing numbers (AB_AT_...) running on.
 */

import { companyDivisionLetters, divisionBranchLetters, PAPER_SUFFIX, paperBase, paperNumber, paperPattern, SERIAL_WIDTH, type PaperKind } from "./readable-codes.ts";

type Queryable = Pool | PoolConnection | Connection;

export class DocNumberError extends Error {}

/** Two capital letters from any text ("Main Road" -> "MA"); "XX" when there are none. */
export function twoLetters(text: string): string {
  const letters = text.toUpperCase().replace(/[^A-Z]/g, "");
  return letters.length >= 2 ? letters.slice(0, 2) : (letters + "XX").slice(0, 2);
}

/** A saved short code is used as given (letters only, 2 to 4). */
export function cleanCode(text: string): string | null {
  const c = text.toUpperCase().replace(/[^A-Z]/g, "");
  return c.length >= 2 ? c.slice(0, 4) : null;
}

async function setting(conn: Queryable, businessId: number, key: string): Promise<string> {
  const [rows] = await (conn as Pool).query<RowDataPacket[]>(
    `SELECT setting_value FROM acct_business_settings WHERE legal_business_id = ? AND setting_key = ?`,
    [businessId, key]
  );
  return String(rows[0]?.setting_value ?? "");
}

export async function businessDocCode(conn: Queryable, businessId: number): Promise<string> {
  const saved = cleanCode(await setting(conn, businessId, "doc_business_code"));
  if (saved) return saved;
  const named = await setting(conn, businessId, "brand_group_name");
  if (named) return twoLetters(named);
  const [rows] = await (conn as Pool).query<RowDataPacket[]>(
    `SELECT COALESCE(NULLIF(trading_name, ''), legal_name) AS n FROM acct_legal_businesses WHERE id = ?`,
    [businessId]
  );
  return twoLetters(String(rows[0]?.n ?? ""));
}

export async function divisionDocCode(conn: Queryable, businessId: number, divisionId: number): Promise<string> {
  // Letters the owner saved come first; otherwise the name's first two letters, never the same as another division's.
  const [rows] = await (conn as Pool).query<RowDataPacket[]>(
    `SELECT d.id, d.name, s.setting_value AS saved FROM acct_divisions d
       LEFT JOIN acct_business_settings s ON s.legal_business_id = d.legal_business_id AND s.setting_key = CONCAT('doc_division_code_', d.id)
      WHERE d.legal_business_id = ?`,
    [businessId]
  );
  if (!rows.some((r) => Number(r.id) === divisionId)) throw new DocNumberError("That division is not set up.");
  const letters = companyDivisionLetters(rows.map((r) => ({ id: Number(r.id), name: String(r.name), saved: r.saved ? cleanCode(String(r.saved)) : null })));
  return letters.get(divisionId)!;
}

/** A branch code made by the app ("AT-SB") carries the branch letters after the dash. */
export function lettersInCode(code: string | null | undefined): string | null {
  const m = /^[A-Z]{2,4}-([A-Z]{2,4})$/.exec(String(code ?? "").toUpperCase());
  return m ? m[1] : null;
}

/**
 * The branch's letters for paper numbers: from its readable code, else from its name, unique in the division
 * (owner, 4 Dec 2026: old codes gave "AT" from "ATX-ILAND..." and "BR" for every new branch).
 */
export async function branchDocCode(conn: Queryable, businessId: number, divisionId: number, branchId: number): Promise<string> {
  const [rows] = await (conn as Pool).query<RowDataPacket[]>(
    `SELECT id, branch_code, branch_name, status FROM acct_branches WHERE legal_business_id = ? AND division_id = ?`,
    [businessId, divisionId]
  );
  const me = rows.find((r) => Number(r.id) === branchId);
  if (!me || me.status !== "ACTIVE") throw new DocNumberError("That branch is not available.");
  const letters = divisionBranchLetters(rows.map((r) => ({ id: Number(r.id), name: String(r.branch_name), saved: lettersInCode(String(r.branch_code)) })));
  return letters.get(branchId)!;
}

/** The number prefix for a paper, e.g. AB_AT_KA_SA (group level: AB_GP_HQ_EX). */
export async function documentPrefix(
  conn: Queryable,
  p: { businessId: number; divisionId: number | null; branchId: number | null; kind: string }
): Promise<string> {
  const b = await businessDocCode(conn, p.businessId);
  if (p.divisionId === null) return `${b}_GP_HQ_${p.kind}`;
  const d = await divisionDocCode(conn, p.businessId, p.divisionId);
  const r = p.branchId === null ? "HQ" : await branchDocCode(conn, p.businessId, p.divisionId, p.branchId);
  return `${b}_${d}_${r}_${p.kind}`;
}

/**
 * Next number for a sale, purchase or customer return in the readable style (readable-codes.ts):
 * ABG_AT_MR_1226_0009, …_P, …_R. Inside the caller's transaction: the month's counter row is locked, and numbers
 * already saved are looked at too, so a number is never given twice.
 */
export async function nextPaperNumber(conn: Queryable, p: {
  businessId: number; divisionId: number | null; branchId: number | null; date: string; kind: PaperKind;
  table: "acct_sales_headers" | "acct_purchase_headers" | "acct_sales_returns"; column: "invoice_no" | "purchase_no" | "return_no";
}): Promise<string> {
  const company = await businessDocCode(conn, p.businessId);
  const division = p.divisionId === null ? "GP" : await divisionDocCode(conn, p.businessId, p.divisionId);
  const branch = p.divisionId === null || p.branchId === null ? "HQ" : await branchDocCode(conn, p.businessId, p.divisionId, p.branchId);
  const base = paperBase(company, division, branch, p.date);
  const key = `${base}${PAPER_SUFFIX[p.kind] ? `_${PAPER_SUFFIX[p.kind]}` : ""}`;
  await (conn as Pool).query(
    `INSERT INTO acct_document_sequences (legal_business_id, document_type, code_prefix, last_number) VALUES (?, ?, ?, 0) ON DUPLICATE KEY UPDATE id = id`,
    [p.businessId, p.kind, key]
  );
  const [seq] = await (conn as Pool).query<RowDataPacket[]>(
    `SELECT id, last_number FROM acct_document_sequences WHERE legal_business_id = ? AND document_type = ? AND code_prefix = ? FOR UPDATE`,
    [p.businessId, p.kind, key]
  );
  const [used] = await (conn as Pool).query<RowDataPacket[]>(
    `SELECT COALESCE(MAX(CAST(SUBSTRING(${p.column}, ?, ${SERIAL_WIDTH}) AS UNSIGNED)), 0) AS top FROM ${p.table} WHERE legal_business_id = ? AND ${p.column} REGEXP ?`,
    [base.length + 2, p.businessId, paperPattern(base, p.kind)]
  );
  const serial = Math.max(Number(seq[0].last_number), Number(used[0]?.top ?? 0)) + 1;
  await (conn as Pool).query(`UPDATE acct_document_sequences SET last_number = ? WHERE id = ?`, [serial, seq[0].id]);
  return paperNumber(base, serial, p.kind);
}

/** The branch a stock place belongs to (null for a warehouse), for paper numbers. */
export async function branchOfLocation(conn: Queryable, businessId: number, locationId: number): Promise<number | null> {
  const [r] = await (conn as Pool).query<RowDataPacket[]>(`SELECT branch_id FROM acct_inventory_locations WHERE legal_business_id = ? AND id = ?`, [businessId, locationId]);
  return r[0]?.branch_id === null || r[0]?.branch_id === undefined ? null : Number(r[0].branch_id);
}
