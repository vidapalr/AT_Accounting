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
import { toPaise } from "@/lib/reports/money";
import {
  cancelProblem, cleanMemberDetails, netPaid, panHint, refundProblem,
  feeFor, groupProblem, holderBalance, holderSplit, holderTransferProblem, liftMoney, monthStart, nextLiftMonth, receiptProblem, scheduleProblem, ticketDue,
  type ChitMonth, type ChitTicket, type GroupInput,
} from "@/lib/chit";
import { loadChitGroup, NEEDS_161, NEEDS_162, paidForMonth, type ChitMember } from "@/lib/chit-data";
import { sealSecret } from "@/lib/secret-box";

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

/** Whether database step 161 is run (the chit holder and own-ticket columns exist). Any other failure stops. */
async function has161(conn: PoolConnection): Promise<boolean> {
  const [r] = await conn.execute<Row[]>(
    `SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'acct_chit_groups' AND COLUMN_NAME = 'run_for'`);
  return Number(r[0].n) === 1;
}

/**
 * Who the group is run for (2 Jan 2027, migration 161): changeable only while no lift is recorded, because a recorded
 * lift's leftover is already in the books as income or as held for the chit holder. Payments do not depend on it.
 */
export async function saveChitRunFor(pool: Pool, actor: Actor, groupId: number, runFor: string): Promise<void> {
  if (runFor !== "OWN" && runFor !== "HOLDER") throw new ChitStop("Choose who the chit is run for.");
  await inTx(pool, actor.legal_business_id, async (conn) => {
    if (!(await has161(conn))) throw new ChitStop(NEEDS_161);
    const data = await lockedGroup(conn, actor.legal_business_id, groupId);
    if (data.group.runFor === runFor) return;
    if (data.lifts.some((l) => l.status === "RECORDED")) throw new ChitStop("A lift is already recorded, so who the chit is run for cannot change now.");
    // 2 Jan 2027 (owner 19:33): an expense for the chitti was booked for the business or for the chit holder by this choice.
    if (data.expenses.some((e) => e.status !== "CANCELLED" && e.status !== "REJECTED")) throw new ChitStop("An expense is recorded for this chitti, so who the chit is run for cannot change now.");
    await conn.execute(`UPDATE acct_chit_groups SET run_for = ? WHERE legal_business_id = ? AND id = ?`, [runFor, actor.legal_business_id, groupId]);
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'CHIT_RUN_FOR_CHANGED', 'CHIT_GROUP', ?, ?)`,
      [actor.legal_business_id, actor.id, groupId, JSON.stringify({ from: data.group.runFor, to: runFor })]);
  });
}

// -------------------------------------------------------------------------------- group, schedule, tickets

/** A new group with a first schedule (every month: the chit value / members for both amounts) and empty tickets. */
/*
 * Change (2 Jan 2027, owner 2 Jan 13:31, migration 161), Ravi Shanker Vidapalapati: `runFor`. Before: every group's
 * leftover was the business's income. Now: "HOLDER" = run for the chit holder (needs 161); "OWN" saves as before.
 */
export async function createChitGroup(pool: Pool, actor: Actor, g: GroupInput & { divisionId: number; note: string | null; runFor?: "OWN" | "HOLDER" }): Promise<{ id: number; no: string }> {
  const problem = groupProblem(g);
  if (problem) throw new ChitStop(problem);
  return inTx(pool, actor.legal_business_id, async (conn) => {
    const [d] = await conn.execute<Row[]>(`SELECT id FROM acct_divisions WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE'`, [actor.legal_business_id, g.divisionId]);
    if (d.length !== 1) throw new ChitStop("Choose the division the chit belongs to (Set-up > Divisions).");
    if (g.runFor === "HOLDER" && !(await has161(conn))) throw new ChitStop(NEEDS_161);
    const no = await nextCode(conn, { table: "acct_chit_groups", column: "group_no", prefix: "CHIT-", width: 3, where: "legal_business_id = ?", params: [actor.legal_business_id] });
    const [ins] = await conn.execute<ResultSetHeader>(
      `INSERT INTO acct_chit_groups (legal_business_id, division_id, group_no, group_name, chit_value, members_count, months_count, start_month, due_day, note, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [actor.legal_business_id, g.divisionId, no, g.name.trim(), rupeesText(g.value as bigint), g.members, g.months, g.startMonth, g.dueDay, g.note, actor.id]);
    if (g.runFor === "HOLDER") {
      await conn.execute(`UPDATE acct_chit_groups SET run_for = 'HOLDER' WHERE legal_business_id = ? AND id = ?`, [actor.legal_business_id, ins.insertId]);
    }
    const each = rupeesText((g.value as bigint) / BigInt(g.members));
    for (let m = 1; m <= g.months; m++) {
      await conn.execute(
        `INSERT INTO acct_chit_schedule (legal_business_id, group_id, month_no, not_lifted_amount, lifted_amount, payout_amount) VALUES (?, ?, ?, ?, ?, ?)`,
        [actor.legal_business_id, ins.insertId, m, each, each, rupeesText(g.value as bigint)]);
    }
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'CHIT_GROUP_CREATED', 'CHIT_GROUP', ?, ?)`,
      [actor.legal_business_id, actor.id, ins.insertId, JSON.stringify({ groupNo: no, name: g.name.trim(), value: rupeesText(g.value as bigint), members: g.members, runFor: g.runFor ?? "OWN" })]);
    return { id: ins.insertId, no };
  });
}

