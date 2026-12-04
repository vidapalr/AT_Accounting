import "server-only";

import type { PoolConnection, RowDataPacket } from "mysql2/promise";

import { db } from "@/lib/db";
import { isMissingColumn } from "@/lib/db-errors";
import type { SoldBy } from "@/lib/sold-by-rules";

/** Staff who can be chosen as "Sold by": everyone working now (any branch; their own branch first on screen). */
export async function salesStaff(businessId: number): Promise<Array<{ id: number; name: string; branchId: number | null; userId: number | null }>> {
  const [rows] = await db.execute<RowDataPacket[]>(
    `SELECT id, full_name, branch_id, user_id FROM acct_employees WHERE legal_business_id = ? AND status = 'ACTIVE' ORDER BY full_name`,
    [businessId]
  ).catch(async (e) => {
    if (!isMissingColumn(e)) throw e;
    return db.execute<RowDataPacket[]>(`SELECT id, full_name, branch_id, NULL AS user_id FROM acct_employees WHERE legal_business_id = ? AND status = 'ACTIVE' ORDER BY full_name`, [businessId]);
  });
  return rows.map((r) => ({ id: Number(r.id), name: String(r.full_name), branchId: r.branch_id === null ? null : Number(r.branch_id), userId: r.user_id === null ? null : Number(r.user_id) }));
}

/** The chosen staff member must be a working member of this company. */
export async function soldByIsValid(conn: PoolConnection, businessId: number, s: SoldBy): Promise<boolean> {
  if (s.kind === "OWNER") return true;
  const [rows] = await conn.execute<RowDataPacket[]>(
    `SELECT id FROM acct_employees WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE'`, [businessId, s.employeeId]);
  return rows.length === 1;
}

/** Save "Sold by" on a bill (before migration 109 there is nowhere to keep it, so nothing happens). */
export async function saveSoldBy(conn: PoolConnection, businessId: number, saleId: number, s: SoldBy): Promise<void> {
  await conn.execute(
    `UPDATE acct_sales_headers SET sold_by_kind = ?, sold_by_employee_id = ? WHERE legal_business_id = ? AND id = ?`,
    [s.kind, s.employeeId, businessId, saleId]
  ).catch((e) => { if (!isMissingColumn(e)) throw e; });
}

/** Save the helper on a bill (null = none; before migration 113 nothing happens). The caller checks it first. */
export async function saveHelper(conn: PoolConnection, businessId: number, saleId: number, helperId: number | null): Promise<void> {
  await conn.execute(`UPDATE acct_sales_headers SET helper_employee_id = ? WHERE legal_business_id = ? AND id = ?`, [helperId, businessId, saleId])
    .catch((e) => { if (!isMissingColumn(e)) throw e; });
}

/** "Owner" or the staff member's name (and "& helper"), for the bill page and the printed bill. */
export async function soldByName(businessId: number, kind: unknown, employeeId: unknown, helperId?: unknown): Promise<string | null> {
  if (kind === undefined) return null;
  const name = async (id: unknown) => {
    const [rows] = await db.execute<RowDataPacket[]>(`SELECT full_name FROM acct_employees WHERE legal_business_id = ? AND id = ?`, [businessId, Number(id)]);
    return rows[0] ? String(rows[0].full_name) : null;
  };
  const seller = kind !== "STAFF" || !employeeId ? "Owner" : await name(employeeId);
  const helper = helperId ? await name(helperId) : null;
  return seller && helper ? `${seller} & ${helper}` : seller;
}
