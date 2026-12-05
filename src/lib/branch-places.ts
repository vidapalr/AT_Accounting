import "server-only";

import type { PoolConnection, RowDataPacket } from "mysql2/promise";

import { nextCode } from "@/lib/codes";

/**
 * Every branch needs its shop-floor stock place: bills take stock from it and stock moves arrive in it.
 * Made automatically when a branch is created (owner, 4 Dec 2026: a new branch could not bill or receive stock).
 */
export async function ensureBranchShopPlace(conn: PoolConnection, p: { businessId: number; divisionId: number; branchId: number; branchName: string; userId: number }): Promise<number> {
  const [have] = await conn.execute<RowDataPacket[]>(
    `SELECT id FROM acct_inventory_locations WHERE legal_business_id = ? AND branch_id = ? AND location_type = 'RETAIL' AND status = 'ACTIVE' ORDER BY id LIMIT 1`,
    [p.businessId, p.branchId]
  );
  if (have[0]) return Number(have[0].id);
  const code = await nextCode(conn, { table: "acct_inventory_locations", column: "location_code", prefix: "LOC-", width: 3, where: "legal_business_id = ?", params: [p.businessId] });
  const [made] = await conn.execute(
    `INSERT INTO acct_inventory_locations (legal_business_id, division_id, branch_id, location_code, location_name, location_type, status, created_by)
     VALUES (?, ?, ?, ?, ?, 'RETAIL', 'ACTIVE', ?)`,
    [p.businessId, p.divisionId, p.branchId, code, `${p.branchName} shop`.slice(0, 150), p.userId]
  );
  return Number((made as { insertId: number }).insertId);
}

/**
 * Every division needs its main store (central warehouse): purchases are received there and moved to the shops.
 * Made with the division, or by Branches > Finish set-up (owner, 5 Dec 2026: a new division could not buy stock).
 */
export async function ensureDivisionStore(conn: PoolConnection, p: { businessId: number; divisionId: number; divisionName: string; userId: number }): Promise<number> {
  const [have] = await conn.execute<RowDataPacket[]>(
    `SELECT id FROM acct_inventory_locations WHERE legal_business_id = ? AND division_id = ? AND location_type = 'CENTRAL_WAREHOUSE' AND status = 'ACTIVE' ORDER BY id LIMIT 1`,
    [p.businessId, p.divisionId]
  );
  if (have[0]) return Number(have[0].id);
  const code = await nextCode(conn, { table: "acct_inventory_locations", column: "location_code", prefix: "LOC-", width: 3, where: "legal_business_id = ?", params: [p.businessId] });
  const [made] = await conn.execute(
    `INSERT INTO acct_inventory_locations (legal_business_id, division_id, branch_id, location_code, location_name, location_type, status, created_by)
     VALUES (?, ?, NULL, ?, ?, 'CENTRAL_WAREHOUSE', 'ACTIVE', ?)`,
    [p.businessId, p.divisionId, code, `${p.divisionName} main store`.slice(0, 150), p.userId]
  );
  return Number((made as { insertId: number }).insertId);
}
