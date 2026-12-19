/**
 * Author: Ravi Shanker Vidapalapati
 * Created (19 Dec 2026, tracker 1.72, owner 19 Dec 11:59 "a deposit of ₹100 from the investor's bank was entered by
 * mistake, I want to cancel it"): cancels an advance or deposit entered by mistake, on Advances and deposits.
 *
 * What it does, in one transaction:
 *  - the company lock first (the order every money save uses), then the advance and its payments locked;
 *  - refused when it is not ACTIVE (already cancelled or settled), when any money came back or was adjusted against
 *    it (those must be dealt with first), when it was paid from a drawer whose count for that day or later is already
 *    saved (the count would no longer agree; change that closing instead), or when its month is closed in the books;
 *  - the books entry of the payment is reversed on its own date (autoReverseForEdit; nothing is deleted), the payment
 *    and the advance become VOID, so the bank or drawer, "Money in each place" (an investor's money) and the
 *    reports leave it out; the reason, who and when go in the history (audit) and in the advance's remarks.
 * After an error that does not say whether it was saved, the advance is read again: VOID -> cancelled; still ACTIVE
 * -> not cancelled; unreadable -> not yet known (never "nothing was changed").
 */
import "server-only";
import type { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";

import { audit } from "@/lib/audit";
import { autoReverseForEdit } from "@/lib/ledger/reverse-in-tx";

type Row = RowDataPacket & Record<string, string | number | null>;
class Stop extends Error {}

export type CancelResult = { state: "cancelled" | "refused" | "not-cancelled" | "unknown"; message: string };

export async function cancelAdvanceCore(pool: Pool, user: { id: number; legal_business_id: number }, advanceId: number, reason: string): Promise<CancelResult> {
  const businessId = user.legal_business_id;
  const why = reason.trim();
  if (why.length < 3) return { state: "refused", message: "Write why it is cancelled (at least 3 letters)." };
  if (!Number.isSafeInteger(advanceId) || advanceId <= 0) return { state: "refused", message: "That advance was not found." };
  let conn: PoolConnection | null = null;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    const [heads] = await conn.execute<Row[]>(
      `SELECT advance_no, status, original_amount, remarks FROM acct_advances WHERE legal_business_id = ? AND id = ? FOR UPDATE`,
      [businessId, advanceId]);
    const a = heads[0];
    if (!a) throw new Stop("That advance was not found.");
    if (a.status === "VOID") throw new Stop(`${a.advance_no} is already cancelled.`);
    if (a.status !== "ACTIVE") throw new Stop(`${a.advance_no} is ${String(a.status).toLowerCase()}, so it cannot be cancelled here.`);
    const [txs] = await conn.execute<Row[]>(
      `SELECT id, transaction_type, status, amount, cash_account_id, DATE_FORMAT(transaction_date, '%Y-%m-%d') AS d
         FROM acct_advance_transactions WHERE legal_business_id = ? AND advance_id = ? FOR UPDATE`,
      [businessId, advanceId]);
    const live = txs.filter((t) => t.status === "CONFIRMED");
    if (live.some((t) => t.transaction_type !== "ADVANCE_PAID")) {
      throw new Stop(`Money has already come back or been adjusted against ${a.advance_no}. Deal with that first; nothing was cancelled.`);
    }
    for (const t of live) {
      if (t.cash_account_id !== null) {
        const [closed] = await conn.execute<Row[]>(
          `SELECT 1 FROM acct_cash_closings WHERE legal_business_id = ? AND cash_account_id = ? AND closing_date >= ? LIMIT 1`,
          [businessId, Number(t.cash_account_id), t.d]);
        if (closed.length) throw new Stop(`The drawer is already closed for ${t.d} or later, so this payment is part of that count. Change that closing instead; nothing was cancelled.`);
      }
      const undone = await autoReverseForEdit(conn, { businessId, userId: user.id, sourceType: "DEPOSIT_PAID", sourceId: Number(t.id), reason: `Cancelled: ${why}` });
      if (!undone.ok) {
        throw new Stop(undone.reason === "period-closed"
          ? `The month of ${undone.journalNo ?? "its books entry"} is closed, so it cannot be cancelled. Nothing was changed.`
          : "Its entry in the books could not be reversed. Nothing was changed.");
      }
    }
    await conn.execute(`UPDATE acct_advance_transactions SET status = 'VOID' WHERE legal_business_id = ? AND advance_id = ? AND status <> 'VOID'`, [businessId, advanceId]);
    const note = `Cancelled (entered by mistake): ${why.slice(0, 300)}`;
    await conn.execute(
      `UPDATE acct_advances SET status = 'VOID', remarks = CONCAT_WS(' | ', NULLIF(remarks, ''), ?) WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE'`,
      [note, businessId, advanceId]);
    await audit(conn, { businessId, userId: user.id, action: "advance.cancel", subject: "advance", subjectId: advanceId,
      details: { advanceNo: a.advance_no, amount: String(a.original_amount), payments: live.map((t) => Number(t.id)), before: { status: "ACTIVE" }, after: { status: "VOID" }, reason: why } });
    await conn.commit();
    return { state: "cancelled", message: `${a.advance_no} cancelled. Its books entry is reversed and the money counts as back in the account it was paid from.` };
  } catch (e) {
    await conn?.rollback().catch(() => {});
    if (e instanceof Stop) return { state: "refused", message: e.message };
    console.error("Advance cancel stopped:", e);
    // The cancel's own reply may have been lost: read the advance again on a fresh connection.
    const after = await pool.query<Row[]>(`SELECT status, advance_no FROM acct_advances WHERE legal_business_id = ? AND id = ?`, [businessId, advanceId])
      .then(([r]) => r[0], () => undefined);
    if (!after) return { state: "unknown", message: "The connection was lost, and it could not yet be confirmed whether it was cancelled. Open this page again in a minute and look at its status before trying again." };
    if (after.status === "VOID") return { state: "cancelled", message: `${after.advance_no} cancelled (confirmed after a connection problem).` };
    return { state: "not-cancelled", message: "It was not cancelled (checked after the error). Nothing was changed; you can try again." };
  } finally {
    conn?.release();
  }
}
