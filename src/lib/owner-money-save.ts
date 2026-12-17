/**
 * Author: Ravi Shanker Vidapalapati
 * Created (16 Dec 2026, tracker 1.70 "one-time reference on every money form"): saving one Owner money entry, moved
 * here from owner-money-actions.ts so the database tests run the real routine. Same checks as before (account, place,
 * the income tax double-booking check under the company lock), plus the form's one-time reference claimed with the
 * entry and, on a repeat, the saved entry read back and compared before anything is said.
 */
import { paidDateProblem } from "@/lib/money-date";
import "server-only";
import type { Pool, PoolConnection } from "mysql2/promise";
import type { ResultSetHeader, RowDataPacket } from "mysql2";

import { businessTaxOnSameDay } from "@/lib/tax/challan-save";
import { nextCode } from "@/lib/codes";
import { drawerCashCheck, drawerCashRefusal } from "@/lib/cash-deposit";
import { todayInIndia } from "@/lib/format";
import { claimRequiredOperation, recordOperation, ReferenceRequired, REOPEN_FORM, type UsedOperation } from "@/lib/operation-keys";
import { checkSavedRecord, field } from "@/lib/saved-record-check";
import { findAfterError, NOT_SAVED_AFTER_ERROR, WAITING_TO_CONFIRM } from "@/lib/commit-recovery";

type Row = RowDataPacket & Record<string, string | number | null>;
class Stop extends Error {}
const rupees = (p: bigint) => `${p / 100n}.${String(p % 100n).padStart(2, "0")}`;

export type OwnerMoneyInput = {
  direction: "IN" | "OUT"; amount: bigint; date: string; note: string; reference: string;
  kind: "CASH" | "BANK"; accountId: number; how: string; place: { divisionId: number | null; branchId: number | null };
  separate: boolean; ownerAccountId: number | null; opKey: string | null;
};
export type OwnerMoneyResult =
  | { outcome: "saved"; no: string; id: number } | { outcome: "already"; no: string }
  | { outcome: "needs-check"; no: string; reason: string } | { outcome: "refused"; message: string }
  | { outcome: "unknown"; message: string };

