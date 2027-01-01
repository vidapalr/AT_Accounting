/**
 * Author: Ravi Shanker Vidapalapati
 * Created (1 Jan 2027, owner 1 Jan 18:59 and 19:06 "Abhiram Chits", migration 159): saving chit groups, their schedule
 * and tickets, a month's lift and members' receipts, and cancelling a lift or a receipt.
 *
 * Every save takes the company lock first (the order every money save uses), so two people (or a double press) cannot
 * both lift the same month or both take the last of a member's due. Money saves carry the form's one-time reference:
 * a second press finds the first save, compares it, and saves nothing again. Cancelling reverses any posted entry in
 * the same transaction (a closed month refuses, nothing changes). The books are posted from these rows by the usual
 * posting (source-events: CHIT_LIFT, CHIT_RECEIPT).
 */
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";

import { nextCode } from "@/lib/codes";
import { claimRequiredOperation, recordOperation, ReferenceRequired, REOPEN_FORM, type UsedOperation } from "@/lib/operation-keys";
import { checkSavedRecord, field } from "@/lib/saved-record-check";
import { drawerCashOutProblem } from "@/lib/cash-deposit";
import { autoReverseForEdit } from "@/lib/ledger/reverse-in-tx";
import { rupeesText } from "@/lib/sale-payments";
import { groupProblem, liftMoney, monthStart, nextLiftMonth, receiptProblem, scheduleProblem, ticketDue, type ChitMonth, type ChitTicket, type GroupInput } from "@/lib/chit";
import { loadChitGroup, paidForMonth } from "@/lib/chit-data";

type Row = RowDataPacket & Record<string, unknown>;
export type Actor = { id: number; legal_business_id: number };
/** A plain-words refusal: nothing was saved. */
export class ChitStop extends Error {}

async function inTx<T>(pool: Pool, businessId: number, work: (conn: PoolConnection) => Promise<T>): Promise<T> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    const out = await work(conn);
    await conn.commit();
    return out;
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}

/** A group's rows read under the lock (the caller holds the company lock). */
async function lockedGroup(conn: PoolConnection, businessId: number, groupId: number) {
  const data = await loadChitGroup(conn, businessId, groupId, null);
  if (!data) throw new ChitStop("That chit group was not found.");
  return data;
}

// -------------------------------------------------------------------------------- group, schedule, tickets

/** A new group with a first schedule (every month: the chit value / members for both amounts) and empty tickets. */
export async function createChitGroup(pool: Pool, actor: Actor, g: GroupInput & { divisionId: number; note: string | null }): Promise<{ id: number; no: string }> {
  const problem = groupProblem(g);
  if (problem) throw new ChitStop(problem);
  return inTx(pool, actor.legal_business_id, async (conn) => {
    const [d] = await conn.execute<Row[]>(`SELECT id FROM acct_divisions WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE'`, [actor.legal_business_id, g.divisionId]);
    if (d.length !== 1) throw new ChitStop("Choose the division the chit belongs to (Set-up > Divisions).");
    const no = await nextCode(conn, { table: "acct_chit_groups", column: "group_no", prefix: "CHIT-", width: 3, where: "legal_business_id = ?", params: [actor.legal_business_id] });
    const [ins] = await conn.execute<ResultSetHeader>(
      `INSERT INTO acct_chit_groups (legal_business_id, division_id, group_no, group_name, chit_value, members_count, months_count, start_month, due_day, note, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [actor.legal_business_id, g.divisionId, no, g.name.trim(), rupeesText(g.value as bigint), g.members, g.months, g.startMonth, g.dueDay, g.note, actor.id]);
    const each = rupeesText((g.value as bigint) / BigInt(g.members));
    for (let m = 1; m <= g.months; m++) {
      await conn.execute(
        `INSERT INTO acct_chit_schedule (legal_business_id, group_id, month_no, not_lifted_amount, lifted_amount, payout_amount) VALUES (?, ?, ?, ?, ?, ?)`,
        [actor.legal_business_id, ins.insertId, m, each, each, rupeesText(g.value as bigint)]);
    }
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'CHIT_GROUP_CREATED', 'CHIT_GROUP', ?, ?)`,
      [actor.legal_business_id, actor.id, ins.insertId, JSON.stringify({ groupNo: no, name: g.name.trim(), value: rupeesText(g.value as bigint), members: g.members })]);
    return { id: ins.insertId, no };
  });
}

