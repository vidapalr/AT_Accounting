/**
 * Author: Ravi Shanker Vidapalapati
 * Created (22 Dec 2026, tracker 1.71, owner 22 Dec 19:44 "Yes, build it"): scheduled payments (Accounting > Due to
 * pay). A plan to pay a confirmed expense or a supplier's bills on a later day. Saving, changing or cancelling a plan
 * moves no money and changes no dues or books. It is paid on the day through the normal payment screen: that
 * routine locks the plan with the payment (settleSchedule), checks it is still SCHEDULED, for the same expense or
 * supplier and the same amount, and marks it PAID with the payment in the same transaction (markSchedulePaid), so a
 * plan can never be paid twice, nor after it was cancelled, even when two people press at once.
 * Lock order everywhere: the company row, then the expense (payments), then the plan, so these never wait on each
 * other in a circle.
 */
import "server-only";
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";

import { isMissingTable } from "@/lib/db-errors";
import { claimRequiredOperation, recordOperation } from "@/lib/operation-keys";
import { canUseBranch, scopeSql, type ScopedUser } from "@/lib/scope";
import { supplierOpenBills } from "@/lib/supplier-pay-create";
import { toPaise } from "@/lib/reports/money";
import { payProblem, scheduleProblems, type ScheduleInput, type ScheduleKind } from "@/lib/scheduled-payment-rules";

type Row = RowDataPacket & Record<string, unknown>;
export type ScheduleUser = ScopedUser & { id: number; legal_business_id: number };
const money = (p: bigint) => `${p / 100n}.${String(p % 100n).padStart(2, "0")}`;
const p = (v: unknown) => toPaise(v == null ? "0" : String(v));

/** Thrown to stop a save with a reason for the screen (the transaction is rolled back). */
export class ScheduleRefused extends Error {}

/**
 * What is still owed on the expense or supplier (in the division), less what other plans already cover. Inside the
 * caller's transaction; the expense row is locked so a payment being saved at the same moment waits.
 */
async function openFor(conn: PoolConnection, user: ScheduleUser, kind: ScheduleKind, targetId: number, divisionId: number | null, exceptId: number | null)
  : Promise<{ open: bigint; divisionId: number | null; branchId: number | null }> {
  const b = user.legal_business_id;
  let owed: bigint, division: number | null, branch: number | null = null;
  if (kind === "EXPENSE") {
    const [e] = await conn.execute<Row[]>(`SELECT division_id, branch_id, amount, status FROM acct_expenses WHERE legal_business_id = ? AND id = ? FOR UPDATE`, [b, targetId]);
    if (!e[0]) throw new ScheduleRefused("That expense was not found.");
    if (e[0].status !== "CONFIRMED") throw new ScheduleRefused("Only a confirmed expense can be planned for payment.");
    division = e[0].division_id == null ? null : Number(e[0].division_id);
    branch = e[0].branch_id == null ? null : Number(e[0].branch_id);
    if (!canUseBranch(user, division, branch)) throw new ScheduleRefused("That expense is outside your division or branch.");
    const [paid] = await conn.execute<Row[]>(`SELECT CAST(COALESCE(SUM(amount), 0) AS CHAR) AS paid FROM acct_expense_payments WHERE legal_business_id = ? AND expense_id = ? AND status = 'RECORDED'`, [b, targetId]);
    owed = p(e[0].amount) - p(paid[0].paid);
  } else {
    if (divisionId === null) throw new ScheduleRefused("Choose the division first.");
    const [s] = await conn.execute<Row[]>(`SELECT id FROM acct_suppliers WHERE legal_business_id = ? AND id = ?`, [b, targetId]);
    if (!s[0]) throw new ScheduleRefused("That supplier was not found.");
    if (!canUseBranch(user, divisionId, null)) throw new ScheduleRefused("That division is outside your work.");
    division = divisionId;
    owed = (await supplierOpenBills(conn, b, divisionId, targetId, false)).reduce((t, x) => t + x.due, 0n);
  }
  const col = kind === "EXPENSE" ? "expense_id" : "supplier_id";
  const [planned] = await conn.execute<Row[]>(
    `SELECT CAST(COALESCE(SUM(amount), 0) AS CHAR) AS amt FROM acct_scheduled_payments
      WHERE legal_business_id = ? AND ${col} = ? AND status = 'SCHEDULED' AND (? IS NULL OR division_id <=> ?) AND (? IS NULL OR id <> ?)`,
    [b, targetId, kind === "SUPPLIER" ? division : null, division, exceptId, exceptId]);
  return { open: owed - p(planned[0].amt), divisionId: division, branchId: branch };
}

