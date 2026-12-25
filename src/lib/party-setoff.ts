/**
 * Author: Ravi Shanker Vidapalapati
 * Created (24 Dec 2026, owner's request: a person who is both customer and supplier; his choice "fully automatic"):
 * recording, automatically recording and cancelling a set-off, shared by the Both sides page, the 15-minute timed job,
 * saving an invoice or supplier bill, and cancelling an invoice.
 *
 * A set-off cancels what they owe us against what we owe them: one SET_OFF payment on each invoice and on each supplier
 * bill (oldest first), posted to the books once, as the set-off itself. Before: only by hand, never undone, and an
 * invoice with a set-off could not be cancelled. Now:
 * - recordSetoffInTx: the one way a set-off is written (by hand or automatic). It locks the company row and then the
 *   supplier row (the same order as posting and reversing), and counts the bills again under the lock, so two runs at
 *   once, or a run and a person, can never use the same bill twice.
 * - autoSettle: for one linked person, sets off the most that can be, every open bill, dated today; the checks
 *   (closed month, switch, payments waiting for their check, real balances) are in recordSetoffInTx (D36, 25 Dec). Off when the company switch "setoff_auto" is "0"; needs file 155.
 * - cancelSetoffInTx: the set-off's entry in the books is reversed (kept as reversed), its payments on both sides are
 *   voided, and the row keeps who, when and why. Refused when the month of its entry is closed.
 */
import "server-only";
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";

import { nextCode } from "@/lib/codes";
import { todayInIndia } from "@/lib/format";
import { autoReverseForEdit } from "@/lib/ledger/reverse-in-tx";
import { customerBalance, customerBalances } from "@/lib/customer-balance";
import { customerSide } from "@/lib/customer-balance-math";
import { loadCustomerBills, loadSupplierBills } from "@/lib/party-link";
import { loadSupplierBalances } from "@/lib/supplier-ledger";
import { maxSetoff, spreadOldestFirst, totalDue } from "@/lib/setoff-math";

type Row = RowDataPacket & Record<string, string | number | null>;

/** A reason the set-off cannot be made, in plain words for the screen. */
export class SetoffStop extends Error {}

const rupees = (p: bigint) => `${p / 100n}.${String(p % 100n).padStart(2, "0")}`;