/** The month-by-month schedule. Only before any lift or receipt: after that the dues already worked out would change. */
export async function saveChitSchedule(pool: Pool, actor: Actor, groupId: number, rows: Array<{ month: number; notLifted: bigint | null; lifted: bigint | null; payout: bigint | null }>): Promise<void> {
  await inTx(pool, actor.legal_business_id, async (conn) => {
    const data = await lockedGroup(conn, actor.legal_business_id, groupId);
    const problem = scheduleProblem(rows, data.group.months);
    if (problem) throw new ChitStop(problem);
    if (data.lifts.some((l) => l.status === "RECORDED") || data.receipts.some((r) => r.status === "RECORDED")) {
      throw new ChitStop("The schedule cannot change once a lift or a payment is recorded: the dues already worked out would change.");
    }
    for (const r of rows) {
      const [u] = await conn.execute<ResultSetHeader>(
        `UPDATE acct_chit_schedule SET not_lifted_amount = ?, lifted_amount = ?, payout_amount = ? WHERE legal_business_id = ? AND group_id = ? AND month_no = ?`,
        [rupeesText(r.notLifted as bigint), rupeesText(r.lifted as bigint), rupeesText(r.payout as bigint), actor.legal_business_id, groupId, r.month]);
      if (u.affectedRows !== 1) throw new ChitStop(`Month ${r.month} is not part of this group.`);
    }
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'CHIT_SCHEDULE_SAVED', 'CHIT_GROUP', ?, ?)`,
      [actor.legal_business_id, actor.id, groupId, JSON.stringify(rows.map((r) => [r.month, rupeesText(r.notLifted as bigint), rupeesText(r.lifted as bigint), rupeesText(r.payout as bigint)]))]);
  });
}

/** Names and phones of the tickets (1..members). A name may change any time; an empty name leaves the ticket unnamed. */
export async function saveChitMembers(pool: Pool, actor: Actor, groupId: number, rows: Array<{ ticketNo: number; name: string; phone: string; isOwner: boolean }>): Promise<void> {
  await inTx(pool, actor.legal_business_id, async (conn) => {
    const data = await lockedGroup(conn, actor.legal_business_id, groupId);
    for (const r of rows) {
      if (!Number.isInteger(r.ticketNo) || r.ticketNo < 1 || r.ticketNo > data.group.members) throw new ChitStop(`Ticket ${r.ticketNo} is not part of this group.`);
      const name = r.name.trim().replace(/\s+/g, " ").slice(0, 120);
      const phone = r.phone.replace(/[^\d+]/g, "").slice(0, 20) || null;
      const existing = data.members.find((m) => m.ticketNo === r.ticketNo);
      if (!name) {
        if (existing && (existing.liftedMonth !== null || data.receipts.some((x) => x.memberId === existing.id && x.status === "RECORDED"))) {
          throw new ChitStop(`Ticket ${r.ticketNo} has money recorded; its name cannot be removed.`);
        }
        if (existing) await conn.execute(`DELETE FROM acct_chit_members WHERE legal_business_id = ? AND id = ?`, [actor.legal_business_id, existing.id]);
        continue;
      }
      if (existing) {
        await conn.execute(`UPDATE acct_chit_members SET member_name = ?, phone = ?, is_owner = ? WHERE legal_business_id = ? AND id = ?`,
          [name, phone, r.isOwner ? 1 : 0, actor.legal_business_id, existing.id]);
      } else {
        await conn.execute(`INSERT INTO acct_chit_members (legal_business_id, group_id, ticket_no, member_name, phone, is_owner, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [actor.legal_business_id, groupId, r.ticketNo, name, phone, r.isOwner ? 1 : 0, actor.id]);
      }
    }
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'CHIT_MEMBERS_SAVED', 'CHIT_GROUP', ?, ?)`,
      [actor.legal_business_id, actor.id, groupId, JSON.stringify(rows.map((r) => [r.ticketNo, r.name.trim(), r.isOwner]))]);
  });
}

// -------------------------------------------------------------------------------- money: where it moved

export type MoneyPlace = { kind: "BANK" | "CASH"; id: number };
const METHODS = new Set(["CASH", "UPI", "BANK_TRANSFER", "CHEQUE"]);

/** A business bank that can send or receive, or an active cash drawer; the method must fit it. */
async function checkPlace(conn: PoolConnection, businessId: number, place: MoneyPlace, method: string): Promise<void> {
  if (!METHODS.has(method)) throw new ChitStop("Choose how the money moved.");
  if (place.kind === "CASH") {
    if (method !== "CASH") throw new ChitStop("A cash drawer takes cash only.");
    const [r] = await conn.execute<Row[]>(`SELECT id FROM acct_cash_accounts WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE'`, [businessId, place.id]);
    if (r.length !== 1) throw new ChitStop("That cash drawer cannot be used.");
  } else {
    if (method === "CASH") throw new ChitStop("A bank takes UPI, bank transfer or cheque.");
    const [r] = await conn.execute<Row[]>(
      `SELECT id FROM acct_bank_accounts WHERE legal_business_id = ? AND id = ? AND ownership_type = 'BUSINESS' AND status = 'ACTIVE' AND verification_status = 'VERIFIED'`,
      [businessId, place.id]);
    if (r.length !== 1) throw new ChitStop("That bank account cannot be used.");
  }
}