/** The planned bank or drawer must be this company's, active, and (a drawer) in the login's work. */
async function checkAccounts(conn: PoolConnection, user: ScheduleUser, i: ScheduleInput): Promise<void> {
  if (i.bankAccountId !== null) {
    const [r] = await conn.execute<Row[]>(`SELECT id FROM acct_bank_accounts WHERE legal_business_id = ? AND id = ? AND ownership_type = 'BUSINESS' AND status = 'ACTIVE'`, [user.legal_business_id, i.bankAccountId]);
    if (!r[0]) throw new ScheduleRefused("Choose one of the business's active banks.");
  }
  if (i.cashAccountId !== null) {
    const [r] = await conn.execute<Row[]>(`SELECT division_id, branch_id FROM acct_cash_accounts WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE'`, [user.legal_business_id, i.cashAccountId]);
    if (!r[0] || !canUseBranch(user, r[0].division_id as number, r[0].branch_id as number | null)) throw new ScheduleRefused("Choose one of your active cash drawers.");
  }
}

async function history(conn: PoolConnection, user: ScheduleUser, action: string, id: number, details: Record<string, unknown>) {
  await conn.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, ?, 'SCHEDULED_PAYMENT', ?, ?)`,
    [user.legal_business_id, user.id, action, id, JSON.stringify(details)]);
}

async function inTransaction<T>(db: Pool, work: (conn: PoolConnection) => Promise<T>): Promise<T> {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const out = await work(conn);
    await conn.commit();
    return out;
  } catch (error) {
    await conn.rollback().catch(() => undefined);
    throw error;
  } finally {
    conn.release();
  }
}

export type CreateResult = { ok: true; id: number; already: boolean } | { ok: false; problem: string };

/** Saves a new plan. The form's one-time reference makes a second press return the first plan, not a new one. */
export async function createSchedule(db: Pool, user: ScheduleUser, o: { kind: ScheduleKind; targetId: number; divisionId: number | null; input: ScheduleInput; opKey: string | null; today: string }): Promise<CreateResult> {
  try {
    return await inTransaction(db, async (conn) => {
      await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [user.legal_business_id]);
      const used = await claimRequiredOperation(conn, user.legal_business_id, o.opKey, user.id);
      if (used) {
        if (used.recordType === "SCHEDULED_PAYMENT" && used.recordId) return { ok: true as const, id: used.recordId, already: true };
        throw new ScheduleRefused("This form was already used. Open the page again.");
      }
      const t = await openFor(conn, user, o.kind, o.targetId, o.divisionId, null);
      const problems = scheduleProblems(o.input, o.today, t.open);
      if (problems.length) throw new ScheduleRefused(problems.join(" "));
      await checkAccounts(conn, user, o.input);
      const [ins] = await conn.execute<ResultSetHeader>(
        `INSERT INTO acct_scheduled_payments (legal_business_id, division_id, branch_id, kind, expense_id, supplier_id, amount, due_date,
                payment_source, payment_method, bank_account_id, cash_account_id, note, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [user.legal_business_id, t.divisionId, t.branchId, o.kind, o.kind === "EXPENSE" ? o.targetId : null, o.kind === "SUPPLIER" ? o.targetId : null,
          money(o.input.amount as bigint), o.input.dueDate, o.input.source, o.input.method, o.input.bankAccountId, o.input.cashAccountId, o.input.note || null, user.id]);
      await history(conn, user, "SCHEDULED_PAYMENT_CREATED", ins.insertId, { kind: o.kind, targetId: o.targetId, amount: money(o.input.amount as bigint), dueDate: o.input.dueDate, source: o.input.source });
      await recordOperation(conn, user.legal_business_id, o.opKey, { type: "SCHEDULED_PAYMENT", id: ins.insertId, link: `/accounting/due-to-pay` });
      return { ok: true as const, id: ins.insertId, already: false };
    });
  } catch (e) {
    if (e instanceof ScheduleRefused) return { ok: false, problem: e.message };
    throw e;
  }
}