/** The month-by-month schedule. Only before any lift or receipt: after that the dues already worked out would change. */
export async function saveChitSchedule(pool: Pool, actor: Actor, groupId: number, rows: Array<{ month: number; notLifted: bigint | null; lifted: bigint | null; payout: bigint | null }>): Promise<void> {
  await inTx(pool, actor.legal_business_id, async (conn) => {
    const data = await lockedGroup(conn, actor.legal_business_id, groupId);
    const problem = scheduleProblem(rows, data.group.months);
    if (problem) throw new ChitStop(problem);
    if (data.group.status !== "ACTIVE") throw new ChitStop("This chitti is not running, so its schedule cannot change.");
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

/**
 * Names and phones of the tickets (1..members). A name may change any time; an empty name leaves the ticket unnamed.
 * Change (2 Jan 2027, owner 2 Jan 13:31 "Abhiram Textiles is also one member", migration 161), Ravi Shanker
 * Vidapalapati: `heldBy`, the business's own division that holds the ticket. Before: not there. Now: an active division
 * of this company, not the chit's own division and not also "mine"; it cannot change once the ticket has money
 * recorded (those payments were booked inside the books, or through a bank, by it).
 */
export async function saveChitMembers(pool: Pool, actor: Actor, groupId: number, rows: Array<{ ticketNo: number; name: string; phone: string; isOwner: boolean; heldBy?: number | null }>): Promise<void> {
  await inTx(pool, actor.legal_business_id, async (conn) => {
    const data = await lockedGroup(conn, actor.legal_business_id, groupId);
    const anyHeld = rows.some((r) => r.heldBy != null);
    if (anyHeld && !data.group.has161) throw new ChitStop(NEEDS_161);
    const [dv] = await conn.execute<Row[]>(`SELECT id FROM acct_divisions WHERE legal_business_id = ? AND status = 'ACTIVE'`, [actor.legal_business_id]);
    const activeDivisions = new Set(dv.map((d) => Number(d.id)));
    for (const r of rows) {
      const heldBy = r.heldBy ?? null;
      if (heldBy !== null) {
        if (!activeDivisions.has(heldBy)) throw new ChitStop(`Ticket ${r.ticketNo}: that division cannot be used.`);
        if (heldBy === data.group.divisionId) throw new ChitStop(`Ticket ${r.ticketNo}: the chit's own division cannot hold a ticket; choose another division.`);
        if (r.isOwner) throw new ChitStop(`Ticket ${r.ticketNo}: a ticket is either yours or held by a division, not both.`);
        if (!r.name.trim()) throw new ChitStop(`Ticket ${r.ticketNo}: type the name (for example the division's name).`);
      }
      const before = data.members.find((m) => m.ticketNo === r.ticketNo);
      if (before && data.group.has161 && (before.heldByDivisionId ?? null) !== heldBy && hasMoney(data, before)) {
        throw new ChitStop(`Ticket ${r.ticketNo} has money recorded; which division holds it cannot change now.`);
      }
    }
    for (const r of rows) {
      if (!Number.isInteger(r.ticketNo) || r.ticketNo < 1 || r.ticketNo > data.group.members) throw new ChitStop(`Ticket ${r.ticketNo} is not part of this group.`);
      const name = r.name.trim().replace(/\s+/g, " ").slice(0, 120);
      const phone = r.phone.replace(/[^\d+]/g, "").slice(0, 20) || null;
      const existing = data.members.find((m) => m.ticketNo === r.ticketNo);
      if (!name) {
        if (existing && hasMoney(data, existing)) {
          throw new ChitStop(`Ticket ${r.ticketNo} has money recorded; its name cannot be removed.`);
        }
        if (existing) await conn.execute(`DELETE FROM acct_chit_members WHERE legal_business_id = ? AND id = ?`, [actor.legal_business_id, existing.id]);
        continue;
      }
      let id = existing?.id ?? 0;
      if (existing) {
        await conn.execute(`UPDATE acct_chit_members SET member_name = ?, phone = ?, is_owner = ? WHERE legal_business_id = ? AND id = ?`,
          [name, phone, r.isOwner ? 1 : 0, actor.legal_business_id, existing.id]);
      } else {
        const [ins] = await conn.execute<ResultSetHeader>(`INSERT INTO acct_chit_members (legal_business_id, group_id, ticket_no, member_name, phone, is_owner, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [actor.legal_business_id, groupId, r.ticketNo, name, phone, r.isOwner ? 1 : 0, actor.id]);
        id = ins.insertId;
      }
      if (data.group.has161) {
        await conn.execute(`UPDATE acct_chit_members SET held_by_division_id = ? WHERE legal_business_id = ? AND id = ?`, [r.heldBy ?? null, actor.legal_business_id, id]);
      }
    }
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'CHIT_MEMBERS_SAVED', 'CHIT_GROUP', ?, ?)`,
      [actor.legal_business_id, actor.id, groupId, JSON.stringify(rows.map((r) => [r.ticketNo, r.name.trim(), r.isOwner, r.heldBy ?? null]))]);
  });
}

// -------------------------------------------------------------------------------- money: where it moved

/** Where money moved. OWN_DIVISION (2 Jan 2027, 161): inside the books, `id` is the division that holds the ticket. */
export type MoneyPlace = { kind: "BANK" | "CASH" | "OWN_DIVISION"; id: number };
const METHODS = new Set(["CASH", "UPI", "BANK_TRANSFER", "CHEQUE"]);
/** The method saved for money that moves only inside the books (a ticket held by our own division). */
export const IN_BOOKS = "IN_BOOKS";

/** A ticket has money recorded: it lifted, or a payment of it is recorded. */
function hasMoney(data: { receipts: Array<{ memberId: number; status: string }> }, m: ChitTicket): boolean {
  return m.liftedMonth !== null || data.receipts.some((x) => x.memberId === m.id && x.status === "RECORDED");
}

/**
 * A ticket held by one of our divisions pays and receives only inside the books (no bank, no drawer); any other ticket
 * never does (2 Jan 2027, migration 161). Checked under the lock, whatever the screen sent.
 */
function ownTicketProblem(member: ChitMember, place: MoneyPlace, method: string): string | null {
  if (member.heldByDivisionId !== null) {
    if (place.kind !== "OWN_DIVISION" || place.id !== member.heldByDivisionId || method !== IN_BOOKS) {
      return `${member.name} is held by our own division: its money moves inside the books, not through a bank or drawer.`;
    }
    return null;
  }
  if (place.kind === "OWN_DIVISION" || method === IN_BOOKS) return "Only a ticket held by our own division moves money inside the books.";
  return null;
}

/** A business bank that can send or receive, or an active cash drawer; the method must fit it. */
async function checkPlace(conn: PoolConnection, businessId: number, place: MoneyPlace, method: string): Promise<void> {
  if (place.kind === "OWN_DIVISION") return; // checked by ownTicketProblem against the ticket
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

/** `feePct` (2 Jan 2027, 161): a group run for the chit holder: the month's fee in hundredths of a percent of the chit value. */
export type LiftInput = { groupId: number; month: number; memberId: number; date: string; place: MoneyPlace; method: string; reference: string; opKey: string | null; feePct?: number | null };

/**
 * Compares a lift found under the form's reference with what this form asks for.
 * Change (2 Jan 2027, 161): the month's fee too, when the form carries one (worked out from the group's chit value),
 * so a second press with another percentage is never taken as the same lift.
 */
export async function compareLift(conn: Pick<Pool, "execute"> | PoolConnection, businessId: number, used: UsedOperation, l: LiftInput) {
  const fields: Parameters<typeof checkSavedRecord>[4] = {
    group_id: field.id(l.groupId), month_no: field.id(l.month), member_id: field.id(l.memberId), lift_date: field.date(l.date),
    paid_from: field.text(l.place.kind), payment_method: field.text(l.method),
    bank_account_id: field.id(l.place.kind === "BANK" ? l.place.id : null, l.place.kind === "BANK"), cash_account_id: field.id(l.place.kind === "CASH" ? l.place.id : null, l.place.kind === "CASH"),
    status: field.text("RECORDED"),
  };
  if (l.feePct != null) {
    const [g] = await (conn as PoolConnection).execute<Row[]>(`SELECT chit_value FROM acct_chit_groups WHERE legal_business_id = ? AND id = ?`, [businessId, l.groupId]);
    if (g.length === 1) fields.fee_amount = field.money(feeFor(toPaise(String(g[0].chit_value)), l.feePct));
  }
  return checkSavedRecord(conn as PoolConnection, "acct_chit_lifts", businessId, used.recordId, fields,
    { label: `Lift ${used.recordNo ?? ""}`.trim(), type: "CHIT_LIFT", usedType: used.recordType,
      words: { group_id: "group", month_no: "month", member_id: "member", lift_date: "date", paid_from: "paid from", payment_method: "how", bank_account_id: "bank", cash_account_id: "cash drawer", status: "status", fee_amount: "fee" } });
}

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
    if (group.status !== "ACTIVE") throw new ChitStop(group.status === "CANCELLED" ? "This chitti is cancelled." : "This chit group is closed.");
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
    // 2 Jan 2027 (161): run for the chit holder: the month's fee is typed each month; only it is income.
    let split: { fee: bigint; holder: bigint } | null = null;
    if (group.runFor === "HOLDER") {
      if (l.feePct == null) throw new ChitStop("Type this month's fee percentage (0 if none).");
      const s = holderSplit(money.income, feeFor(group.value, l.feePct));
      if (typeof s === "string") throw new ChitStop(s);
      split = s;
    } else if (l.feePct != null) throw new ChitStop("This chit's leftover is the business's income; it takes no fee.");
    const ownProblem = ownTicketProblem(lifter, l.place, l.method);
    if (ownProblem) throw new ChitStop(ownProblem);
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
    if (split) {
      const signed = (v: bigint) => (v < 0n ? "-" : "") + rupeesText(v < 0n ? -v : v);
      await conn.execute(`UPDATE acct_chit_lifts SET fee_amount = ?, holder_amount = ? WHERE legal_business_id = ? AND id = ?`,
        [rupeesText(split.fee), signed(split.holder), actor.legal_business_id, ins.insertId]);
    }
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'CHIT_LIFTED', 'CHIT_GROUP', ?, ?)`,
      [actor.legal_business_id, actor.id, l.groupId, JSON.stringify({ liftNo, month: l.month, member: lifter.name, payout: rupeesText(money.payout), setOff: rupeesText(money.setOff), paid: rupeesText(money.paid), dues: rupeesText(money.dues),
        ...(split ? { feePct: l.feePct, fee: rupeesText(split.fee), forHolder: split.holder.toString() } : {}), ...(l.place.kind === "OWN_DIVISION" ? { insideBooks: l.place.id } : {}) })]);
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
    if (data.group.status !== "ACTIVE") throw new ChitStop(data.group.status === "CANCELLED" ? "This chitti is cancelled." : "This chit group is closed.");
    const member = data.members.find((m) => m.id === r.memberId && m.status === "ACTIVE");
    if (!member) throw new ChitStop("Choose a member of this group.");
    if (!Number.isInteger(r.month) || r.month < 1 || r.month > data.group.months) throw new ChitStop(`Choose a month from 1 to ${data.group.months}.`);
    if (r.date < monthStart(data.group.startMonth, 1)) throw new ChitStop("The date is before the chit started.");
    const owed = stillDue(data, r.memberId, r.month);
    if (!owed) throw new ChitStop("The schedule is not complete.");
    const problem = receiptProblem(r.amount, owed.due, owed.paid);
    if (problem) throw new ChitStop(problem);
    const ownProblem = ownTicketProblem(member, r.place, r.method);
    if (ownProblem) throw new ChitStop(ownProblem);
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
    /*
     * Change (2 Jan 2027, migration 162), Ravi Shanker Vidapalapati. Before: any recorded payment could be cancelled.
     * Now: not in a cancelled chitti (its money was settled by refunds), and not when the member would then have been
     * given back more than they paid in (cancel the refund first). Why: money returned must match money received.
     */
    const data = await lockedGroup(conn, actor.legal_business_id, groupId);
    if (data.group.status === "CANCELLED") throw new ChitStop("This chitti is cancelled; its payments stay as they are.");
    const rec = data.receipts.find((x) => x.id === receiptId);
    if (rec && netPaid(rec.memberId, data.receipts.filter((x) => x.id !== receiptId), data.refunds) < 0n) {
      throw new ChitStop("Money was already returned to this member for this payment. Cancel that refund first.");
    }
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
    // 2 Jan 2027 (161): the chit holder must not end up paid more than is held for them.
    // Change (2 Jan 2027, owner 19:33): expenses come out of the holder's money too. Refused only when money was
    // transferred that would then not be covered (an expense alone may leave the holder owing; that is not a transfer).
    const after = holderBalance(live.filter((x) => x.id !== liftId), data.transfers, data.expenses);
    if (after.transferred > 0n && after.left < 0n) throw new ChitStop("More has been transferred to the chit holder than would be held without this lift. Cancel a transfer first.");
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

// -------------------------------------------------------------------------------- transfers to the chit holder
/**
 * Author: Ravi Shanker Vidapalapati
 * Created (2 Jan 2027, owner 2 Jan 13:31 "we will transfer to that member", migration 161): money handed over to the
 * chit holder from what is held for them. Never more than is still held (worked out under the company lock, so two
 * presses or two people cannot both take the last of it). A cash transfer must be in the drawer on every day from its
 * date to today. Cancelling reverses its entry in the same transaction.
 */
export type HolderPaymentInput = { groupId: number; date: string; amount: bigint | null; place: MoneyPlace; method: string; reference: string; opKey: string | null };

export const compareHolderPayment = (conn: Pick<Pool, "execute"> | PoolConnection, businessId: number, used: UsedOperation, h: HolderPaymentInput) =>
  checkSavedRecord(conn as PoolConnection, "acct_chit_holder_payments", businessId, used.recordId, {
    group_id: field.id(h.groupId), payment_date: field.date(h.date), amount: field.money(h.amount), paid_from: field.text(h.place.kind), payment_method: field.text(h.method),
    bank_account_id: field.id(h.place.kind === "BANK" ? h.place.id : null, h.place.kind === "BANK"), cash_account_id: field.id(h.place.kind === "CASH" ? h.place.id : null, h.place.kind === "CASH"),
    status: field.text("RECORDED"),
  }, { label: `Transfer ${used.recordNo ?? ""}`.trim(), type: "CHIT_HOLDER_PAYMENT", usedType: used.recordType,
    words: { group_id: "group", payment_date: "date", amount: "amount", paid_from: "paid from", payment_method: "how", bank_account_id: "bank", cash_account_id: "cash drawer", status: "status" } });

export async function recordChitHolderPayment(pool: Pool, actor: Actor, h: HolderPaymentInput): Promise<SaveOutcome> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(h.date) || h.date > isoToday()) throw new ChitStop("Check the date (not after today).");
  if (h.place.kind === "OWN_DIVISION") throw new ChitStop("Choose the bank or cash drawer the money is paid from.");
  return inTx(pool, actor.legal_business_id, async (conn) => {
    let used: UsedOperation | null;
    try { used = await claimRequiredOperation(conn, actor.legal_business_id, h.opKey, actor.id); }
    catch (e) { if (e instanceof ReferenceRequired) throw new ChitStop(REOPEN_FORM); throw e; }
    if (used) {
      const v = await compareHolderPayment(conn, actor.legal_business_id, used, h);
      if (!v.ok) throw new ChitStop(`This form was saved before${used.recordNo ? ` as ${used.recordNo}` : ""}, but that transfer now differs (${v.reason}). Nothing was saved again.`);
      return { state: "already", id: used.recordId as number, no: used.recordNo ?? "" };
    }
    const data = await lockedGroup(conn, actor.legal_business_id, h.groupId);
    if (!data.group.has161) throw new ChitStop(NEEDS_161);
    if (data.group.runFor !== "HOLDER") throw new ChitStop("This chit is not run for a chit holder.");
    if (h.date < monthStart(data.group.startMonth, 1)) throw new ChitStop("The date is before the chit started.");
    const bal = holderBalance(data.lifts, data.transfers, data.expenses);
    const problem = holderTransferProblem(h.amount, bal.left);
    if (problem) throw new ChitStop(problem);
    await checkPlace(conn, actor.legal_business_id, h.place, h.method);
    if (h.place.kind === "CASH") {
      const cashProblem = await drawerCashOutProblem(conn, { businessId: actor.legal_business_id, cashAccountId: h.place.id, date: h.date, amountPaise: h.amount as bigint });
      if (cashProblem) throw new ChitStop(cashProblem);
    }
    const no = await nextCode(conn, { table: "acct_chit_holder_payments", column: "payment_no", prefix: "CHH-", width: 4, where: "legal_business_id = ?", params: [actor.legal_business_id] });
    const [ins] = await conn.execute<ResultSetHeader>(
      `INSERT INTO acct_chit_holder_payments (legal_business_id, group_id, payment_no, payment_date, amount, payment_method, paid_from, bank_account_id, cash_account_id, reference, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [actor.legal_business_id, h.groupId, no, h.date, rupeesText(h.amount as bigint), h.method, h.place.kind,
        h.place.kind === "BANK" ? h.place.id : null, h.place.kind === "CASH" ? h.place.id : null, h.reference.slice(0, 60) || null, actor.id]);
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'CHIT_HOLDER_PAID', 'CHIT_GROUP', ?, ?)`,
      [actor.legal_business_id, actor.id, h.groupId, JSON.stringify({ paymentNo: no, amount: rupeesText(h.amount as bigint), heldBefore: bal.left.toString() })]);
    await recordOperation(conn, actor.legal_business_id, h.opKey, { type: "CHIT_HOLDER_PAYMENT", id: ins.insertId, no, link: `/chits/${h.groupId}?tab=holder` });
    return { state: "saved", id: ins.insertId, no };
  });
}

/** Cancels a transfer to the chit holder; its entry is reversed on its own date in the same transaction. */
export async function cancelChitHolderPayment(pool: Pool, actor: Actor, groupId: number, paymentId: number, reason: string): Promise<string> {
  if (!reason.trim()) throw new ChitStop("Say why it is cancelled.");
  return inTx(pool, actor.legal_business_id, async (conn) => {
    const [r] = await conn.execute<Row[]>(`SELECT payment_no, status FROM acct_chit_holder_payments WHERE legal_business_id = ? AND group_id = ? AND id = ? FOR UPDATE`, [actor.legal_business_id, groupId, paymentId]);
    if (r.length !== 1) throw new ChitStop("That transfer was not found.");
    if (String(r[0].status) !== "RECORDED") throw new ChitStop("That transfer is already cancelled.");
    const rev = await autoReverseForEdit(conn, { businessId: actor.legal_business_id, userId: actor.id, sourceType: "CHIT_HOLDER_PAYMENT", sourceId: paymentId, reason: `Cancelled: ${reason.trim().slice(0, 200)}` });
    if (!rev.ok) throw new ChitStop(rev.reason === "period-closed" ? "Its month is closed in the books; reopen the month first. Nothing changed." : "Its entry in the books could not be reversed. Nothing changed.");
    await conn.execute(`UPDATE acct_chit_holder_payments SET status = 'CANCELLED', cancel_reason = ? WHERE legal_business_id = ? AND id = ?`, [reason.trim().slice(0, 300), actor.legal_business_id, paymentId]);
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'CHIT_HOLDER_PAYMENT_CANCELLED', 'CHIT_GROUP', ?, ?)`,
      [actor.legal_business_id, actor.id, groupId, JSON.stringify({ paymentNo: String(r[0].payment_no), reason: reason.trim().slice(0, 300), reversed: rev.reversed })]);
    return String(r[0].payment_no);
  });
}