const isoToday = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

export type SaveOutcome = { state: "saved" | "already"; id: number; no: string };

// -------------------------------------------------------------------------------- a month's lift

export type LiftInput = { groupId: number; month: number; memberId: number; date: string; place: MoneyPlace; method: string; reference: string; opKey: string | null };

/** Compares a lift found under the form's reference with what this form asks for. */
export const compareLift = (conn: Pick<Pool, "execute"> | PoolConnection, businessId: number, used: UsedOperation, l: LiftInput) =>
  checkSavedRecord(conn as PoolConnection, "acct_chit_lifts", businessId, used.recordId, {
    group_id: field.id(l.groupId), month_no: field.id(l.month), member_id: field.id(l.memberId), lift_date: field.date(l.date),
    paid_from: field.text(l.place.kind), payment_method: field.text(l.method),
    bank_account_id: field.id(l.place.kind === "BANK" ? l.place.id : null, l.place.kind === "BANK"), cash_account_id: field.id(l.place.kind === "CASH" ? l.place.id : null, l.place.kind === "CASH"),
    status: field.text("RECORDED"),
  }, { label: `Lift ${used.recordNo ?? ""}`.trim(), type: "CHIT_LIFT", usedType: used.recordType,
    words: { group_id: "group", month_no: "month", member_id: "member", lift_date: "date", paid_from: "paid from", payment_method: "how", bank_account_id: "bank", cash_account_id: "cash drawer", status: "status" } });

/**
 * Records a month's lift: the next month in order, a named ticket that has not lifted. The chit value less the
 * lifter's own "Non Lift" amount for the month is paid from the bank or drawer (a drawer must hold it on every day
 * from the date to today). The month's dues and the foreman's income are kept as worked out now.
 */
