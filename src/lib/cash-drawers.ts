import "server-only";

import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";

import { branchDocCode, divisionDocCode } from "@/lib/doc-numbers";
import { freeCashCode } from "@/lib/readable-codes";

export type CashType = "SHOP_CASH" | "PETTY_CASH" | "OWNER_HELD" | "OTHER";

export class DrawerError extends Error {}

/** Readable drawer code: AT_SB_CASH (petty: AT_SB_PETTY; group: GP_HQ_CASH), with _2, _3 … when taken. */
async function drawerCode(conn: PoolConnection, businessId: number, divisionId: number | null, branchId: number | null, type: CashType): Promise<string> {
  const div = divisionId === null ? "GP" : await divisionDocCode(conn, businessId, divisionId);
  const br = divisionId === null || branchId === null ? "HQ" : await branchDocCode(conn, businessId, divisionId, branchId);
  const base = `${div}_${br}_${type === "PETTY_CASH" ? "PETTY" : type === "OWNER_HELD" ? "OWNER" : "CASH"}`;
  const [rows] = await conn.execute<RowDataPacket[]>(`SELECT cash_code FROM acct_cash_accounts WHERE legal_business_id = ? AND cash_code LIKE ?`, [businessId, `${base}%`]);
  const used = new Set(rows.map((r) => String(r.cash_code)));
  if (!used.has(base)) return base;
  for (let n = 2; n < 1000; n += 1) if (!used.has(`${base}_${n}`)) return `${base}_${n}`;
  throw new DrawerError("No free drawer code left.");
}

/** Asset ledger accounts made by hand that nothing uses or has posted to yet (one made for a drawer can be picked). */
export async function unlinkedAssetAccounts(conn: Pick<PoolConnection, "execute">, businessId: number): Promise<Array<{ id: number; code: string; name: string }>> {
  const [rows] = await conn.execute<RowDataPacket[]>(
    `SELECT a.id, a.account_code, a.account_name FROM acct_chart_of_accounts a
      WHERE a.legal_business_id = ? AND a.account_type = 'ASSET' AND a.is_posting_account = 1 AND a.status = 'ACTIVE'
        AND a.is_system_account = 0 AND a.account_subtype IN ('CASH', 'OPERATING', 'CURRENT')
        AND NOT EXISTS (SELECT 1 FROM acct_journal_lines j WHERE j.account_id = a.id)
        AND NOT EXISTS (SELECT 1 FROM acct_cash_accounts c WHERE c.gl_account_id = a.id)
        AND NOT EXISTS (SELECT 1 FROM acct_bank_accounts b WHERE b.gl_account_id = a.id)
        AND a.account_code REGEXP '^1[0-9]{3}$'
      ORDER BY a.account_code`, [businessId]);
  return rows.map((r) => ({ id: Number(r.id), code: String(r.account_code), name: String(r.account_name) }));
}

/**
 * Makes a cash drawer and its own ledger account in the caller's transaction (business row locked by the caller).
 * The ledger code is automatic (1001 upwards); or an existing unused asset account is linked (`useAccountId`), and
 * turned into a cash account when nothing is posted to it yet.
 */
export async function createCashDrawer(conn: PoolConnection, p: {
  businessId: number; userId: number; name: string; type: CashType; divisionId: number | null; branchId: number | null;
  custodian: string; notes?: string | null; useAccountId?: number | null;
}): Promise<{ id: number; code: string; glCode: string }> {
  const code = await drawerCode(conn, p.businessId, p.divisionId, p.branchId, p.type);
  let glId: number;
  let glCode: string;
  if (p.useAccountId) {
    const free = await unlinkedAssetAccounts(conn, p.businessId);
    const pick = free.find((a) => a.id === p.useAccountId);
    if (!pick) throw new DrawerError("That ledger account is already used or is not an asset account. Choose another or let the app make one.");
    const [posted] = await conn.execute<RowDataPacket[]>(`SELECT 1 FROM acct_journal_lines WHERE account_id = ? LIMIT 1`, [pick.id]);
    if (posted.length === 0) {
      await conn.execute(
        `UPDATE acct_chart_of_accounts SET account_subtype = 'CASH', requires_division = ?, requires_branch = ?, is_system_account = 1, description = ?
          WHERE id = ? AND legal_business_id = ?`,
        [p.divisionId !== null ? 1 : 0, p.branchId !== null ? 1 : 0, `Physical business cash: ${code}`, pick.id, p.businessId]);
    }
    glId = pick.id;
    glCode = pick.code;
  } else {
    const [codes] = await conn.execute<RowDataPacket[]>(`SELECT account_code FROM acct_chart_of_accounts WHERE legal_business_id = ? AND account_code REGEXP '^1[0-9]{3}$'`, [p.businessId]);
    glCode = freeCashCode(codes.map((r) => String(r.account_code)));
    const [gl] = await conn.execute<ResultSetHeader>(
      `INSERT INTO acct_chart_of_accounts (legal_business_id, account_code, account_name, account_type, account_subtype, normal_balance,
         parent_account_id, is_posting_account, is_system_account, requires_division, requires_branch, status, description, created_by)
       VALUES (?, ?, ?, 'ASSET', 'CASH', 'DEBIT', NULL, 1, 1, ?, ?, 'ACTIVE', ?, ?)`,
      [p.businessId, glCode, p.name.slice(0, 150), p.divisionId !== null ? 1 : 0, p.branchId !== null ? 1 : 0, `Physical business cash: ${code}`, p.userId]);
    glId = gl.insertId;
  }
  const [made] = await conn.execute<ResultSetHeader>(
    `INSERT INTO acct_cash_accounts (legal_business_id, cash_code, cash_name, cash_type, division_id, branch_id, custodian_name, gl_account_id, status, notes, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`,
    [p.businessId, code, p.name.slice(0, 150), p.type, p.divisionId, p.branchId, p.custodian.slice(0, 150) || "Shop staff", glId, p.notes || null, p.userId]);
  await conn.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'CASH_ACCOUNT_CREATED', 'CASH_ACCOUNT', ?, ?)`,
    [p.businessId, p.userId, made.insertId, JSON.stringify({ cash_code: code, cash_type: p.type, gl_account_id: glId, gl_account_code: glCode, division_id: p.divisionId, branch_id: p.branchId })]);
  return { id: made.insertId, code, glCode };
}

/** Every branch needs a shop cash drawer to take cash and close the day; made with the branch, or when missing. */
export async function ensureBranchCashDrawer(conn: PoolConnection, p: { businessId: number; divisionId: number; branchId: number; branchName: string; userId: number }): Promise<number> {
  const [have] = await conn.execute<RowDataPacket[]>(
    `SELECT id FROM acct_cash_accounts WHERE legal_business_id = ? AND branch_id = ? AND cash_type = 'SHOP_CASH' AND status = 'ACTIVE' ORDER BY id LIMIT 1`,
    [p.businessId, p.branchId]);
  if (have[0]) return Number(have[0].id);
  const made = await createCashDrawer(conn, {
    businessId: p.businessId, userId: p.userId, name: `${p.branchName} cash`, type: "SHOP_CASH",
    divisionId: p.divisionId, branchId: p.branchId, custodian: "Shop staff",
  });
  return made.id;
}