/** Locks one plan of this company; refuses if another screen changed it since `version` was shown. */
async function lockPlan(conn: PoolConnection, user: ScheduleUser, id: number, version: number): Promise<Row> {
  await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [user.legal_business_id]);
  const [r] = await conn.execute<Row[]>(`SELECT *, DATE_FORMAT(paid_on, '%Y-%m-%d') AS paid_on_text FROM acct_scheduled_payments WHERE legal_business_id = ? AND id = ? FOR UPDATE`, [user.legal_business_id, id]);
  const row = r[0];
  if (!row || !canUseBranch(user, row.division_id as number | null, row.branch_id as number | null)) throw new ScheduleRefused("That scheduled payment was not found.");
  if (row.status === "PAID") throw new ScheduleRefused(`It was already paid on ${row.paid_on_text}. Nothing was changed.`);
  if (row.status === "CANCELLED") throw new ScheduleRefused("It was already cancelled. Nothing was changed.");
  if (Number(row.version) !== version) throw new ScheduleRefused("Someone changed it after you opened the page. Nothing was changed; look at it again.");
  return row;
}

export async function changeSchedule(db: Pool, user: ScheduleUser, o: { id: number; version: number; input: ScheduleInput; today: string }): Promise<{ ok: true } | { ok: false; problem: string }> {
  try {
    return await inTransaction(db, async (conn) => {
      const row = await lockPlan(conn, user, o.id, o.version);
      const kind = row.kind as ScheduleKind;
      const t = await openFor(conn, user, kind, Number(kind === "EXPENSE" ? row.expense_id : row.supplier_id), row.division_id == null ? null : Number(row.division_id), o.id);
      const problems = scheduleProblems(o.input, o.today, t.open);
      if (problems.length) throw new ScheduleRefused(problems.join(" "));
      await checkAccounts(conn, user, o.input);
      await conn.execute(
        `UPDATE acct_scheduled_payments SET amount = ?, due_date = ?, payment_source = ?, payment_method = ?, bank_account_id = ?, cash_account_id = ?, note = ?, version = version + 1
          WHERE id = ? AND status = 'SCHEDULED' AND version = ?`,
        [money(o.input.amount as bigint), o.input.dueDate, o.input.source, o.input.method, o.input.bankAccountId, o.input.cashAccountId, o.input.note || null, o.id, o.version]);
      await history(conn, user, "SCHEDULED_PAYMENT_CHANGED", o.id, {
        before: { amount: String(row.amount), dueDate: row.due_date instanceof Date ? row.due_date.toISOString().slice(0, 10) : String(row.due_date), source: row.payment_source },
        after: { amount: money(o.input.amount as bigint), dueDate: o.input.dueDate, source: o.input.source } });
      return { ok: true as const };
    });
  } catch (e) {
    if (e instanceof ScheduleRefused) return { ok: false, problem: e.message };
    throw e;
  }
}

export async function cancelSchedule(db: Pool, user: ScheduleUser, o: { id: number; version: number; reason: string }): Promise<{ ok: true } | { ok: false; problem: string }> {
  const reason = o.reason.replace(/\s+/g, " ").trim().slice(0, 300);
  if (reason.length < 3) return { ok: false, problem: "Say in a few words why it is cancelled." };
  try {
    return await inTransaction(db, async (conn) => {
      await lockPlan(conn, user, o.id, o.version);
      await conn.execute(
        `UPDATE acct_scheduled_payments SET status = 'CANCELLED', cancelled_by = ?, cancelled_at = NOW(), cancel_reason = ?, version = version + 1 WHERE id = ? AND status = 'SCHEDULED'`,
        [user.id, reason, o.id]);
      await history(conn, user, "SCHEDULED_PAYMENT_CANCELLED", o.id, { reason });
      return { ok: true as const };
    });
  } catch (e) {
    if (e instanceof ScheduleRefused) return { ok: false, problem: e.message };
    throw e;
  }
}

/**
 * Called by the expense and supplier payment routines inside their own transaction, after they lock the company row:
 * locks the plan and says why it cannot be paid now (already paid, cancelled, another expense or amount), or null.
 */