export async function recordChitLift(pool: Pool, actor: Actor, l: LiftInput): Promise<SaveOutcome> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(l.date) || l.date > isoToday()) throw new ChitStop("Check the date (not after today).");
  return inTx(pool, actor.legal_business_id, async (conn) => {
    let used: UsedOperation | null;
    try { used = await claimRequiredOperation(conn, actor.legal_business_id, l.opKey, actor.id); }
    catch (e) { if (e instanceof ReferenceRequired) throw new ChitStop(REOPEN_FORM); throw e; }
    if (used) {
      const v = await compareLift(conn, actor.legal_business_id, used, l);
      if (!v.ok) throw new ChitStop(`This form was saved before${used.recordNo ? ` as ${used.recordNo}` : ""}, but that lift now differs (${v.reason}). Nothing was saved again.`);
      return { state: "already", id: used.recordId as number, no: used.recordNo ?? "" };
    }
    const data = await lockedGroup(conn, actor.legal_business_id, l.groupId);
    const { group, schedule, members } = data;
    if (group.status !== "ACTIVE") throw new ChitStop("This chit group is closed.");
    if (schedule.length !== group.months) throw new ChitStop("The schedule is not complete.");
    const named = members.filter((m) => m.status === "ACTIVE");
    if (named.length !== group.members) throw new ChitStop(`Name all ${group.members} tickets before the first lift (${named.length} named).`);
    const next = nextLiftMonth(data.lifts.filter((x) => x.status === "RECORDED").map((x) => x.month), group.months);
    if (next === null) throw new ChitStop("Every month has lifted already.");
    if (l.month !== next) throw new ChitStop(`Months lift in order: the next is month ${next}.`);
    if (l.date < monthStart(group.startMonth, 1)) throw new ChitStop("The date is before the chit started.");
    const lifter = named.find((m) => m.id === l.memberId);
    if (!lifter) throw new ChitStop("Choose a member of this group.");
    if (lifter.liftedMonth !== null) throw new ChitStop(`${lifter.name} already lifted in month ${lifter.liftedMonth}.`);
    const month = schedule.find((m) => m.month === l.month) as ChitMonth;
    const money = liftMoney(month, named);
    await checkPlace(conn, actor.legal_business_id, l.place, l.method);
    if (l.place.kind === "CASH") {
      const problem = await drawerCashOutProblem(conn, { businessId: actor.legal_business_id, cashAccountId: l.place.id, date: l.date, amountPaise: money.paid });
      if (problem) throw new ChitStop(problem);
    }
    const no = `${group.groupNo}-M${String(l.month).padStart(2, "0")}`;
    const [dup] = await conn.execute<Row[]>(`SELECT COUNT(*) AS n FROM acct_chit_lifts WHERE legal_business_id = ? AND lift_no LIKE ?`, [actor.legal_business_id, `${no}%`]);
    const liftNo = Number(dup[0].n) > 0 ? `${no}-${Number(dup[0].n) + 1}` : no; // a lift cancelled and recorded again
    const [ins] = await conn.execute<ResultSetHeader>(
      `INSERT INTO acct_chit_lifts (legal_business_id, group_id, month_no, member_id, lift_no, lift_date, payout_amount, set_off_amount, paid_amount, month_dues, foreman_income,
                                    payment_method, paid_from, bank_account_id, cash_account_id, reference, live_month, live_member, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [actor.legal_business_id, l.groupId, l.month, l.memberId, liftNo, l.date, rupeesText(money.payout), rupeesText(money.setOff), rupeesText(money.paid),
        rupeesText(money.dues), (money.income < 0n ? "-" : "") + rupeesText(money.income < 0n ? -money.income : money.income),
        l.method, l.place.kind, l.place.kind === "BANK" ? l.place.id : null, l.place.kind === "CASH" ? l.place.id : null, l.reference.slice(0, 60) || null, l.month, l.memberId, actor.id]);
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'CHIT_LIFTED', 'CHIT_GROUP', ?, ?)`,
      [actor.legal_business_id, actor.id, l.groupId, JSON.stringify({ liftNo, month: l.month, member: lifter.name, payout: rupeesText(money.payout), setOff: rupeesText(money.setOff), paid: rupeesText(money.paid), dues: rupeesText(money.dues) })]);
    await recordOperation(conn, actor.legal_business_id, l.opKey, { type: "CHIT_LIFT", id: ins.insertId, no: liftNo, link: `/chits/${l.groupId}?month=${l.month}` });
    return { state: "saved", id: ins.insertId, no: liftNo };
  });
}

// -------------------------------------------------------------------------------- a member's payment

export type ReceiptInput = { groupId: number; memberId: number; month: number; date: string; amount: bigint | null; place: MoneyPlace; method: string; reference: string; opKey: string | null };

export const compareReceipt = (conn: Pick<Pool, "execute"> | PoolConnection, businessId: number, used: UsedOperation, r: ReceiptInput) =>
  checkSavedRecord(conn as PoolConnection, "acct_chit_receipts", businessId, used.recordId, {
    group_id: field.id(r.groupId), member_id: field.id(r.memberId), month_no: field.id(r.month), receipt_date: field.date(r.date), amount: field.money(r.amount),
    paid_into: field.text(r.place.kind), payment_method: field.text(r.method),
    bank_account_id: field.id(r.place.kind === "BANK" ? r.place.id : null, r.place.kind === "BANK"), cash_account_id: field.id(r.place.kind === "CASH" ? r.place.id : null, r.place.kind === "CASH"),
    status: field.text("RECORDED"),
  }, { label: `Receipt ${used.recordNo ?? ""}`.trim(), type: "CHIT_RECEIPT", usedType: used.recordType,
    words: { group_id: "group", member_id: "member", month_no: "month", receipt_date: "date", amount: "amount", paid_into: "paid into", payment_method: "how", bank_account_id: "bank", cash_account_id: "cash drawer", status: "status" } });

