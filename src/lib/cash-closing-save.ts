/**
 * Author: Ravi Shanker Vidapalapati
 * Created (16 Dec 2026, tracker 1.70, review D16e "deposit versus daily closing"): saving one day's cash closing,
 * moved here from cash-closing-actions.ts.
 * Before: the closing read the cash movements, then saved the closing, its change history and the later days'
 * openings as separate statements with no transaction and no lock, so a deposit (or a payment, or a cancel) saved
 * in between was left out of a closing that then counted it as missing, and a failure midway left half a closing.
 * Now: one transaction, the company lock first (the same lock deposits, Owner money and expense payments take), and
 * every figure read under it; the old books entry (when the cash taken away changes) is reversed in the same
 * transaction. Either all of it is saved or nothing is.
 */
import "server-only";
import type { Pool, RowDataPacket } from "mysql2/promise";

import { dayBefore, loadCashMovements, previousClosing } from "@/lib/cash-closing";
import { autoReverseForEdit } from "@/lib/ledger/reverse-in-tx";
import { cashDifference, expectedCash, noteSaysTakenAway, paiseText, rechainClosings } from "@/lib/cash-math";

export type ClosingInput = {
  accountId: number; date: string; note: string; counted: bigint; takenOut: bigint; openingTyped: bigint | null;
  takenTo: "BANK" | "OWNER" | "CASH" | null; takenBankId: number | null; takenCashId: number | null; takenOwnerId: number | null;
  denomJson: string | null; canRedo: boolean; undoBooks: boolean;
};
export type ClosingResult = { kind: "saved" | "error"; message: string };