async function audit(conn: PoolConnection, businessId: number, userId: number, action: string, subjectId: number, details: object) {
  await conn.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
     VALUES (?, ?, ?, 'PARTY_LINK', ?, ?)`,
    [businessId, userId, action, subjectId, JSON.stringify(details)]
  );
}

/** Does this database have file 155 (automatic set-offs and cancelling)? */
export async function hasSetoffLifecycle(conn: Pick<Pool | PoolConnection, "execute">): Promise<boolean> {
  const [r] = await conn.execute<Row[]>(
    `SELECT COUNT(*) AS n FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'acct_party_setoffs' AND COLUMN_NAME IN ('is_auto','cancelled_at')`);
  return Number(r[0]?.n) === 2;
}

export type SetoffInput = {
  businessId: number; userId: number; supplierId: number;
  /** The bills to use; null = every open bill on that side. */
  saleIds: Set<number> | null; purchaseIds: Set<number> | null;
  /** null = the most that can be set off. */
  amount: bigint | null;
  date: string; note: string; auto: boolean;
};

/** Writes one set-off inside the caller's transaction. Returns null when there is nothing to set off (automatic only). */
/**
 * Change (25 Dec 2026, review D36-01/02/03/05, Ravi Shanker Vidapalapati). Under the company lock, before anything is
 * written:
 * - D36-01: the month of the set-off date must be open (the same period check the books use, with the period row
 *   locked so a close cannot slip in between). Before: assumed open, so a closed month got payments the books could
 *   not post.
 * - D36-02: an automatic set-off reads the company switch again here. Before: read before the lock, so one could still
 *   be made just after the owner switched it off.
 * - D36-03: supplier payments waiting for their check are left alone by hand too. Before: only the automatic one did.
 * - D36-05: the most that can be set off is what the customer really owes after their unused credit and returns not
 *   yet given back (the Customers rule, customer-balance.ts), and what we really owe the supplier after payments,
 *   returns and refunds (the supplier statement rule); credit is not used up by a set-off, it stays for the counter.
 *   Before: gross unpaid invoices and bills, so a customer whose credit already covered the bill was still set off.
 */
export class SetoffClosed extends SetoffStop {}
/** Review D37 (D36-02 retest, 25 Dec 2026): the switch was turned off while this run waited; reported as "off". */
export class SetoffSwitchedOff extends SetoffStop {}

/** Is the month of `date` open in the books? Locks the period row (like posting and reversing do). */
export async function periodOpenFor(conn: PoolConnection, businessId: number, date: string): Promise<boolean> {
  const [periods] = await conn.execute<Row[]>(
    `SELECT p.status FROM acct_accounting_periods p
       JOIN acct_financial_years y ON y.legal_business_id = p.legal_business_id AND p.start_date >= y.starts_on AND p.end_date <= y.ends_on
      WHERE p.legal_business_id = ? AND p.start_date <= ? AND p.end_date >= ? FOR UPDATE`,
    [businessId, date, date]);
  return periods.length > 0 && String(periods[0].status) === "OPEN";
}

const pretty = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });

export async function recordSetoffInTx(conn: PoolConnection, o: SetoffInput): Promise<{ id: number; setoffNo: string; amount: bigint; customerId: number } | null> {
  await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [o.businessId]);
  if (o.auto && !(await autoSetoffOn(conn, o.businessId))) throw new SetoffSwitchedOff("Automatic set-off was switched off"); // D36-02
  if (!(await periodOpenFor(conn, o.businessId, o.date))) {
    throw new SetoffClosed(`${pretty(o.date)} is closed in the books, so no set-off can be dated in it`);
  }
  const [rows] = await conn.execute<Row[]>(
    `SELECT s.id, s.linked_customer_id, c.linked_supplier_id
       FROM acct_suppliers s LEFT JOIN acct_customers c ON c.legal_business_id = s.legal_business_id AND c.id = s.linked_customer_id
      WHERE s.legal_business_id = ? AND s.id = ? FOR UPDATE`,
    [o.businessId, o.supplierId]
  );
  const link = rows[0];
  if (!link || !link.linked_customer_id || Number(link.linked_supplier_id) !== o.supplierId) throw new SetoffStop("This supplier is not linked to a customer");
  const customerId = Number(link.linked_customer_id);
  // The customer's row too: their credit cannot change while this is worked out.
  await conn.execute(`SELECT id FROM acct_customers WHERE legal_business_id = ? AND id = ? FOR UPDATE`, [o.businessId, customerId]);

  // Counted again under the lock, so a bill already used by someone else a moment ago is seen as it is now.
  const sales = (await loadCustomerBills(conn, o.businessId, customerId, true)).filter((b) => !o.saleIds || o.saleIds.has(b.id));
  let purchases = (await loadSupplierBills(conn, o.businessId, o.supplierId, true)).filter((b) => !o.purchaseIds || o.purchaseIds.has(b.id));
  let reserved = 0n;
  if (purchases.length) {
    // D36-03: a payment waiting for the accountant's check is not yet counted as paid; a set-off (automatic or by
    // hand) leaves that part alone, so the bill is not paid twice once the payment is checked.
    const [pend] = await conn.execute<Row[]>(
      `SELECT purchase_id, SUM(ROUND(amount * 100)) AS p FROM acct_purchase_payments
        WHERE legal_business_id = ? AND status = 'DRAFT' AND purchase_id IN (${purchases.map(() => "?").join(",")})
        GROUP BY purchase_id FOR UPDATE`,
      [o.businessId, ...purchases.map((b) => b.id)]);
    const waiting = new Map(pend.map((r) => [Number(r.purchase_id), BigInt(String(r.p))]));
    reserved = [...waiting.values()].reduce((a, b) => a + b, 0n);
    purchases = purchases.map((b) => ({ ...b, due: b.due - (waiting.get(b.id) ?? 0n) })).filter((b) => b.due > 0n);
  }
  // D36-05: what each side really owes, by the same rules as the Customers screens and the supplier statement.
  const customerNet = customerSide(await customerBalance(conn, o.businessId, customerId, false));
  const supplierNet = (await loadSupplierBalances(conn, o.businessId)).get(o.supplierId)?.balance ?? 0n;
  const billsAllow = maxSetoff(totalDue(sales), totalDue(purchases));
  const most = [billsAllow, customerNet, supplierNet].reduce((m, v) => (v < m ? v : m));
  const amount = most <= 0n ? 0n : o.amount ?? most;
  if (amount <= 0n) {
    if (o.auto) return null;
    // D37 (D36-03 retest): say plainly when payments waiting for their check already take all of what we owe.
    if (reserved > 0n && purchases.length === 0) throw new SetoffStop(`All of what we owe on the ticked supplier bills (₹${rupees(reserved)}) is waiting for payments to be checked. Check or cancel those payments first.`);
    if (billsAllow > 0n && customerNet <= 0n) throw new SetoffStop("The customer's unused credit and returns already cover what they owe, so there is nothing to set off");
    if (billsAllow > 0n && supplierNet <= 0n) throw new SetoffStop("After payments and returns we owe this supplier nothing, so there is nothing to set off");
    throw new SetoffStop("There is nothing to set off on the ticked bills");
  }
  if (amount > most) {
    throw new SetoffStop(most === billsAllow
      ? `The ticked bills allow at most ₹${rupees(most)} to be set off`
      : `At most ₹${rupees(most > 0n ? most : 0n)} can be set off: the rest is covered by the customer's credit or returns, or by payments and returns with the supplier`);
  }
  const saleShares = spreadOldestFirst(sales, amount);
  const purchaseShares = spreadOldestFirst(purchases, amount);
  if (!saleShares || !purchaseShares) throw new SetoffStop("The ticked bills cannot take that amount");
  // Only the bills actually used set the earliest allowed date.
  const used = new Set([...saleShares.map((s) => `S${s.id}`), ...purchaseShares.map((s) => `P${s.id}`)]);
  const latest = [...sales.map((b) => ({ ...b, k: `S${b.id}` })), ...purchases.map((b) => ({ ...b, k: `P${b.id}` }))]
    .filter((b) => used.has(b.k)).reduce((m, b) => (b.date > m ? b.date : m), "0000-00-00");
  if (o.date < latest) throw new SetoffStop("The date cannot be before the latest ticked bill");

  const setoffNo = await nextCode(conn, { table: "acct_party_setoffs", column: "setoff_no", prefix: "SO-", width: 4, where: "legal_business_id = ?", params: [o.businessId] });
  const [ins] = o.auto
    ? await conn.execute<ResultSetHeader>(
        `INSERT INTO acct_party_setoffs (legal_business_id, setoff_no, supplier_id, customer_id, setoff_date, amount, note, is_auto, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
        [o.businessId, setoffNo, o.supplierId, customerId, o.date, rupees(amount), o.note || null, o.userId])
    : await conn.execute<ResultSetHeader>(
        `INSERT INTO acct_party_setoffs (legal_business_id, setoff_no, supplier_id, customer_id, setoff_date, amount, note, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [o.businessId, setoffNo, o.supplierId, customerId, o.date, rupees(amount), o.note || null, o.userId]);
  const setoffId = ins.insertId;

  for (const share of saleShares) {
    const bill = sales.find((b) => b.id === share.id)!;
    const [pay] = await conn.execute<ResultSetHeader>(
      `INSERT INTO acct_sales_payments (legal_business_id, division_id, sale_id, payment_date, payment_method, payment_account_type,
                                        bank_account_id, cash_account_id, payment_account, amount, remarks, status, created_by)
       VALUES (?, ?, ?, ?, 'SET_OFF', 'OTHERS', NULL, NULL, NULL, ?, ?, 'RECORDED', ?)`,
      [o.businessId, bill.divisionId, bill.id, o.date, rupees(share.amount), `Set off ${setoffNo} against what we owe them`, o.userId]
    );
    await conn.execute(`INSERT INTO acct_party_setoff_lines (setoff_id, side, doc_id, payment_id, amount) VALUES (?, 'SALE', ?, ?, ?)`, [setoffId, bill.id, pay.insertId, rupees(share.amount)]);
  }
  let n = 0;
  for (const share of purchaseShares) {
    const bill = purchases.find((b) => b.id === share.id)!;
    n += 1;
    const [pay] = await conn.execute<ResultSetHeader>(
      `INSERT INTO acct_purchase_payments (legal_business_id, division_id, purchase_id, payment_no, payment_date, amount, payment_method,
                                           payment_source, funding_treatment, remarks, cutover_treatment, status, created_by, verified_by, verified_at)
       VALUES (?, ?, ?, ?, ?, ?, 'SET_OFF', 'BUSINESS_BANK', 'NONE', ?, 'POST_CUTOVER', 'VERIFIED', ?, ?, NOW())`,
      [o.businessId, bill.divisionId, bill.id, `${setoffNo}-${n}`, o.date, rupees(share.amount), `Set off ${setoffNo} against what they owe us`, o.userId, o.userId]
    );
    await conn.execute(`INSERT INTO acct_party_setoff_lines (setoff_id, side, doc_id, payment_id, amount) VALUES (?, 'PURCHASE', ?, ?, ?)`, [setoffId, bill.id, pay.insertId, rupees(share.amount)]);
  }
  await audit(conn, o.businessId, o.userId, o.auto ? "PARTY_SETOFF_AUTO" : "PARTY_SETOFF_RECORDED", setoffId,
    { setoffNo, supplierId: o.supplierId, customerId, amount: rupees(amount), note: o.note, automatic: o.auto,
      invoices: saleShares.map((s) => ({ id: s.id, amount: rupees(s.amount) })), supplierBills: purchaseShares.map((s) => ({ id: s.id, amount: rupees(s.amount) })) });
  return { id: setoffId, setoffNo, amount, customerId };
}