// -------------------------------------------------------------------------------- member details, refunds, cancel
/**
 * Author: Ravi Shanker Vidapalapati
 * Created (2 Jan 2027, owner 2 Jan 18:02, migration 162).
 * - Member details: emergency phone, address, the last 4 digits of the Aadhaar number (never the full number) and the
 *   PAN (encrypted with the app's key; an empty PAN box keeps the saved one, "remove" clears it). All optional.
 * - Money returned: only before the first lift, never more than the member paid in (worked out under the company lock,
 *   so two presses or two people cannot both return the same money); cash must be in the drawer from its date to today;
 *   our own division's ticket is returned inside the books. Cancelling one reverses its entry.
 * - Cancel a chitti: only before any lift and once every member's money is returned; saved with the reason.
 */
export const PAN_PURPOSE = "chit-member-pan";

export async function saveChitMemberDetails(pool: Pool, actor: Actor, groupId: number, memberId: number,
  typed: { emergencyPhone: string; address: string; aadhaar: string; pan: string; removePan: boolean }): Promise<void> {
  await inTx(pool, actor.legal_business_id, async (conn) => {
    const data = await lockedGroup(conn, actor.legal_business_id, groupId);
    if (!data.group.has162) throw new ChitStop(NEEDS_162);
    const m = data.members.find((x) => x.id === memberId);
    if (!m) throw new ChitStop("That member was not found in this chitti.");
    const d = cleanMemberDetails(typed, m.ticketNo);
    if (typeof d === "string") throw new ChitStop(d);
    let sealed: Buffer | null | undefined; // undefined: keep what is saved
    if (typed.removePan) sealed = null;
    else if (d.pan) {
      try { sealed = sealSecret(d.pan, PAN_PURPOSE); }
      catch { throw new ChitStop("The PAN cannot be saved: the server's encryption key is not set. The other details were not saved either."); }
    }
    await conn.execute(`UPDATE acct_chit_members SET emergency_phone = ?, address = ?, aadhaar_last4 = ? WHERE legal_business_id = ? AND id = ?`,
      [d.emergencyPhone, d.address, d.aadhaarLast4, actor.legal_business_id, memberId]);
    if (sealed !== undefined) {
      await conn.execute(`UPDATE acct_chit_members SET pan_sealed = ?, pan_hint = ? WHERE legal_business_id = ? AND id = ?`,
        [sealed, sealed && d.pan ? panHint(d.pan) : null, actor.legal_business_id, memberId]);
    }
    // History without the PAN or Aadhaar digits themselves.
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'CHIT_MEMBER_DETAILS', 'CHIT_GROUP', ?, ?)`,
      [actor.legal_business_id, actor.id, groupId, JSON.stringify({ ticket: m.ticketNo, emergencyPhone: !!d.emergencyPhone, address: !!d.address, aadhaar: !!d.aadhaarLast4, pan: typed.removePan ? "removed" : d.pan ? "changed" : "kept" })]);
  });
}

export type RefundInput = { groupId: number; memberId: number; date: string; amount: bigint | null; place: MoneyPlace; method: string; reference: string; opKey: string | null };

export const compareRefund = (conn: Pick<Pool, "execute"> | PoolConnection, businessId: number, used: UsedOperation, r: RefundInput) =>
  checkSavedRecord(conn as PoolConnection, "acct_chit_refunds", businessId, used.recordId, {
    group_id: field.id(r.groupId), member_id: field.id(r.memberId), refund_date: field.date(r.date), amount: field.money(r.amount),
    paid_from: field.text(r.place.kind), payment_method: field.text(r.method),
    bank_account_id: field.id(r.place.kind === "BANK" ? r.place.id : null, r.place.kind === "BANK"), cash_account_id: field.id(r.place.kind === "CASH" ? r.place.id : null, r.place.kind === "CASH"),
    status: field.text("RECORDED"),
  }, { label: `Refund ${used.recordNo ?? ""}`.trim(), type: "CHIT_REFUND", usedType: used.recordType,
    words: { group_id: "group", member_id: "member", refund_date: "date", amount: "amount", paid_from: "paid from", payment_method: "how", bank_account_id: "bank", cash_account_id: "cash drawer", status: "status" } });

export async function recordChitRefund(pool: Pool, actor: Actor, r: RefundInput): Promise<SaveOutcome> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date) || r.date > isoToday()) throw new ChitStop("Check the date (not after today).");
  return inTx(pool, actor.legal_business_id, async (conn) => {
    let used: UsedOperation | null;
    try { used = await claimRequiredOperation(conn, actor.legal_business_id, r.opKey, actor.id); }
    catch (e) { if (e instanceof ReferenceRequired) throw new ChitStop(REOPEN_FORM); throw e; }
    if (used) {
      const v = await compareRefund(conn, actor.legal_business_id, used, r);
      if (!v.ok) throw new ChitStop(`This form was saved before${used.recordNo ? ` as ${used.recordNo}` : ""}, but that refund now differs (${v.reason}). Nothing was saved again.`);
      return { state: "already", id: used.recordId as number, no: used.recordNo ?? "" };
    }
    const data = await lockedGroup(conn, actor.legal_business_id, r.groupId);
    if (!data.group.has162) throw new ChitStop(NEEDS_162);
    if (data.group.status !== "ACTIVE") throw new ChitStop("This chitti is not running.");
    const member = data.members.find((m) => m.id === r.memberId);
    if (!member) throw new ChitStop("Choose a member of this chitti.");
    const paidIn = netPaid(member.id, data.receipts, data.refunds);
    const problem = refundProblem(r.amount, paidIn, data.lifts.some((l) => l.status === "RECORDED"));
    if (problem) throw new ChitStop(problem);
    const firstPaid = data.receipts.filter((x) => x.status === "RECORDED" && x.memberId === member.id).map((x) => x.date).sort()[0];
    if (firstPaid && r.date < firstPaid) throw new ChitStop(`The date is before this member's first payment (${firstPaid}).`);
    const ownProblem = ownTicketProblem(member, r.place, r.method);
    if (ownProblem) throw new ChitStop(ownProblem);
    await checkPlace(conn, actor.legal_business_id, r.place, r.method);
    if (r.place.kind === "CASH") {
      const cashProblem = await drawerCashOutProblem(conn, { businessId: actor.legal_business_id, cashAccountId: r.place.id, date: r.date, amountPaise: r.amount as bigint });
      if (cashProblem) throw new ChitStop(cashProblem);
    }
    const no = await nextCode(conn, { table: "acct_chit_refunds", column: "refund_no", prefix: "CHF-", width: 4, where: "legal_business_id = ?", params: [actor.legal_business_id] });
    const [ins] = await conn.execute<ResultSetHeader>(
      `INSERT INTO acct_chit_refunds (legal_business_id, group_id, member_id, refund_no, refund_date, amount, payment_method, paid_from, bank_account_id, cash_account_id, reference, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [actor.legal_business_id, r.groupId, r.memberId, no, r.date, rupeesText(r.amount as bigint), r.method, r.place.kind,
        r.place.kind === "BANK" ? r.place.id : null, r.place.kind === "CASH" ? r.place.id : null, r.reference.slice(0, 60) || null, actor.id]);
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'CHIT_REFUNDED', 'CHIT_GROUP', ?, ?)`,
      [actor.legal_business_id, actor.id, r.groupId, JSON.stringify({ refundNo: no, member: member.name, amount: rupeesText(r.amount as bigint), paidInBefore: paidIn.toString() })]);
    await recordOperation(conn, actor.legal_business_id, r.opKey, { type: "CHIT_REFUND", id: ins.insertId, no, link: `/chits/${r.groupId}?tab=member&member=${r.memberId}` });
    return { state: "saved", id: ins.insertId, no };
  });
}

