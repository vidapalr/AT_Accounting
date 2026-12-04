import "server-only";

import type { PoolConnection, RowDataPacket } from "mysql2/promise";

import { isMissingColumn, isMissingTable } from "@/lib/db-errors";
import { checkHandover, parseHandover, type Direction } from "@/lib/cash-handover";

/** A plain-words problem with the counted notes; the payment is not saved. */
export class HandoverError extends Error {}

export type SourceKind = "SALE" | "SALE_REFUND" | "EXPENSE" | "EXPENSE_PAYMENT" | "SUPPLIER_PAYMENT" | "STAFF_ADVANCE" | "SALE_PAYMENT";

/**
 * Keeps the notes counted on a cash payment and, when change went by UPI, the money move between the drawer and the
 * bank. Call inside the payment's transaction, after the payment row exists. Nothing counted = nothing kept.
 * Throws HandoverError when the notes do not add up, so the whole payment is refused with the reason.
 */
export async function saveCashHandover(conn: PoolConnection, p: {
  businessId: number; cashAccountId: number; date: string; direction: Direction; amountPaise: bigint; json: string;
  source: SourceKind; sourceId: number; saleId?: number | null; userId: number;
}): Promise<{ onlinePaise: bigint }> {
  const r = checkHandover(parseHandover(p.json), p.direction, p.amountPaise);
  if (r.kind === "NONE") return { onlinePaise: 0n };
  if (r.kind === "ERROR") throw new HandoverError(r.reason);
  const coins = (n: number) => (n > 0 ? { coins: n } : {});
  const received = JSON.stringify({ ...r.intoDrawer, ...coins(r.coinsIn) });
  const change = JSON.stringify({ ...r.outOfDrawer, ...coins(r.coinsOut) });
  try {
    await conn.execute(
      `INSERT INTO acct_cash_note_log (legal_business_id, cash_account_id, sale_id, source_type, source_id, moved_on, received_json, change_json, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [p.businessId, p.cashAccountId, p.saleId ?? null, p.source, p.sourceId, p.date, received, change, p.userId]);
  } catch (e) {
    if (isMissingColumn(e)) {
      await conn.execute(
        `INSERT INTO acct_cash_note_log (legal_business_id, cash_account_id, sale_id, moved_on, received_json, change_json, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [p.businessId, p.cashAccountId, p.saleId ?? null, p.date, received, change, p.userId]);
    } else if (!isMissingTable(e)) throw e;
  }
  if (!r.online) return { onlinePaise: 0n };
  const [bank] = await conn.execute<RowDataPacket[]>(
    `SELECT id FROM acct_bank_accounts WHERE legal_business_id = ? AND id = ? AND ownership_type = 'BUSINESS' AND status = 'ACTIVE'`,
    [p.businessId, r.online.bankId]);
  if (!bank[0]) throw new HandoverError("Choose the business bank or UPI account the change went through.");
  try {
    await conn.execute(
      `INSERT INTO acct_change_settlements (legal_business_id, cash_account_id, bank_account_id, direction, amount, moved_on, source_type, source_id, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [p.businessId, p.cashAccountId, r.online.bankId, r.online.direction, (Number(r.online.paise) / 100).toFixed(2), p.date, p.source, p.sourceId, p.userId]);
  } catch (e) {
    if (isMissingTable(e)) throw new HandoverError("Change by UPI is not set up yet. Run the database file 116_cash_handover in phpMyAdmin, or give the change in notes.");
    throw e;
  }
  return { onlinePaise: r.online.paise };
}

/** Business bank and UPI accounts for "change went by UPI to/from". */
export async function changeBanks(q: { execute: PoolConnection["execute"] }, businessId: number): Promise<Array<{ id: number; label: string }>> {
  const [rows] = await q.execute<RowDataPacket[]>(
    `SELECT id, account_label FROM acct_bank_accounts WHERE legal_business_id = ? AND ownership_type = 'BUSINESS' AND status = 'ACTIVE' ORDER BY account_label`, [businessId]);
  return rows.map((r) => ({ id: Number(r.id), label: String(r.account_label) }));
}