export async function settleSchedule(conn: PoolConnection, businessId: number, scheduledId: number, pay: { kind: ScheduleKind; targetId: number; divisionId: number | null; amount: bigint; version: number | null }): Promise<string | null> {
  const [r] = await conn.execute<Row[]>(
    `SELECT status, kind, expense_id, supplier_id, division_id, amount, version, DATE_FORMAT(paid_on, '%Y-%m-%d') AS paid_on, DATE_FORMAT(due_date, '%Y-%m-%d') AS due
       FROM acct_scheduled_payments WHERE legal_business_id = ? AND id = ? FOR UPDATE`,
    [businessId, scheduledId]);
  if (!r[0]) return "That scheduled payment was not found. Nothing was paid.";
  const row = r[0];
  return payProblem({
    status: String(row.status), kind: String(row.kind), expense_id: row.expense_id == null ? null : Number(row.expense_id),
    supplier_id: row.supplier_id == null ? null : Number(row.supplier_id), division_id: row.division_id == null ? null : Number(row.division_id),
    amount: p(row.amount), paid_on: row.paid_on ? String(row.paid_on) : null, version: Number(row.version), due_date: String(row.due),
  }, pay);
}

/** Marks the plan PAID with the payment that settled it, in the payment's own transaction, with its history line. */
export async function markSchedulePaid(conn: PoolConnection, businessId: number, scheduledId: number, paid: { type: string; id: number | null; no: string | null; date: string; userId: number }): Promise<void> {
  const [u] = await conn.execute<ResultSetHeader>(
    `UPDATE acct_scheduled_payments SET status = 'PAID', paid_record_type = ?, paid_record_id = ?, paid_record_no = ?, paid_on = ?, paid_by = ?, version = version + 1
      WHERE legal_business_id = ? AND id = ? AND status = 'SCHEDULED'`,
    [paid.type, paid.id, paid.no, paid.date, paid.userId, businessId, scheduledId]);
  // The plan was locked and checked in this transaction, so exactly one row changes; anything else stops the payment.
  if (u.affectedRows !== 1) throw new Error("The scheduled payment could not be marked paid; the payment was not saved.");
  await conn.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'SCHEDULED_PAYMENT_PAID', 'SCHEDULED_PAYMENT', ?, ?)`,
    [businessId, paid.userId, scheduledId, JSON.stringify({ type: paid.type, id: paid.id, no: paid.no, date: paid.date })]);
}

export type ScheduleRow = {
  id: number; version: number; kind: ScheduleKind; targetId: number; targetName: string; detail: string; divisionId: number | null;
  amount: bigint; dueDate: string; source: string; method: string; bankAccountId: number | null; cashAccountId: number | null; accountName: string;
  note: string; status: string; paidOn: string | null; paidRecordId: number | null; paidRecordNo: string | null; cancelReason: string | null; createdAt: string;
  /** Review D33-06: for a PAID plan, its payment's real state; "GONE" = the payment is no longer recorded (voided or missing). */
  paymentState: "RECORDED" | "WAITING_CHECK" | "CHECKED" | "PARTLY" | "GONE" | null;
  /** Review D34 on D33-06: of a PAID plan's payment, what is checked (or recorded), waiting for its check, and the
   * rest of the plan that is not covered (cancelled or missing parts); and whether the rest is planned again. */
  settled: bigint; awaiting: bigint; outstanding: bigint; remainderPlanned: boolean; remainderOf: number | null;
  /** Review D33-06: for a waiting plan, what is still owed now (less than the plan when part was paid another way); null = unknown. */
  owedNow: bigint | null;
};

/**
 * Author: Ravi Shanker Vidapalapati
 * Change (23 Dec 2026, review D33-06): Before: a plan marked PAID showed "Paid" whatever then happened to its payment,
 * a supplier plan showed paid while its payment was still a draft waiting to be checked, and a plan partly paid another
 * way kept its old amount silently. Now: the state of the payment is read with the plan (recorded; waiting for check;
 * checked; gone), a plan whose payment is gone is listed again under To pay for a person to put it back
 * (reopenSchedule), and what is owed now is shown beside each waiting plan. The supplier payment number is compared
 * byte for byte (BINARY): its column and the plan's copy are kept in different text collations.
 */
const PAYMENT_GONE = `(s.status = 'PAID' AND (
    (s.kind = 'EXPENSE' AND NOT EXISTS (SELECT 1 FROM acct_expense_payments ep WHERE ep.legal_business_id = s.legal_business_id AND ep.id = s.paid_record_id AND ep.status = 'RECORDED'))
 OR (s.kind = 'SUPPLIER' AND NOT EXISTS (SELECT 1 FROM acct_purchase_payments pp WHERE pp.legal_business_id = s.legal_business_id AND BINARY pp.batch_no = BINARY s.paid_record_no AND pp.status IN ('DRAFT','VERIFIED')))))`;

/**
 * Change (23 Dec 2026, review D34 on D33-06), Ravi Shanker Vidapalapati: Before: a plan paid in parts showed "checked"
 * when one part was checked and another cancelled, and the cancelled amount could not be planned again. Now: each paid
 * plan's payment is added up by state (checked or recorded; waiting for its check; the rest of the plan not covered,
 * from cancelled or missing parts). A plan partly covered is listed under To pay until its rest is planned again
 * (planRemainder, once); a plan with nothing covered is "gone" as before.
 */
async function hasRemainderColumn(db: Pick<Pool, "query">): Promise<boolean> {
  const [c] = await db.query<Row[]>(`SHOW COLUMNS FROM acct_scheduled_payments LIKE 'remainder_of'`);
  return c.length > 0;
}

const AMOUNTS = `
  CASE WHEN s.status <> 'PAID' THEN 0
       WHEN s.kind = 'EXPENSE' THEN COALESCE((SELECT SUM(ep.amount) FROM acct_expense_payments ep WHERE ep.legal_business_id = s.legal_business_id AND ep.id = s.paid_record_id AND ep.status = 'RECORDED'), 0)
       ELSE COALESCE((SELECT SUM(pp.amount) FROM acct_purchase_payments pp WHERE pp.legal_business_id = s.legal_business_id AND BINARY pp.batch_no = BINARY s.paid_record_no AND pp.status = 'VERIFIED'), 0) END AS settled_amt,
  CASE WHEN s.status <> 'PAID' OR s.kind = 'EXPENSE' THEN 0
       ELSE COALESCE((SELECT SUM(pd.amount) FROM acct_purchase_payments pd WHERE pd.legal_business_id = s.legal_business_id AND BINARY pd.batch_no = BINARY s.paid_record_no AND pd.status = 'DRAFT'), 0) END AS awaiting_amt`;

/** Plans of the kinds the login may see, in its divisions and branches: "due" = still scheduled, or paid but its
 * payment is gone or only partly there (and the rest not planned again), soonest first; "done" = the rest, newest first. */
export async function loadSchedules(db: Pool, user: ScheduleUser, show: "due" | "done", kinds: ScheduleKind[], onlyId?: number): Promise<ScheduleRow[] | "needs-151"> {
  if (!kinds.length) return [];
  const scope = scopeSql(user, "s.division_id", "s.branch_id");
  try {
    const has153 = await hasRemainderColumn(db);
    const remainderSql = has153 ? "EXISTS (SELECT 1 FROM acct_scheduled_payments rp WHERE rp.remainder_of = s.id AND rp.status <> 'CANCELLED')" : "0";
    const needsAction = `(s.status = 'SCHEDULED' OR (s.status = 'PAID' AND settled_amt + awaiting_amt < s.amount AND NOT remainder_planned))`;
    const [rows] = await db.execute<Row[]>(
      `SELECT s.*, DATE_FORMAT(s.due_date, '%Y-%m-%d') AS due, DATE_FORMAT(s.paid_on, '%Y-%m-%d') AS paid, DATE_FORMAT(s.created_at, '%Y-%m-%d') AS made,
              COALESCE(su.supplier_name, e.payee_name, '') AS target_name,
              CASE WHEN s.kind = 'EXPENSE' THEN CONCAT(COALESCE(e.expense_no, ''), ' · ', COALESCE(e.description, e.category, '')) ELSE '' END AS detail,
              COALESCE(CONCAT(b.bank_name, ' ••', b.account_number_last4), c.cash_name, '') AS account_name,
              ${AMOUNTS},
              ${remainderSql} AS remainder_planned,
              CASE WHEN s.kind = 'EXPENSE' AND e.id IS NOT NULL THEN CAST(e.amount - COALESCE((SELECT SUM(x.amount) FROM acct_expense_payments x WHERE x.legal_business_id = e.legal_business_id AND x.expense_id = e.id AND x.status = 'RECORDED'), 0) AS CHAR) END AS owed_now
         FROM acct_scheduled_payments s
         LEFT JOIN acct_expenses e ON e.legal_business_id = s.legal_business_id AND e.id = s.expense_id
         LEFT JOIN acct_suppliers su ON su.legal_business_id = s.legal_business_id AND su.id = s.supplier_id
         LEFT JOIN acct_bank_accounts b ON b.legal_business_id = s.legal_business_id AND b.id = s.bank_account_id
         LEFT JOIN acct_cash_accounts c ON c.legal_business_id = s.legal_business_id AND c.id = s.cash_account_id
        WHERE s.legal_business_id = ?${scope.sql} AND s.kind IN (${kinds.map(() => "?").join(",")})${onlyId ? " AND s.id = ?" : ""}
        ${onlyId ? "" : show === "due" ? `HAVING ${needsAction}` : `HAVING NOT ${needsAction}`}
        ORDER BY ${show === "due" ? "s.due_date, s.id" : "s.updated_at DESC, s.id DESC"}`,
      [user.legal_business_id, ...scope.params, ...kinds, ...(onlyId ? [onlyId] : [])]);
    const out: ScheduleRow[] = rows.map((r) => ({
      id: Number(r.id), version: Number(r.version), kind: r.kind as ScheduleKind, targetId: Number(r.kind === "EXPENSE" ? r.expense_id : r.supplier_id),
      targetName: String(r.target_name), detail: String(r.detail ?? "").replace(/^ · | · $/g, ""), divisionId: r.division_id == null ? null : Number(r.division_id),
      amount: p(r.amount), dueDate: String(r.due), source: String(r.payment_source), method: String(r.payment_method),
      bankAccountId: r.bank_account_id == null ? null : Number(r.bank_account_id), cashAccountId: r.cash_account_id == null ? null : Number(r.cash_account_id),
      accountName: String(r.account_name ?? ""), note: String(r.note ?? ""), status: String(r.status), paidOn: r.paid ? String(r.paid) : null,
      paidRecordId: r.paid_record_id == null ? null : Number(r.paid_record_id), paidRecordNo: r.paid_record_no ? String(r.paid_record_no) : null,
      cancelReason: r.cancel_reason ? String(r.cancel_reason) : null, createdAt: String(r.made),
      ...(() => {
        const amount = p(r.amount), settled = p(r.settled_amt), awaiting = p(r.awaiting_amt);
        const covered = settled + awaiting;
        const outstanding = r.status === "PAID" && covered < amount ? amount - covered : 0n;
        const paymentState: ScheduleRow["paymentState"] = r.status !== "PAID" ? null
          : covered === 0n ? "GONE"
          : outstanding > 0n ? "PARTLY"
          : awaiting > 0n ? "WAITING_CHECK"
          : r.kind === "EXPENSE" ? "RECORDED" : "CHECKED";
        return { paymentState, settled, awaiting, outstanding, remainderPlanned: Number(r.remainder_planned) === 1, remainderOf: r.remainder_of == null ? null : Number(r.remainder_of) };
      })(),
      owedNow: r.status === "SCHEDULED" && r.owed_now != null ? p(r.owed_now) : null,
    }));
    // Supplier plans: what the supplier's open bills in the plan's division come to now (the same reading as paying).
    const sup = out.filter((r) => r.kind === "SUPPLIER" && r.status === "SCHEDULED" && r.divisionId !== null);
    if (sup.length) {
      const conn = await db.getConnection();
      try {
        const seen = new Map<string, bigint>();
        for (const r of sup) {
          const k = `${r.divisionId}:${r.targetId}`;
          if (!seen.has(k)) seen.set(k, (await supplierOpenBills(conn, user.legal_business_id, r.divisionId as number, r.targetId, false)).reduce((t, x) => t + x.due, 0n));
          r.owedNow = seen.get(k) as bigint;
        }
      } finally {
        conn.release();
      }
    }
    return out;
  } catch (e) {
    if (isMissingTable(e)) return "needs-151";
    throw e;
  }
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (23 Dec 2026, review D33-06): puts a PAID plan back to To pay when its payment is no longer recorded (voided
 * or missing). Checked again inside the locked transaction: a plan whose payment is there is never reopened. History
 * kept; the old payment's reference is kept in the history line.
 */
export async function reopenSchedule(db: Pool, user: ScheduleUser, o: { id: number; version: number }): Promise<{ ok: true } | { ok: false; problem: string }> {
  try {
    return await inTransaction(db, async (conn) => {
      await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [user.legal_business_id]);
      const [r] = await conn.execute<Row[]>(`SELECT s.*, ${PAYMENT_GONE} AS gone FROM acct_scheduled_payments s WHERE s.legal_business_id = ? AND s.id = ? FOR UPDATE`, [user.legal_business_id, o.id]);
      const row = r[0];
      if (!row || !canUseBranch(user, row.division_id as number | null, row.branch_id as number | null)) throw new ScheduleRefused("That scheduled payment was not found.");
      if (Number(row.version) !== o.version) throw new ScheduleRefused("Someone changed it after you opened the page. Nothing was changed; look at it again.");
      if (row.status !== "PAID" || Number(row.gone) !== 1) throw new ScheduleRefused("Its payment is still recorded, so it stays paid. Nothing was changed.");
      await conn.execute(
        `UPDATE acct_scheduled_payments SET status = 'SCHEDULED', paid_record_type = NULL, paid_record_id = NULL, paid_record_no = NULL, paid_on = NULL, paid_by = NULL, version = version + 1
          WHERE id = ? AND status = 'PAID'`, [o.id]);
      await history(conn, user, "SCHEDULED_PAYMENT_REOPENED", o.id, { reason: "its payment is no longer recorded", oldPayment: { type: row.paid_record_type, id: row.paid_record_id, no: row.paid_record_no, paidOn: row.paid_on } });
      return { ok: true as const };
    });
  } catch (e) {
    if (e instanceof ScheduleRefused) return { ok: false, problem: e.message };
    throw e;
  }
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (23 Dec 2026, review D34 on D33-06): plans again the part of a paid plan that its payment no longer covers
 * (a part cancelled), as a new plan for exactly that amount, once. Checked inside the locked transaction: the plan is
 * PAID, partly covered, not yet continued (the database's unique key refuses a second one at the same moment), and the
 * amount is not more than is still owed. History on both plans.
 */
export async function planRemainder(db: Pool, user: ScheduleUser, o: { id: number; version: number; dueDate: string; today: string; opKey: string | null }): Promise<CreateResult> {
  try {
    if (!(await hasRemainderColumn(db))) return { ok: false, problem: "Planning the rest needs the database step 153_due_to_pay_remainders_and_form16_files. Paste it in the phpMyAdmin SQL tab, then try again." };
    return await inTransaction(db, async (conn) => {
      await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [user.legal_business_id]);
      const used = await claimRequiredOperation(conn, user.legal_business_id, o.opKey, user.id);
      if (used) {
        if (used.recordType === "SCHEDULED_PAYMENT" && used.recordId) return { ok: true as const, id: used.recordId, already: true };
        throw new ScheduleRefused("This form was already used. Open the page again.");
      }
      const [r] = await conn.execute<Row[]>(`SELECT s.*, ${AMOUNTS} FROM acct_scheduled_payments s WHERE s.legal_business_id = ? AND s.id = ? FOR UPDATE`, [user.legal_business_id, o.id]);
      const row = r[0];
      if (!row || !canUseBranch(user, row.division_id as number | null, row.branch_id as number | null)) throw new ScheduleRefused("That scheduled payment was not found.");
      if (Number(row.version) !== o.version) throw new ScheduleRefused("Someone changed it after you opened the page. Nothing was changed; look at it again.");
      const amount = p(row.amount), covered = p(row.settled_amt) + p(row.awaiting_amt);
      if (row.status !== "PAID" || covered === 0n || covered >= amount) throw new ScheduleRefused("Nothing of this plan is left to plan again. Nothing was changed.");
      const rest = amount - covered;
      const kind = row.kind as ScheduleKind;
      const targetId = Number(kind === "EXPENSE" ? row.expense_id : row.supplier_id);
      const t = await openFor(conn, user, kind, targetId, row.division_id == null ? null : Number(row.division_id), null);
      const input: ScheduleInput = { amount: rest, dueDate: o.dueDate, source: String(row.payment_source), method: String(row.payment_method),
        bankAccountId: row.bank_account_id == null ? null : Number(row.bank_account_id), cashAccountId: row.cash_account_id == null ? null : Number(row.cash_account_id), note: `Rest of the plan paid on ${String(row.paid_on ?? "").slice(0, 10)}` };
      const problems = scheduleProblems(input, o.today, t.open);
      if (problems.length) throw new ScheduleRefused(problems.join(" "));
      let ins: ResultSetHeader;
      try {
        [ins] = await conn.execute<ResultSetHeader>(
          `INSERT INTO acct_scheduled_payments (legal_business_id, division_id, branch_id, kind, expense_id, supplier_id, amount, due_date,
                  payment_source, payment_method, bank_account_id, cash_account_id, note, remainder_of, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [user.legal_business_id, row.division_id, row.branch_id, kind, row.expense_id, row.supplier_id, money(rest), o.dueDate,
            input.source, input.method, input.bankAccountId, input.cashAccountId, input.note, o.id, user.id]);
      } catch (e) {
        if ((e as { code?: string }).code === "ER_DUP_ENTRY") throw new ScheduleRefused("The rest of this plan is already planned. Nothing was added.");
        throw e;
      }
      await history(conn, user, "SCHEDULED_PAYMENT_CREATED", ins.insertId, { remainderOf: o.id, amount: money(rest), dueDate: o.dueDate });
      await history(conn, user, "SCHEDULED_PAYMENT_REST_PLANNED", o.id, { newPlan: ins.insertId, amount: money(rest), settled: money(p(row.settled_amt)), awaiting: money(p(row.awaiting_amt)) });
      await recordOperation(conn, user.legal_business_id, o.opKey, { type: "SCHEDULED_PAYMENT", id: ins.insertId, link: `/accounting/due-to-pay` });
      return { ok: true as const, id: ins.insertId, already: false };
    });
  } catch (e) {
    if (e instanceof ScheduleRefused) return { ok: false, problem: e.message };
    throw e;
  }
}