/** The company switch: automatic set-off is on unless the owner turned it off. A failed read stops (never guesses). */
export async function autoSetoffOn(conn: Pick<Pool | PoolConnection, "execute">, businessId: number): Promise<boolean> {
  const [r] = await conn.execute<Row[]>(
    `SELECT setting_value FROM acct_business_settings WHERE legal_business_id = ? AND setting_key = 'setoff_auto'`, [businessId]);
  return String(r[0]?.setting_value ?? "1") !== "0";
}

/** The user recorded as having made an automatic set-off: the company's owner (as for automatic posting). */
async function ownerOf(pool: Pick<Pool, "execute">, businessId: number): Promise<number | null> {
  const [owners] = await pool.execute<Row[]>(
    `SELECT u.id FROM acct_app_users u JOIN acct_user_access a ON a.user_id = u.id
      WHERE a.legal_business_id = ? AND a.role = 'GROUP_OWNER' ORDER BY u.id LIMIT 1`, [businessId]);
  return owners.length ? Number(owners[0].id) : null;
}

export type AutoSettleResult =
  | { done: true; setoffNo: string; amount: bigint }
  | { done: false; why: "off" | "nothing" | "needs155" | "no-owner" | "not-linked" | "closed" };

/** Automatic set-off for one linked person, in its own transaction. */
export async function autoSettle(pool: Pool, businessId: number, supplierId: number, today = todayInIndia()): Promise<AutoSettleResult> {
  if (!(await autoSetoffOn(pool, businessId))) return { done: false, why: "off" };
  if (!(await hasSetoffLifecycle(pool))) return { done: false, why: "needs155" };
  const owner = await ownerOf(pool, businessId);
  if (!owner) return { done: false, why: "no-owner" };
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    let r;
    try {
      r = await recordSetoffInTx(conn, { businessId, userId: owner, supplierId, saleIds: null, purchaseIds: null, amount: null, date: today, note: "Automatic: they buy from us and sell to us", auto: true });
    } catch (e) {
      await conn.rollback();
      if (e instanceof SetoffClosed) return { done: false, why: "closed" };
      if (e instanceof SetoffSwitchedOff) return { done: false, why: "off" };
      if (e instanceof SetoffStop) return { done: false, why: "not-linked" };
      throw e;
    }
    if (!r) { await conn.rollback(); return { done: false, why: "nothing" }; }
    await conn.commit();
    return { done: true, setoffNo: r.setoffNo, amount: r.amount };
  } catch (e) {
    await conn.rollback().catch(() => undefined);
    throw e;
  } finally {
    conn.release();
  }
}

