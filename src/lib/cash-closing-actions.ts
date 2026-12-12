"use server";

import { cashAccountInScope } from "@/lib/scope";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { canRedoCashClosing } from "@/lib/access";
import { dayBefore, loadCashMovements, previousClosing } from "@/lib/cash-closing";
import { denominationTotal, parseDenominations } from "@/lib/cash-denominations";
import { autoReverseForEdit } from "@/lib/ledger/reverse-in-tx";
import { cashDifference, expectedCash, noteSaysTakenAway, paiseText, parseRupees, rechainClosings } from "@/lib/cash-math";

const PAGE = "/accounting/cash-closing";
const validDate = (v: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const todayIso = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

function go(account: number, date: string, kind: "saved" | "error", message: string): never {
  redirect(`${PAGE}?account=${account}&date=${date}&${kind}=${encodeURIComponent(message.slice(0, 220))}`);
}

export async function closeCashDayAction(formData: FormData) {
  const user = await requireAccess("cash_closing");
  const businessId = user.legal_business_id;
  const text = (n: string) => String(formData.get(n) ?? "").trim();
  const accountId = Number(text("cash_account_id"));
  const date = text("closing_date");
  const note = text("note").slice(0, 300);

  if (!Number.isInteger(accountId) || accountId <= 0) redirect(PAGE);
  if (!(await cashAccountInScope(user, businessId, accountId))) redirect(PAGE);
  if (!validDate(date) || date > todayIso()) go(accountId, todayIso(), "error", "Choose a valid day, not in the future.");

  let counted: bigint, takenOut: bigint, openingTyped: bigint | null = null;
  try {
    counted = parseRupees(text("counted"));
    takenOut = text("taken_out") === "" ? 0n : parseRupees(text("taken_out"));
    if (text("opening") !== "") openingTyped = parseRupees(text("opening"));
  } catch {
    go(accountId, date, "error", "Enter the amounts in rupees, for example 12500 or 12500.50.");
  }

  // Where the cash taken away went: nothing, a bank account, another cash drawer, the owner, or an owner account.
  const toRaw = text("taken_to");
  let takenTo: "BANK" | "OWNER" | "CASH" | null = null;
  let takenBankId: number | null = null;
  let takenCashId: number | null = null;
  let takenOwnerId: number | null = null;
  if (takenOut > 0n) {
    const bank = /^BANK:([1-9]\d*)$/.exec(toRaw);
    const cashTo = /^CASH:([1-9]\d*)$/.exec(toRaw);
    const ownerAcc = /^OWNERACC:([1-9]\d*)$/.exec(toRaw);
    if (toRaw === "OWNER") takenTo = "OWNER";
    else if (bank) { takenTo = "BANK"; takenBankId = Number(bank[1]); }
    else if (cashTo) { takenTo = "CASH"; takenCashId = Number(cashTo[1]); }
    else if (ownerAcc) { takenTo = "OWNER"; takenOwnerId = Number(ownerAcc[1]); }
    else go(accountId, date, "error", "Say where the cash taken away went: a bank account, another cash drawer, or the owner.");
    if (takenBankId !== null) {
      const [b] = await db.execute<RowDataPacket[]>(
        `SELECT id FROM acct_bank_accounts WHERE id = ? AND legal_business_id = ? AND ownership_type = 'BUSINESS' AND status = 'ACTIVE'`,
        [takenBankId, businessId]
      );
      if (b.length !== 1) go(accountId, date, "error", "That bank account cannot be used.");
    }
    if (takenCashId !== null || takenOwnerId !== null) {
      // These two need the database step "076_owner_accounts_cash_destinations".
      try {
        await db.execute(`SELECT taken_cash_id, taken_owner_account_id FROM acct_cash_closings LIMIT 0`);
        if (takenCashId !== null) {
          if (takenCashId === accountId) go(accountId, date, "error", "Pick a different drawer from the one you are closing.");
          const [c] = await db.execute<RowDataPacket[]>(
            `SELECT id FROM acct_cash_accounts WHERE id = ? AND legal_business_id = ? AND status = 'ACTIVE'`,
            [takenCashId, businessId]
          );
          if (c.length !== 1) go(accountId, date, "error", "That cash drawer cannot be used.");
        }
        if (takenOwnerId !== null) {
          const [o] = await db.execute<RowDataPacket[]>(
            `SELECT id FROM acct_owner_accounts WHERE id = ? AND legal_business_id = ? AND status = 'ACTIVE'`,
            [takenOwnerId, businessId]
          );
          if (o.length !== 1) go(accountId, date, "error", "That owner account cannot be used.");
        }
      } catch (e) {
        if (e && typeof e === "object" && "digest" in e && String((e as { digest: unknown }).digest).startsWith("NEXT_REDIRECT")) throw e;
        go(accountId, date, "error", "This needs the new database step (076_owner_accounts_cash_destinations) to be run first.");
      }
    }
  }

  let denomJson: string | null = null;
  try {
    const d = parseDenominations(text("denominations"));
    if (d) {
      if (denominationTotal(d.notes, d.coins) !== counted) {
        go(accountId, date, "error", "The notes do not add up to the amount counted. Please count again.");
      }
      denomJson = JSON.stringify({ notes: d.notes, coins: Number(d.coins) });
    }
  } catch (e) {
    if (e && typeof e === "object" && "digest" in e && String((e as { digest: unknown }).digest).startsWith("NEXT_REDIRECT")) throw e;
    go(accountId, date, "error", "The note counts are not valid. Please count again.");
  }

  const [accounts] = await db.execute<RowDataPacket[]>(
    `SELECT id FROM acct_cash_accounts WHERE id = ? AND legal_business_id = ? AND status = 'ACTIVE'`,
    [accountId, businessId]
  );
  if (accounts.length !== 1) go(accountId, date, "error", "That cash drawer is not available.");

  const [existing] = await db.execute<RowDataPacket[]>(
    `SELECT id FROM acct_cash_closings WHERE legal_business_id = ? AND cash_account_id = ? AND closing_date = ?`,
    [businessId, accountId, date]
  );
  if (existing.length > 0 && !canRedoCashClosing(user.role)) {
    go(accountId, date, "error", "This day is already closed. Ask the owner or accountant to change it.");
  }

  let needUndo = false;
  if (existing.length > 0) {
    // Once the cash taken away is in the books, changing it would make the books and this record disagree.
    const [old] = await db.execute<RowDataPacket[]>(`SELECT taken_out, taken_to, taken_bank_id FROM acct_cash_closings WHERE id = ?`, [existing[0].id]);
    const [posted] = await db.execute<RowDataPacket[]>(
      `SELECT j.id FROM acct_journal_entries j
        WHERE j.legal_business_id = ? AND j.source_type = 'CASH_TAKEN' AND j.source_id = ? AND j.status = 'POSTED'
          AND NOT EXISTS (SELECT 1 FROM acct_journal_reversals r WHERE r.legal_business_id = j.legal_business_id AND r.original_journal_id = j.id) LIMIT 1`,
      [businessId, existing[0].id]
    );
    const o = old[0];
    let oldCash: number | null = null, oldOwner: number | null = null;
    try {
      const [more] = await db.execute<RowDataPacket[]>(`SELECT taken_cash_id, taken_owner_account_id FROM acct_cash_closings WHERE id = ?`, [existing[0].id]);
      oldCash = more[0]?.taken_cash_id ? Number(more[0].taken_cash_id) : null;
      oldOwner = more[0]?.taken_owner_account_id ? Number(more[0].taken_owner_account_id) : null;
    } catch { /* before migration 076 */ }
    const changed = oldCash !== takenCashId || oldOwner !== takenOwnerId || paiseText(takenOut) !== paiseText(BigInt(Math.round(Number(o?.taken_out ?? 0) * 100))) || (o?.taken_to ?? null) !== takenTo || (o?.taken_bank_id ? Number(o.taken_bank_id) : null) !== takenBankId;
    if (posted.length > 0 && changed) {
      if (text("undo_books") !== "1") {
        go(accountId, date, "error", "The cash taken away on this day is already in the books. Tick \"Reverse the old entry in the books\" to change it.");
      }
      needUndo = true;
    }
  }

  const prev = await previousClosing(db, businessId, accountId, date);
  const opening = prev ? prev.counted : (openingTyped ?? 0n);
  const lines = await loadCashMovements(db, businessId, accountId, prev ? prev.date : dayBefore(date), date, prev ? prev.since : null);
  const cashIn = lines.filter((l) => l.direction === "IN").reduce((s, l) => s + l.amount, 0n);
  const cashOut = lines.filter((l) => l.direction === "OUT").reduce((s, l) => s + l.amount, 0n);
  const expected = expectedCash({ opening, cashIn, cashOut, takenOut });
  const diff = cashDifference(expected, counted);
  // More taken away than the system knows was in the drawer: the extra cash came from somewhere that is not
  // recorded (a sale, owner money, another drawer). Taking it out here would leave the books below zero.
  const beforeTaking = expected + takenOut;
  if (takenOut > 0n && takenOut > beforeTaking) {
    go(accountId, date, "error", `₹${paiseText(takenOut)} taken away, but the system knew of only ₹${paiseText(beforeTaking > 0n ? beforeTaking : 0n)} in this drawer. Record where the extra cash came from first (a sale, Owner money in, or cash from another drawer), or record the deposit from where the money really came from.`);
  }
  // Counted before the cash was taken out: the count is exactly the expected cash plus what was taken away.
  if (takenOut > 0n && diff === takenOut) {
    go(accountId, date, "error", `It looks like the cash was counted before the ₹${paiseText(takenOut)} was taken out. "Counted" is what is left in the drawer after taking it out: ₹${paiseText(counted - takenOut)}.`);
  }
  if (diff !== 0n && note.length < 3) {
    go(accountId, date, "error", "The count does not match. Write a short reason, for example: gave change, will check tomorrow.");
  }
  // The note says cash went to the bank or the owner, but nothing was entered as taken away: the count then still
  // includes that cash and tomorrow starts with money that is not in the drawer.
  if (takenOut === 0n && diff > 0n && noteSaysTakenAway(note)) {
    go(accountId, date, "error", `Your note says cash was taken away, but "Cash taken away" is 0. Count only what is left in the drawer, put the amount taken (here maybe ₹${paiseText(diff)}) under "Cash taken away" and choose where it went.`);
  }

  if (needUndo) {
    // Reverse the old entry (it stays in the books as reversed, nothing is deleted); the closing then posts again
    // with the new figures.
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
      const undone = await autoReverseForEdit(conn, { businessId, userId: user.id, sourceType: "CASH_TAKEN", sourceId: Number(existing[0].id), reason: `Cash closing of ${date} changed` });
      if (!undone.ok) {
        await conn.rollback();
        go(accountId, date, "error", undone.reason === "period-closed" ? `The month of ${undone.journalNo ?? "that entry"} is closed, so it cannot be reversed. Ask the accountant.` : "The old entry could not be reversed. Nothing was changed.");
      }
      await conn.commit();
    } catch (e) {
      await conn.rollback().catch(() => {});
      throw e;
    } finally {
      conn.release();
    }
  }

  const values = [
    paiseText(opening), paiseText(cashIn), paiseText(cashOut), paiseText(takenOut),
    paiseText(expected), paiseText(counted), paiseText(diff), note || null, denomJson, takenTo, takenBankId,
  ];
  if (existing.length > 0) {
    await db.execute(
      `UPDATE acct_cash_closings
          SET opening_amount = ?, cash_in = ?, cash_out = ?, taken_out = ?, expected_amount = ?,
              counted_amount = ?, difference = ?, note = ?, denominations_json = ?, taken_to = ?, taken_bank_id = ?, redone_by = ?, redone_at = NOW()
        WHERE id = ? AND legal_business_id = ?`,
      [...values, user.id, existing[0].id, businessId]
    );
  } else {
    await db.execute(
      `INSERT INTO acct_cash_closings
         (legal_business_id, cash_account_id, closing_date, opening_amount, cash_in, cash_out, taken_out,
          expected_amount, counted_amount, difference, note, denominations_json, taken_to, taken_bank_id, closed_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [businessId, accountId, date, ...values, user.id]
    );
  }
  if (takenCashId !== null || takenOwnerId !== null || existing.length > 0) {
    try {
      await db.execute(
        `UPDATE acct_cash_closings SET taken_cash_id = ?, taken_owner_account_id = ?
          WHERE legal_business_id = ? AND cash_account_id = ? AND closing_date = ?`,
        [takenCashId, takenOwnerId, businessId, accountId, date]
      );
    } catch { /* before migration 076; only matters when one of them is set, which was refused above */ }
  }
  await db.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
     VALUES (?, ?, ?, 'CASH_CLOSING', ?, ?)`,
    [businessId, user.id, existing.length > 0 ? "CASH_CLOSING_REDONE" : "CASH_CLOSED", accountId,
     JSON.stringify({ date, expected: paiseText(expected), counted: paiseText(counted), difference: paiseText(diff), note, denominations: denomJson ? JSON.parse(denomJson) : null })]
  );
  // A changed day: later closings of this drawer open with the new count, so their expected and difference are
  // worked out again (their counts stay). Each change goes to the change history.
  let rechained = 0;
  if (existing.length > 0) {
    const [later] = await db.execute<RowDataPacket[]>(
      `SELECT id, DATE_FORMAT(closing_date, '%Y-%m-%d') AS d, ROUND(cash_in*100) AS i, ROUND(cash_out*100) AS o, ROUND(taken_out*100) AS t,
              ROUND(counted_amount*100) AS c, ROUND(opening_amount*100) AS op, ROUND(difference*100) AS df
         FROM acct_cash_closings WHERE legal_business_id = ? AND cash_account_id = ? AND closing_date > ? ORDER BY closing_date`,
      [businessId, accountId, date]
    );
    const fixed = rechainClosings(counted, later.map((l) => ({ id: Number(l.id), cashIn: BigInt(l.i), cashOut: BigInt(l.o), takenOut: BigInt(l.t), counted: BigInt(l.c) })));
    for (const f of fixed) {
      const old = later.find((l) => Number(l.id) === f.id)!;
      if (BigInt(old.op) === f.opening) continue;
      await db.execute(
        `UPDATE acct_cash_closings SET opening_amount = ?, expected_amount = ?, difference = ? WHERE id = ? AND legal_business_id = ?`,
        [paiseText(f.opening), paiseText(f.expected), paiseText(f.difference), f.id, businessId]
      );
      await db.execute(
        `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
         VALUES (?, ?, 'CASH_CLOSING_RECHAINED', 'CASH_CLOSING', ?, ?)`,
        [businessId, user.id, accountId, JSON.stringify({ date: old.d, because: date, before: { opening: paiseText(BigInt(old.op)), difference: paiseText(BigInt(old.df)) }, after: { opening: paiseText(f.opening), difference: paiseText(f.difference) } })]
      );
      rechained += 1;
    }
  }
  revalidatePath(PAGE);
  const tail = rechained ? ` ${rechained} later day(s) now start from this count.` : "";
  go(accountId, date, "saved",
    (diff === 0n ? "Day closed. The cash matches exactly." : `Day closed. Cash is ${diff < 0n ? "short" : "extra"} by ₹${paiseText(diff < 0n ? -diff : diff)}.`) + tail);
}