export async function saveOwnerMoneyCore(pool: Pool, user: { id: number; legal_business_id: number }, i: OwnerMoneyInput): Promise<OwnerMoneyResult> {
  const businessId = user.legal_business_id;
  /*
   * Change (16 Dec 2026, review D16e "missing direction"), Ravi Shanker Vidapalapati: the direction, account type
   * and method must be given exactly; nothing defaults. Before: the screen turned anything but "OUT" into "IN".
   */
  if (i.direction !== "IN" && i.direction !== "OUT") return { outcome: "refused", message: "Choose whether the money was put in or taken out." };
  if (i.kind !== "CASH" && i.kind !== "BANK") return { outcome: "refused", message: "Choose the bank or cash account" };
  if (!(i.kind === "CASH" ? ["CASH"] : ["UPI", "BANK_TRANSFER", "CHEQUE"]).includes(i.how)) return { outcome: "refused", message: i.kind === "CASH" ? "A cash drawer is used with cash" : "A bank is used with UPI, bank transfer or cheque" };
  if (i.amount <= 0n) return { outcome: "refused", message: "Type the amount in rupees" };
  // Review D17 (17 Dec 2026): the same date rule as every money screen, also in the routine itself (money-date.ts).
  { const dp = paidDateProblem(i.date, todayInIndia(), "Owner money"); if (dp) return { outcome: "refused", message: dp }; }
  const { direction, amount, date, kind, how, place } = i;
  const place0 = place;
  const note = i.note.slice(0, 300), reference = i.reference.slice(0, 80);
  const accountId = String(i.accountId);
  /*
   * Change (16 Dec 2026, review D16e "changed payment details"), Ravi Shanker Vidapalapati: a repeat compares every
   * field that decides the money: direction, date, amount, account type, bank, drawer, method, reference, owner
   * account, division and branch (the place the save would give: a shop's drawer decides it), and the record type.
   * Before: direction, date, amount, account and method only.
   */
  const compareSaved = async (q: PoolConnection, used: UsedOperation) => {
    const place = await expectedPlace(q, businessId, kind === "CASH" ? Number(accountId) : null, place0);
    return checkSavedRecord(q, "acct_owner_money", businessId, used.recordId, {
      direction: field.text(direction), entry_date: field.date(date), amount: field.money(amount), account_kind: field.text(kind),
      bank_account_id: field.id(kind === "BANK" ? Number(accountId) : null, kind === "BANK"), cash_account_id: field.id(kind === "CASH" ? Number(accountId) : null, kind === "CASH"),
      payment_method: field.text(how), reference: field.ref(reference || null), owner_account_id: field.id(i.ownerAccountId, false),
      division_id: field.id(place.divisionId, false), branch_id: field.id(place.branchId, false),
    }, { label: `Owner money ${used.recordNo ?? ""}`.trim(), type: "OWNER_MONEY", usedType: used.recordType,
      words: { entry_date: "date", account_kind: "account type", bank_account_id: "bank", cash_account_id: "cash drawer", payment_method: "how", owner_account_id: "owner account", division_id: "division", branch_id: "branch" } });
  };
  const afterError = async (): Promise<OwnerMoneyResult> => {
    const f = await findAfterError(pool, businessId, i.opKey);
    if (f.state === "not-saved") return { outcome: "refused", message: NOT_SAVED_AFTER_ERROR };
    if (f.state === "unknown") return { outcome: "unknown", message: WAITING_TO_CONFIRM };
    let c: PoolConnection | null = null;
    try {
      c = await pool.getConnection();
      const v = await compareSaved(c, f.used);
      return v.ok ? { outcome: "saved", no: f.used.recordNo ?? "", id: Number(f.used.recordId) } : { outcome: "needs-check", no: f.used.recordNo ?? "", reason: v.reason };
    } catch {
      return { outcome: "unknown", message: WAITING_TO_CONFIRM };
    } finally {
      c?.release();
    }
  };
  const conn: PoolConnection = await pool.getConnection();
  try {
    await conn.beginTransaction();
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (16 Dec 2026, tracker 1.61 review D16b): the company lock is the FIRST statement of the save. Before: the
     * account was read first and the lock taken later, so the database's view of the data was fixed before the lock
     * and the tax check below could miss a tax payment saved meanwhile. Now: lock first; the check also reads the
     * newest saved data (a locking read in businessTaxOnSameDay).
     */
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    /*
     * Change (16 Dec 2026, tracker 1.70), Ravi Shanker Vidapalapati: the form's one-time reference is claimed here,
     * in the same transaction as the entry. Before: none, so a double click or a resent form put the same money in
     * twice. Now: missing or broken reference -> nothing saved ("reopen the form"); the same form again -> the saved
     * entry is read back and compared (checkSavedRecord): the same -> "already saved"; different -> "needs checking",
     * never saved again. Two real entries on two opened forms both save.
     */
    const used = await claimRequiredOperation(conn, businessId, i.opKey, user.id);
    if (used) {
      const v = await compareSaved(conn, used);
      await conn.rollback();
      return v.ok ? { outcome: "already", no: used.recordNo ?? "" } : { outcome: "needs-check", no: used.recordNo ?? "", reason: v.reason };
    }
    let bankId: number | null = null;
    let cashId: number | null = null;
    if (kind === "CASH") {
      const [r] = await conn.execute<Row[]>(`SELECT id FROM acct_cash_accounts WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE'`, [businessId, Number(accountId)]);
      if (r.length !== 1) throw new Stop("That cash drawer cannot be used");
      cashId = Number(accountId);
    } else {
      const [r] = await conn.execute<Row[]>(
        `SELECT id FROM acct_bank_accounts WHERE legal_business_id = ? AND id = ? AND ownership_type = 'BUSINESS' AND status = 'ACTIVE'`,
        [businessId, Number(accountId)]
      );
      if (r.length !== 1) throw new Stop("That bank account cannot be used");
      bankId = Number(accountId);
    }
    // Which place the money is for (migration 129). A shop's cash drawer decides it by itself.
    let divisionId = place.divisionId;
    let branchId = place.branchId;
    if (cashId !== null) {
      const [d] = await conn.execute<Row[]>(`SELECT division_id, branch_id FROM acct_cash_accounts WHERE id = ?`, [cashId]);
      const drawer = { d: d[0]?.division_id === null ? null : Number(d[0]?.division_id), b: d[0]?.branch_id === null ? null : Number(d[0]?.branch_id) };
      if (drawer.b !== null || drawer.d !== null) {
        if (branchId !== null && branchId !== drawer.b) throw new Stop("That cash drawer belongs to another branch. Choose that branch, or leave the place as Group.");
        if (branchId === null && divisionId !== null && drawer.d !== null && divisionId !== drawer.d) throw new Stop("That cash drawer belongs to another division.");
        divisionId = drawer.d;
        branchId = drawer.b;
      }
    }
    const placeOk = await checkPlace(conn, businessId, divisionId, branchId);
    if (!placeOk.ok) throw new Stop(placeOk.message);
    divisionId = placeOk.divisionId;
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (16 Dec 2026, tracker 1.61 review D16-01): the other order of the tax double-booking check. Before: money
     * taken out was saved even when an income tax payment of the same date and amount had already been booked from the
     * business (as drawings), so the same withdrawal could be in the books twice. Now: it is refused unless the person
     * ticks that it is a separate withdrawal. Read under the company lock, so it cannot cross a tax save.
     */
    if (direction === "OUT" && !i.separate) {
      const clash = await businessTaxOnSameDay(conn, businessId, date, amount);
      if (clash) throw new Stop(`An ${clash} of the same amount on the same day is already in the books from the business (Tax > Tax paid). Do not enter it again here. If this is a different withdrawal, tick "Not the income tax" and save again.`);
    }
    /*
     * Change (16 Dec 2026, review D16e "cash availability"), Ravi Shanker Vidapalapati: cash taken out of a drawer is
     * checked against the drawer's cash on every day from its date to today (drawerCashCheck), under the company lock.
     * Before: not checked, so a withdrawal could leave the drawer below zero, and a deposit made at the same time
     * did not see it.
     */
    if (direction === "OUT" && cashId !== null) {
      const [dn] = await conn.execute<Row[]>(`SELECT cash_name FROM acct_cash_accounts WHERE id = ?`, [cashId]);
      const refusal = drawerCashRefusal(await drawerCashCheck(conn, businessId, cashId, date, todayInIndia()), amount, String(dn[0]?.cash_name ?? "The drawer"), rupees);
      if (refusal) throw new Stop(refusal);
    }
    const no = await nextCode(conn, { table: "acct_owner_money", column: "entry_no", prefix: "OWN-", width: 4, where: "legal_business_id = ?", params: [businessId] });
    const [ins] = await conn.execute<ResultSetHeader>(
      `INSERT INTO acct_owner_money (legal_business_id, entry_no, direction, entry_date, amount, account_kind, bank_account_id, cash_account_id, payment_method, reference, note, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [businessId, no, direction, date, rupees(amount), kind, bankId, cashId, how, reference || null, note || null, user.id]
    );
    // Optional: the owner account this money came from or went to (needs migration 076).
    const ownerAcc = i.ownerAccountId;
    if (ownerAcc !== null) {
      const [oa] = await conn.execute<Row[]>(`SELECT id FROM acct_owner_accounts WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE'`, [businessId, ownerAcc]);
      if (oa.length !== 1) throw new Stop("That owner account cannot be used");
      await conn.execute(`UPDATE acct_owner_money SET owner_account_id = ? WHERE id = ?`, [ownerAcc, ins.insertId]);
    }
    if (divisionId !== null || branchId !== null) {
      await conn.execute(`UPDATE acct_owner_money SET division_id = ?, branch_id = ? WHERE id = ?`, [divisionId, branchId, ins.insertId]).catch((e) => {
        if ((e as { code?: string }).code !== "ER_BAD_FIELD_ERROR") throw e; // before migration 129: saved as Group
      });
    }
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'OWNER_MONEY_RECORDED', 'OWNER_MONEY', ?, ?)`,
      [businessId, user.id, ins.insertId, JSON.stringify({ entryNo: no, direction, amount: rupees(amount) })]
    );
    await recordOperation(conn, businessId, i.opKey, { type: "OWNER_MONEY", id: ins.insertId, no, link: "/accounting/owner-money" });
    await conn.commit();
    return { outcome: "saved", no, id: ins.insertId };
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error instanceof Stop) return { outcome: "refused", message: error.message };
    if (error instanceof ReferenceRequired) return { outcome: "refused", message: error.why === "missing" ? REOPEN_FORM : "Duplicate protection is not set up (database file 135). Nothing was saved." };
    /*
     * Change (16 Dec 2026, review D16e "lost save confirmation"), Ravi Shanker Vidapalapati: any other error (the
     * commit's reply lost, the connection dropped, the commit failed) is checked on a fresh connection by the form's
     * reference (findAfterError) before anything is said. Before: "It could not be saved. Nothing was changed." even
     * when it had been saved.
     */
    console.error("Owner money save stopped:", error);
    return afterError();
  } finally {
    conn.release();
  }
}

/** The place must be this company's; a branch brings its division. */
async function checkPlace(conn: PoolConnection, businessId: number, divisionId: number | null, branchId: number | null):
  Promise<{ ok: true; divisionId: number | null } | { ok: false; message: string }> {
  if (branchId !== null) {
    const [b] = await conn.execute<Row[]>(`SELECT division_id FROM acct_branches WHERE legal_business_id = ? AND id = ?`, [businessId, branchId]);
    if (b.length !== 1) return { ok: false, message: "That branch cannot be used" };
    return { ok: true, divisionId: b[0].division_id === null ? null : Number(b[0].division_id) };
  }
  if (divisionId !== null) {
    const [d] = await conn.execute<Row[]>(`SELECT id FROM acct_divisions WHERE legal_business_id = ? AND id = ?`, [businessId, divisionId]);
    if (d.length !== 1) return { ok: false, message: "That division cannot be used" };
  }
  return { ok: true, divisionId };
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (16 Dec 2026, review D16e): the place a save gives an entry, read without refusing anything (for comparing
 * a repeat): a shop's cash drawer decides it; otherwise the branch chosen (with its division) or the division chosen.
 */
async function expectedPlace(q: PoolConnection, businessId: number, cashId: number | null, place: { divisionId: number | null; branchId: number | null }) {
  if (cashId !== null) {
    const [d] = await q.execute<Row[]>(`SELECT division_id, branch_id FROM acct_cash_accounts WHERE legal_business_id = ? AND id = ?`, [businessId, cashId]);
    if (d[0] && (d[0].division_id !== null || d[0].branch_id !== null)) {
      return { divisionId: d[0].division_id === null ? null : Number(d[0].division_id), branchId: d[0].branch_id === null ? null : Number(d[0].branch_id) };
    }
  }
  if (place.branchId !== null) {
    const [b] = await q.execute<Row[]>(`SELECT division_id FROM acct_branches WHERE legal_business_id = ? AND id = ?`, [businessId, place.branchId]);
    return { divisionId: b[0]?.division_id == null ? null : Number(b[0].division_id), branchId: place.branchId };
  }
  return place;
}