/** Every linked person of the company. Each in its own transaction; one that fails is reported, the rest go on. */
export async function autoSettleAll(pool: Pool, businessId: number, today = todayInIndia()) {
  const [links] = await pool.execute<Row[]>(
    `SELECT s.id FROM acct_suppliers s JOIN acct_customers c ON c.legal_business_id = s.legal_business_id AND c.id = s.linked_customer_id
      WHERE s.legal_business_id = ? AND c.linked_supplier_id = s.id ORDER BY s.id`, [businessId]);
  const made: string[] = [];
  const failed: number[] = [];
  for (const l of links) {
    try {
      const r = await autoSettle(pool, businessId, Number(l.id), today);
      if (r.done) made.push(r.setoffNo);
      else if (r.why === "off" || r.why === "needs155" || r.why === "no-owner" || r.why === "closed") break; // same for every person today
    } catch (e) {
      console.error(`Automatic set-off failed for supplier ${l.id}; tried again on the next run:`, e);
      failed.push(Number(l.id));
    }
  }
  return { made, failed };
}

/** After an invoice or supplier bill is saved: settle that person, if linked. Never stops the save it follows. */
export async function autoSettleAfterSave(pool: Pool, businessId: number, who: { customerId?: number | null; supplierId?: number | null }) {
  try {
    let supplierId = who.supplierId ?? null;
    if (!supplierId && who.customerId) {
      const [r] = await pool.execute<Row[]>(
        `SELECT s.id FROM acct_customers c JOIN acct_suppliers s ON s.legal_business_id = c.legal_business_id AND s.id = c.linked_supplier_id
          WHERE c.legal_business_id = ? AND c.id = ? AND s.linked_customer_id = c.id`, [businessId, who.customerId]);
      supplierId = r.length ? Number(r[0].id) : null;
    }
    if (supplierId) await autoSettle(pool, businessId, supplierId);
  } catch (e) {
    // The save itself is done; the 15-minute run tries the set-off again.
    console.error("Automatic set-off after a save failed; the timed run will try again:", e);
  }
}