/** What a ticket still owes for a month, as the books stand (its due, less receipts, less the set-off when it lifted that month). */
export function stillDue(data: { schedule: ChitMonth[]; members: ChitTicket[]; receipts: Array<{ memberId: number; month: number; amount: bigint; status: string }> }, memberId: number, month: number): { due: bigint; paid: bigint } | null {
  const m = data.schedule.find((x) => x.month === month);
  const t = data.members.find((x) => x.id === memberId);
  if (!m || !t) return null;
  const due = ticketDue(m, t.liftedMonth);
  const receipts = data.receipts.filter((r) => r.status === "RECORDED" && r.memberId === memberId && r.month === month).reduce((a, r) => a + r.amount, 0n);
  const setOff = t.liftedMonth === month ? m.notLifted : 0n;
  return { due, paid: receipts + setOff };
}

/** Records a member's payment for one month: not more than still due (part payments allowed). */
export async function recordChitReceipt(pool: Pool, actor: Actor, r: ReceiptInput): Promise<SaveOutcome> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date) || r.date > isoToday()) throw new ChitStop("Check the date (not after today).");
  return inTx(pool, actor.legal_business_id, async (conn) => {
    let used: UsedOperation | null;
    try { used = await claimRequiredOperation(conn, actor.legal_business_id, r.opKey, actor.id); }
    catch (e) { if (e instanceof ReferenceRequired) throw new ChitStop(REOPEN_FORM); throw e; }
    if (used) {
      const v = await compareReceipt(conn, actor.legal_business_id, used, r);
      if (!v.ok) throw new ChitStop(`This form was saved before${used.recordNo ? ` as ${used.recordNo}` : ""}, but that payment now differs (${v.reason}). Nothing was saved again.`);
      return { state: "already", id: used.recordId as number, no: used.recordNo ?? "" };
    }
    const data = await lockedGroup(conn, actor.legal_business_id, r.groupId);
    if (data.group.status !== "ACTIVE") throw new ChitStop("This chit group is closed.");
    const member = data.members.find((m) => m.id === r.memberId && m.status === "ACTIVE");
    if (!member) throw new ChitStop("Choose a member of this group.");
    if (!Number.isInteger(r.month) || r.month < 1 || r.month > data.group.months) throw new ChitStop(`Choose a month from 1 to ${data.group.months}.`);
    if (r.date < monthStart(data.group.startMonth, 1)) throw new ChitStop("The date is before the chit started.");
    const owed = stillDue(data, r.memberId, r.month);
    if (!owed) throw new ChitStop("The schedule is not complete.");
    const problem = receiptProblem(r.amount, owed.due, owed.paid);
    if (problem) throw new ChitStop(problem);
    await checkPlace(conn, actor.legal_business_id, r.place, r.method);
    const no = await nextCode(conn, { table: "acct_chit_receipts", column: "receipt_no", prefix: "CHR-", width: 4, where: "legal_business_id = ?", params: [actor.legal_business_id] });
    const [ins] = await conn.execute<ResultSetHeader>(
      `INSERT INTO acct_chit_receipts (legal_business_id, group_id, member_id, month_no, receipt_no, receipt_date, amount, payment_method, paid_into, bank_account_id, cash_account_id, reference, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [actor.legal_business_id, r.groupId, r.memberId, r.month, no, r.date, rupeesText(r.amount as bigint), r.method, r.place.kind,
        r.place.kind === "BANK" ? r.place.id : null, r.place.kind === "CASH" ? r.place.id : null, r.reference.slice(0, 60) || null, actor.id]);
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'CHIT_PAYMENT_RECEIVED', 'CHIT_GROUP', ?, ?)`,
      [actor.legal_business_id, actor.id, r.groupId, JSON.stringify({ receiptNo: no, member: member.name, month: r.month, amount: rupeesText(r.amount as bigint) })]);
    await recordOperation(conn, actor.legal_business_id, r.opKey, { type: "CHIT_RECEIPT", id: ins.insertId, no, link: `/chits/${r.groupId}?month=${r.month}` });
    return { state: "saved", id: ins.insertId, no };
  });
}

// -------------------------------------------------------------------------------- cancelling