export type ScheduleChoices = {
  expenses: Array<{ id: number; label: string; open: bigint }>;
  suppliers: Array<{ id: number; name: string }>;
  banks: Array<{ id: number; name: string }>;
  drawers: Array<{ id: number; name: string }>;
};

/**
 * The choices for the plan form, within the login's work: confirmed expenses with something still owed (every one,
 * oldest first: none is cut), active suppliers, the business's active banks and the login's active drawers.
 */
export async function scheduleChoices(db: Pool, user: ScheduleUser, kinds: ScheduleKind[]): Promise<ScheduleChoices> {
  const b = user.legal_business_id;
  const out: ScheduleChoices = { expenses: [], suppliers: [], banks: [], drawers: [] };
  if (kinds.includes("EXPENSE")) {
    const scope = scopeSql(user, "e.division_id", "e.branch_id");
    const [rows] = await db.execute<Row[]>(
      `SELECT e.id, e.expense_no, e.payee_name, COALESCE(e.description, e.category, '') AS what,
              CAST(e.amount - COALESCE((SELECT SUM(p.amount) FROM acct_expense_payments p WHERE p.legal_business_id = e.legal_business_id AND p.expense_id = e.id AND p.status = 'RECORDED'), 0) AS CHAR) AS open
         FROM acct_expenses e WHERE e.legal_business_id = ? AND e.status = 'CONFIRMED'${scope.sql}
        HAVING CAST(open AS DECIMAL(14,2)) > 0 ORDER BY e.id`, [b, ...scope.params]);
    out.expenses = rows.map((r) => ({ id: Number(r.id), label: [r.expense_no, r.payee_name, r.what].filter(Boolean).join(" · "), open: p(r.open) }));
  }
  if (kinds.includes("SUPPLIER")) {
    const [rows] = await db.execute<Row[]>(`SELECT id, supplier_name FROM acct_suppliers WHERE legal_business_id = ? AND status = 'ACTIVE' ORDER BY supplier_name, id`, [b]);
    out.suppliers = rows.map((r) => ({ id: Number(r.id), name: String(r.supplier_name) }));
  }
  const [banks] = await db.execute<Row[]>(`SELECT id, bank_name, account_number_last4 FROM acct_bank_accounts WHERE legal_business_id = ? AND ownership_type = 'BUSINESS' AND status = 'ACTIVE' ORDER BY bank_name, id`, [b]);
  out.banks = banks.map((r) => ({ id: Number(r.id), name: `${r.bank_name} ••${r.account_number_last4 ?? ""}` }));
  const scope = scopeSql(user, "division_id", "branch_id");
  const [drawers] = await db.execute<Row[]>(`SELECT id, cash_name FROM acct_cash_accounts WHERE legal_business_id = ? AND status = 'ACTIVE'${scope.sql} ORDER BY cash_name, id`, [b, ...scope.params]);
  out.drawers = drawers.map((r) => ({ id: Number(r.id), name: String(r.cash_name) }));
  return out;
}