/** Cancels one set-off inside the caller's transaction (see the header). */
export async function cancelSetoffInTx(conn: PoolConnection, o: { businessId: number; userId: number; setoffId: number; reason: string }): Promise<{ setoffNo: string }> {
  await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [o.businessId]);
  const [rows] = await conn.execute<Row[]>(
    `SELECT id, setoff_no, status, supplier_id, customer_id, amount, is_auto, DATE_FORMAT(setoff_date, '%Y-%m-%d') AS d
       FROM acct_party_setoffs WHERE legal_business_id = ? AND id = ? FOR UPDATE`,
    [o.businessId, o.setoffId]);
  const so = rows[0];
  if (!so) throw new SetoffStop("That set-off was not found");
  if (so.status !== "RECORDED") throw new SetoffStop(`Set-off ${so.setoff_no} is already cancelled`);
  const setoffNo = String(so.setoff_no);
  // D36-01 (25 Dec 2026): its payments are dated in its month, posted to the books or not; a closed month is not
  // changed. Before: only a set-off already in the books was checked (by the reversal).
  if (!(await periodOpenFor(conn, o.businessId, String(so.d)))) {
    throw new SetoffClosed(`Set-off ${setoffNo} is in ${pretty(String(so.d))}, which is closed in the books. Reopen that month first.`);
  }
  const undone = await autoReverseForEdit(conn, { businessId: o.businessId, userId: o.userId, sourceType: "PARTY_SETOFF", sourceId: o.setoffId, reason: `Set-off ${setoffNo} cancelled: ${o.reason}` });
  if (!undone.ok) throw new SetoffStop(undone.reason === "period-closed"
    ? `Set-off ${setoffNo} is in a closed month, so it cannot be undone. Reopen that month first.`
    : `Set-off ${setoffNo} could not be undone in the books. Nothing was changed.`);
  const [lines] = await conn.execute<Row[]>(`SELECT side, payment_id FROM acct_party_setoff_lines WHERE setoff_id = ? FOR UPDATE`, [o.setoffId]);
  const saleP = lines.filter((l) => l.side === "SALE").map((l) => Number(l.payment_id));
  const purP = lines.filter((l) => l.side === "PURCHASE").map((l) => Number(l.payment_id));
  const note = `Set-off ${setoffNo} cancelled`;
  if (saleP.length) {
    const [u] = await conn.execute<ResultSetHeader>(
      `UPDATE acct_sales_payments SET status = 'VOID', remarks = ? WHERE legal_business_id = ? AND payment_method = 'SET_OFF' AND status = 'RECORDED' AND id IN (${saleP.map(() => "?").join(",")})`,
      [note, o.businessId, ...saleP]);
    if (u.affectedRows !== saleP.length) throw new Error(`Set-off ${setoffNo}: ${u.affectedRows} of ${saleP.length} invoice payments could be voided`);
  }
  if (purP.length) {
    const [u] = await conn.execute<ResultSetHeader>(
      `UPDATE acct_purchase_payments SET status = 'VOID', remarks = ? WHERE legal_business_id = ? AND payment_method = 'SET_OFF' AND status = 'VERIFIED' AND id IN (${purP.map(() => "?").join(",")})`,
      [note, o.businessId, ...purP]);
    if (u.affectedRows !== purP.length) throw new Error(`Set-off ${setoffNo}: ${u.affectedRows} of ${purP.length} supplier bill payments could be voided`);
  }
  await conn.execute(
    `UPDATE acct_party_setoffs SET status = 'CANCELLED', cancelled_by = ?, cancelled_at = NOW(), cancel_reason = ? WHERE id = ? AND status = 'RECORDED'`,
    [o.userId, o.reason.slice(0, 250), o.setoffId]);
  await audit(conn, o.businessId, o.userId, "PARTY_SETOFF_CANCELLED", o.setoffId,
    { setoffNo, amount: String(so.amount), automatic: Number(so.is_auto) === 1, reason: o.reason, reversedEntries: undone.reversed });
  return { setoffNo };
}