/** Cancels a receipt; its posted entry is reversed on its own date in the same transaction. */
export async function cancelChitReceipt(pool: Pool, actor: Actor, groupId: number, receiptId: number, reason: string): Promise<string> {
  if (!reason.trim()) throw new ChitStop("Say why it is cancelled.");
  return inTx(pool, actor.legal_business_id, async (conn) => {
    const [r] = await conn.execute<Row[]>(`SELECT receipt_no, status FROM acct_chit_receipts WHERE legal_business_id = ? AND group_id = ? AND id = ? FOR UPDATE`, [actor.legal_business_id, groupId, receiptId]);
    if (r.length !== 1) throw new ChitStop("That payment was not found.");
    if (String(r[0].status) !== "RECORDED") throw new ChitStop("That payment is already cancelled.");
    const rev = await autoReverseForEdit(conn, { businessId: actor.legal_business_id, userId: actor.id, sourceType: "CHIT_RECEIPT", sourceId: receiptId, reason: `Cancelled: ${reason.trim().slice(0, 200)}` });
    if (!rev.ok) throw new ChitStop(rev.reason === "period-closed" ? "Its month is closed in the books; reopen the month first. Nothing changed." : "Its entry in the books could not be reversed. Nothing changed.");
    await conn.execute(`UPDATE acct_chit_receipts SET status = 'CANCELLED', cancel_reason = ? WHERE legal_business_id = ? AND id = ?`, [reason.trim().slice(0, 300), actor.legal_business_id, receiptId]);
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'CHIT_PAYMENT_CANCELLED', 'CHIT_GROUP', ?, ?)`,
      [actor.legal_business_id, actor.id, groupId, JSON.stringify({ receiptNo: String(r[0].receipt_no), reason: reason.trim().slice(0, 300), reversed: rev.reversed })]);
    return String(r[0].receipt_no);
  });
}

/**
 * Cancels the latest lift only (a later month's dues depend on who lifted before it), and only while the lifter has
 * no payment recorded for a later month (paid at the "Lift" rate, which would no longer be due).
 */
export async function cancelChitLift(pool: Pool, actor: Actor, groupId: number, liftId: number, reason: string): Promise<string> {
  if (!reason.trim()) throw new ChitStop("Say why it is cancelled.");
  return inTx(pool, actor.legal_business_id, async (conn) => {
    const data = await lockedGroup(conn, actor.legal_business_id, groupId);
    const live = data.lifts.filter((x) => x.status === "RECORDED");
    const lift = live.find((x) => x.id === liftId);
    if (!lift) throw new ChitStop("That lift was not found or is already cancelled.");
    if (live.some((x) => x.month > lift.month)) throw new ChitStop("Only the latest month's lift can be cancelled.");
    if (data.receipts.some((x) => x.status === "RECORDED" && x.memberId === lift.memberId && x.month > lift.month)) {
      throw new ChitStop("This member already paid a later month at the lifted rate. Cancel that payment first.");
    }
    const [lock] = await conn.execute<Row[]>(`SELECT id FROM acct_chit_lifts WHERE legal_business_id = ? AND id = ? AND status = 'RECORDED' FOR UPDATE`, [actor.legal_business_id, liftId]);
    if (lock.length !== 1) throw new ChitStop("That lift is already cancelled.");
    const rev = await autoReverseForEdit(conn, { businessId: actor.legal_business_id, userId: actor.id, sourceType: "CHIT_LIFT", sourceId: liftId, reason: `Cancelled: ${reason.trim().slice(0, 200)}` });
    if (!rev.ok) throw new ChitStop(rev.reason === "period-closed" ? "Its month is closed in the books; reopen the month first. Nothing changed." : "Its entry in the books could not be reversed. Nothing changed.");
    await conn.execute(`UPDATE acct_chit_lifts SET status = 'CANCELLED', live_month = NULL, live_member = NULL, cancel_reason = ? WHERE legal_business_id = ? AND id = ?`,
      [reason.trim().slice(0, 300), actor.legal_business_id, liftId]);
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'CHIT_LIFT_CANCELLED', 'CHIT_GROUP', ?, ?)`,
      [actor.legal_business_id, actor.id, groupId, JSON.stringify({ liftNo: lift.liftNo, month: lift.month, reason: reason.trim().slice(0, 300), reversed: rev.reversed })]);
    return lift.liftNo;
  });
}

export { paidForMonth };