/** Cancels a refund entered by mistake (the money was not returned); its entry is reversed in the same transaction. */
export async function cancelChitRefund(pool: Pool, actor: Actor, groupId: number, refundId: number, reason: string): Promise<string> {
  if (!reason.trim()) throw new ChitStop("Say why it is cancelled.");
  return inTx(pool, actor.legal_business_id, async (conn) => {
    const data = await lockedGroup(conn, actor.legal_business_id, groupId);
    if (data.group.status === "CANCELLED") throw new ChitStop("This chitti is cancelled; its refunds stay as they are.");
    const [r] = await conn.execute<Row[]>(`SELECT refund_no, status FROM acct_chit_refunds WHERE legal_business_id = ? AND group_id = ? AND id = ? FOR UPDATE`, [actor.legal_business_id, groupId, refundId]);
    if (r.length !== 1) throw new ChitStop("That refund was not found.");
    if (String(r[0].status) !== "RECORDED") throw new ChitStop("That refund is already cancelled.");
    const rev = await autoReverseForEdit(conn, { businessId: actor.legal_business_id, userId: actor.id, sourceType: "CHIT_REFUND", sourceId: refundId, reason: `Cancelled: ${reason.trim().slice(0, 200)}` });
    if (!rev.ok) throw new ChitStop(rev.reason === "period-closed" ? "Its month is closed in the books; reopen the month first. Nothing changed." : "Its entry in the books could not be reversed. Nothing changed.");
    await conn.execute(`UPDATE acct_chit_refunds SET status = 'CANCELLED', cancel_reason = ? WHERE legal_business_id = ? AND id = ?`, [reason.trim().slice(0, 300), actor.legal_business_id, refundId]);
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'CHIT_REFUND_CANCELLED', 'CHIT_GROUP', ?, ?)`,
      [actor.legal_business_id, actor.id, groupId, JSON.stringify({ refundNo: String(r[0].refund_no), reason: reason.trim().slice(0, 300), reversed: rev.reversed })]);
    return String(r[0].refund_no);
  });
}

export async function cancelChitGroup(pool: Pool, actor: Actor, groupId: number, reason: string): Promise<void> {
  if (!reason.trim()) throw new ChitStop("Say why the chitti is cancelled.");
  await inTx(pool, actor.legal_business_id, async (conn) => {
    const data = await lockedGroup(conn, actor.legal_business_id, groupId);
    if (!data.group.has162) throw new ChitStop(NEEDS_162);
    const problem = cancelProblem({ status: data.group.status, lifts: data.lifts, members: data.members, receipts: data.receipts, refunds: data.refunds });
    if (problem) throw new ChitStop(problem);
    await conn.execute(`UPDATE acct_chit_groups SET status = 'CANCELLED', cancel_reason = ?, cancelled_by = ?, cancelled_at = NOW() WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE'`,
      [reason.trim().slice(0, 300), actor.id, actor.legal_business_id, groupId]);
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'CHIT_GROUP_CANCELLED', 'CHIT_GROUP', ?, ?)`,
      [actor.legal_business_id, actor.id, groupId, JSON.stringify({ groupNo: data.group.groupNo, reason: reason.trim().slice(0, 300), refunds: data.refunds.filter((x) => x.status === "RECORDED").length })]);
  });
}

export { paidForMonth };