/** The set-offs (still recorded) that touch one invoice or one supplier bill. */
export async function setoffsOf(conn: Pick<Pool | PoolConnection, "execute">, businessId: number, side: "SALE" | "PURCHASE", docId: number): Promise<number[]> {
  const [r] = await conn.execute<Row[]>(
    `SELECT DISTINCT o.id FROM acct_party_setoff_lines l JOIN acct_party_setoffs o ON o.id = l.setoff_id
      WHERE o.legal_business_id = ? AND o.status = 'RECORDED' AND l.side = ? AND l.doc_id = ? ORDER BY o.id`,
    [businessId, side, docId]);
  return r.map((x) => Number(x.id));
}

/** After an invoice (SALE) or supplier bill (PURCHASE) is saved as posted: settle its person if linked. */
export async function autoSettleForDoc(pool: Pool, businessId: number, side: "SALE" | "PURCHASE", docId: number) {
  try {
    const [r] = await pool.execute<Row[]>(
      side === "SALE"
        ? `SELECT customer_id AS who FROM acct_sales_headers WHERE legal_business_id = ? AND id = ? AND status = 'POSTED'`
        : `SELECT supplier_id AS who FROM acct_purchase_headers WHERE legal_business_id = ? AND id = ? AND status = 'POSTED'`,
      [businessId, docId]);
    const who = Number(r[0]?.who ?? 0);
    if (who > 0) await autoSettleAfterSave(pool, businessId, side === "SALE" ? { customerId: who } : { supplierId: who });
  } catch (e) {
    console.error("Automatic set-off after a save failed; the timed run will try again:", e);
  }
}