export async function saveCashClosingCore(pool: Pool, user: { id: number; legal_business_id: number }, i: ClosingInput): Promise<ClosingResult> {
  const businessId = user.legal_business_id;
  const { accountId, date, note, counted, takenOut, openingTyped, takenTo, takenBankId, takenCashId, takenOwnerId, denomJson } = i;
  const fail = (message: string): ClosingResult => ({ kind: "error", message });
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    const r = await inside();
    if (r.kind === "saved") await conn.commit(); else await conn.rollback();
    return r;
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }

  async function inside(): Promise<ClosingResult> {
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (17 Dec 2026, tracker 1.70, review D17 "closing and a late entry in the same second"):
     * Before: the closing's time was set when its row was written, to the second, and a later entry dated on or before
     * the closed day counts as "late" only when it was made AFTER that time (created_at > closed_at). An entry made in
     * the same second as the closing (after it) was neither in the closing nor late, so it dropped out of the drawer.
     * Now: the closing's time (`boundary`) is taken first, then the save waits until the database clock has passed
     * that second before reading anything. So every entry made in the boundary second or earlier is already there when
     * the closing reads (it is counted in this closing), and every entry made later has a time after the boundary
     * (it is counted as late in the next one). The closing row stores exactly this boundary.
     */
    const [[{ boundary }]] = await conn.query<RowDataPacket[]>(`SELECT DATE_FORMAT(NOW(), '%Y-%m-%d %H:%i:%s') AS boundary`);
    for (let i = 0; i < 30; i++) {
      const [[{ passed }]] = await conn.query<RowDataPacket[]>(`SELECT NOW() > ? AS passed`, [boundary]);
      if (Number(passed) === 1) break;
      await new Promise((r) => setTimeout(r, 60));
    }
    const [accounts] = await conn.execute<RowDataPacket[]>(
      `SELECT id FROM acct_cash_accounts WHERE id = ? AND legal_business_id = ? AND status = 'ACTIVE'`,
      [accountId, businessId]
    );
    if (accounts.length !== 1) return fail("That cash drawer is not available.");

    const [existing] = await conn.execute<RowDataPacket[]>(
      `SELECT id FROM acct_cash_closings WHERE legal_business_id = ? AND cash_account_id = ? AND closing_date = ?`,
      [businessId, accountId, date]
    );
    if (existing.length > 0 && !i.canRedo) {
      return fail("This day is already closed. Ask the owner or accountant to change it.");
    }

    let needUndo = false;
    if (existing.length > 0) {
      // Once the cash taken away is in the books, changing it would make the books and this record disagree.
      const [old] = await conn.execute<RowDataPacket[]>(`SELECT taken_out, taken_to, taken_bank_id FROM acct_cash_closings WHERE id = ?`, [existing[0].id]);
      const [posted] = await conn.execute<RowDataPacket[]>(
        `SELECT j.id FROM acct_journal_entries j
          WHERE j.legal_business_id = ? AND j.source_type = 'CASH_TAKEN' AND j.source_id = ? AND j.status = 'POSTED'
            AND NOT EXISTS (SELECT 1 FROM acct_journal_reversals r WHERE r.legal_business_id = j.legal_business_id AND r.original_journal_id = j.id) LIMIT 1`,
        [businessId, existing[0].id]
      );
      const o = old[0];
      let oldCash: number | null = null, oldOwner: number | null = null;
      try {
        const [more] = await conn.execute<RowDataPacket[]>(`SELECT taken_cash_id, taken_owner_account_id FROM acct_cash_closings WHERE id = ?`, [existing[0].id]);
        oldCash = more[0]?.taken_cash_id ? Number(more[0].taken_cash_id) : null;
        oldOwner = more[0]?.taken_owner_account_id ? Number(more[0].taken_owner_account_id) : null;
      } catch (e) {
        if ((e as { code?: string }).code !== "ER_BAD_FIELD_ERROR") throw e; // before migration 076
      }
      const changed = oldCash !== takenCashId || oldOwner !== takenOwnerId || paiseText(takenOut) !== paiseText(BigInt(Math.round(Number(o?.taken_out ?? 0) * 100))) || (o?.taken_to ?? null) !== takenTo || (o?.taken_bank_id ? Number(o.taken_bank_id) : null) !== takenBankId;
      if (posted.length > 0 && changed) {
        if (!i.undoBooks) {
          return fail("The cash taken away on this day is already in the books. Tick \"Reverse the old entry in the books\" to change it.");
        }
        needUndo = true;
      }
    }

    const prev = await previousClosing(conn, businessId, accountId, date);
    const opening = prev ? prev.counted : (openingTyped ?? 0n);
    const lines = await loadCashMovements(conn, businessId, accountId, prev ? prev.date : dayBefore(date), date, prev ? prev.since : null);
    const cashIn = lines.filter((l) => l.direction === "IN").reduce((s, l) => s + l.amount, 0n);
    const cashOut = lines.filter((l) => l.direction === "OUT").reduce((s, l) => s + l.amount, 0n);
    const expected = expectedCash({ opening, cashIn, cashOut, takenOut });
    const diff = cashDifference(expected, counted);
    // More taken away than the system knows was in the drawer: the extra cash came from somewhere that is not
    // recorded (a sale, owner money, another drawer). Taking it out here would leave the books below zero.
    const beforeTaking = expected + takenOut;
    if (takenOut > 0n && takenOut > beforeTaking) {
      return fail(`₹${paiseText(takenOut)} taken away, but the system knew of only ₹${paiseText(beforeTaking > 0n ? beforeTaking : 0n)} in this drawer. Record where the extra cash came from first (a sale, Owner money in, or cash from another drawer), or record the deposit from where the money really came from.`);
    }
    // Counted before the cash was taken out: the count is exactly the expected cash plus what was taken away.
    if (takenOut > 0n && diff === takenOut) {
      return fail(`It looks like the cash was counted before the ₹${paiseText(takenOut)} was taken out. "Counted" is what is left in the drawer after taking it out: ₹${paiseText(counted - takenOut)}.`);
    }
    if (diff !== 0n && note.length < 3) {
      return fail("The count does not match. Write a short reason, for example: gave change, will check tomorrow.");
    }
    // The note says cash went to the bank or the owner, but nothing was entered as taken away: the count then still
    // includes that cash and tomorrow starts with money that is not in the drawer.
    if (takenOut === 0n && diff > 0n && noteSaysTakenAway(note)) {
      return fail(`Your note says cash was taken away, but "Cash taken away" is 0. Count only what is left in the drawer, put the amount taken (here maybe ₹${paiseText(diff)}) under "Cash taken away" and choose where it went.`);
    }

    if (needUndo) {
      // Reverse the old entry (it stays in the books as reversed, nothing is deleted); the closing then posts again
      // with the new figures. Review D16e: in the same transaction as the closing (before: its own transaction).
      const undone = await autoReverseForEdit(conn, { businessId, userId: user.id, sourceType: "CASH_TAKEN", sourceId: Number(existing[0].id), reason: `Cash closing of ${date} changed` });
      if (!undone.ok) {
        return fail(undone.reason === "period-closed" ? `The month of ${undone.journalNo ?? "that entry"} is closed, so it cannot be reversed. Ask the accountant.` : "The old entry could not be reversed. Nothing was changed.");
      }
    }

    const values = [
      paiseText(opening), paiseText(cashIn), paiseText(cashOut), paiseText(takenOut),
      paiseText(expected), paiseText(counted), paiseText(diff), note || null, denomJson, takenTo, takenBankId,
    ];
    if (existing.length > 0) {
      await conn.execute(
        `UPDATE acct_cash_closings
            SET opening_amount = ?, cash_in = ?, cash_out = ?, taken_out = ?, expected_amount = ?,
                counted_amount = ?, difference = ?, note = ?, denominations_json = ?, taken_to = ?, taken_bank_id = ?, redone_by = ?, redone_at = ?
          WHERE id = ? AND legal_business_id = ?`,
        [...values, user.id, boundary, existing[0].id, businessId]
      );
    } else {
      await conn.execute(
        `INSERT INTO acct_cash_closings
           (legal_business_id, cash_account_id, closing_date, opening_amount, cash_in, cash_out, taken_out,
            expected_amount, counted_amount, difference, note, denominations_json, taken_to, taken_bank_id, closed_by, closed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [businessId, accountId, date, ...values, user.id, boundary]
      );
    }
    if (takenCashId !== null || takenOwnerId !== null || existing.length > 0) {
      try {
        await conn.execute(
          `UPDATE acct_cash_closings SET taken_cash_id = ?, taken_owner_account_id = ?
            WHERE legal_business_id = ? AND cash_account_id = ? AND closing_date = ?`,
          [takenCashId, takenOwnerId, businessId, accountId, date]
        );
      } catch (e) {
        // Before migration 076 only; anything else stops the save (review D16e: no silent read or write failure).
        if ((e as { code?: string }).code !== "ER_BAD_FIELD_ERROR") throw e;
      }
    }
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
       VALUES (?, ?, ?, 'CASH_CLOSING', ?, ?)`,
      [businessId, user.id, existing.length > 0 ? "CASH_CLOSING_REDONE" : "CASH_CLOSED", accountId,
       JSON.stringify({ date, expected: paiseText(expected), counted: paiseText(counted), difference: paiseText(diff), note, denominations: denomJson ? JSON.parse(denomJson) : null })]
    );
    // A changed day: later closings of this drawer open with the new count, so their expected and difference are
    // worked out again (their counts stay). Each change goes to the change history.
    let rechained = 0;
    if (existing.length > 0) {
      const [later] = await conn.execute<RowDataPacket[]>(
        `SELECT id, DATE_FORMAT(closing_date, '%Y-%m-%d') AS d, ROUND(cash_in*100) AS i, ROUND(cash_out*100) AS o, ROUND(taken_out*100) AS t,
                ROUND(counted_amount*100) AS c, ROUND(opening_amount*100) AS op, ROUND(difference*100) AS df
           FROM acct_cash_closings WHERE legal_business_id = ? AND cash_account_id = ? AND closing_date > ? ORDER BY closing_date`,
        [businessId, accountId, date]
      );
      const fixed = rechainClosings(counted, later.map((l) => ({ id: Number(l.id), cashIn: BigInt(l.i), cashOut: BigInt(l.o), takenOut: BigInt(l.t), counted: BigInt(l.c) })));
      for (const f of fixed) {
        const old = later.find((l) => Number(l.id) === f.id)!;
        if (BigInt(old.op) === f.opening) continue;
        await conn.execute(
          `UPDATE acct_cash_closings SET opening_amount = ?, expected_amount = ?, difference = ? WHERE id = ? AND legal_business_id = ?`,
          [paiseText(f.opening), paiseText(f.expected), paiseText(f.difference), f.id, businessId]
        );
        await conn.execute(
          `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
           VALUES (?, ?, 'CASH_CLOSING_RECHAINED', 'CASH_CLOSING', ?, ?)`,
          [businessId, user.id, accountId, JSON.stringify({ date: old.d, because: date, before: { opening: paiseText(BigInt(old.op)), difference: paiseText(BigInt(old.df)) }, after: { opening: paiseText(f.opening), difference: paiseText(f.difference) } })]
        );
        rechained += 1;
      }
    }

    const tail = rechained ? ` ${rechained} later day(s) now start from this count.` : "";
    return { kind: "saved", message: (diff === 0n ? "Day closed. The cash matches exactly." : `Day closed. Cash is ${diff < 0n ? "short" : "extra"} by ₹${paiseText(diff < 0n ? -diff : diff)}.`) + tail };
  }
}