/**
 * For the Both sides page (25 Dec 2026, review D36-05): the most a set-off can be right now, by the same rule as
 * recordSetoffInTx (read without locks, for showing only; the save checks again under the lock).
 */
export async function setoffLimit(db: Pool, businessId: number, customerId: number, supplierId: number) {
  const sales = await loadCustomerBills(db, businessId, customerId);
  let purchases = await loadSupplierBills(db, businessId, supplierId);
  let waiting = 0n;
  if (purchases.length) {
    const [pend] = await db.execute<Row[]>(
      `SELECT purchase_id, SUM(ROUND(amount * 100)) AS p FROM acct_purchase_payments
        WHERE legal_business_id = ? AND status = 'DRAFT' AND purchase_id IN (${purchases.map(() => "?").join(",")}) GROUP BY purchase_id`,
      [businessId, ...purchases.map((b) => b.id)]);
    const w = new Map(pend.map((r) => [Number(r.purchase_id), BigInt(String(r.p))]));
    waiting = [...w.values()].reduce((a, b) => a + b, 0n);
    purchases = purchases.map((b) => ({ ...b, due: b.due - (w.get(b.id) ?? 0n) })).filter((b) => b.due > 0n);
  }
  const customerNet = customerSide(await customerBalance(db, businessId, customerId, false));
  const supplierNet = (await loadSupplierBalances(db, businessId)).get(supplierId)?.balance ?? 0n;
  const billsAllow = maxSetoff(totalDue(sales), totalDue(purchases));
  const least = [billsAllow, customerNet, supplierNet].reduce((m, v) => (v < m ? v : m));
  return { most: least > 0n ? least : 0n, billsAllow, customerNet, supplierNet, waiting };
}

/**
 * Review D37 (D36-05 retest, 25 Dec 2026): what each linked person really owes us and we really owe them, for the
 * Both sides screens: the customer side after unused credit and returns not yet given back (customer-balance.ts), the
 * supplier side after payments, returns and refunds (supplier-ledger.ts). Before: the screens showed gross unpaid
 * bills, so a ₹1,000 / ₹1,000 pair with ₹400 of customer credit showed "Even" instead of "we owe them ₹400".
 */
export async function realBalances(db: Pool, businessId: number, people: { customerId: number; supplierId: number }[]) {
  const out = new Map<number, { theyOwe: bigint; weOwe: bigint }>();
  if (!people.length) return out;
  const cust = await customerBalances(db, businessId, { customerIds: people.map((p) => p.customerId), includeSupplier: false });
  const sup = await loadSupplierBalances(db, businessId);
  for (const p of people) {
    const c = cust.get(p.customerId);
    out.set(p.supplierId, { theyOwe: c ? customerSide(c) : 0n, weOwe: sup.get(p.supplierId)?.balance ?? 0n });
  }
  return out;
}
