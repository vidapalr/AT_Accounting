/**
 * Author: Ravi Shanker Vidapalapati
 * Created (1 Jan 2027, owner 1 Jan 18:59 "Abhiram Chits", migration 159): reads chit groups, their schedule,
 * tickets, lifts and receipts. Only this company's rows; a person who is limited to some divisions sees only the
 * groups of those divisions. A failed read stops the page (never taken as "none"), except the tables not created yet
 * (migration 159 not run), which the page says.
 */
import type { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";

import { isMissingTable } from "@/lib/db-errors";
import { toPaise } from "@/lib/reports/money";
import type { ChitMonth, ChitTicket } from "@/lib/chit";

type Q = Pick<Pool, "execute"> | PoolConnection;
type Row = RowDataPacket & Record<string, unknown>;
const p = (v: unknown) => toPaise(v == null ? "0" : String(v));
const s = (v: unknown) => (v == null ? "" : String(v));

export const NEEDS_159 = "Chits need the database step 159_chit_funds. Paste it in the phpMyAdmin SQL tab, then reload.";

export type ChitGroup = {
  id: number; groupNo: string; name: string; divisionId: number; value: bigint; members: number; months: number;
  startMonth: string; dueDay: number; status: string; note: string | null;
};
export type ChitLift = { id: number; liftNo: string; month: number; memberId: number; date: string; payout: bigint; setOff: bigint; paid: bigint; dues: bigint; income: bigint; method: string; paidFrom: string; status: string };
export type ChitReceipt = { id: number; receiptNo: string; memberId: number; month: number; date: string; amount: bigint; method: string; paidInto: string; reference: string | null; status: string };
export type ChitMember = ChitTicket & { phone: string | null; isOwner: boolean; status: string };

const groupOf = (r: Row): ChitGroup => ({
  id: Number(r.id), groupNo: s(r.group_no), name: s(r.group_name), divisionId: Number(r.division_id), value: p(r.chit_value),
  members: Number(r.members_count), months: Number(r.months_count), startMonth: s(r.sm), dueDay: Number(r.due_day), status: s(r.status),
  note: r.note ? s(r.note) : null,
});

/** The groups this person may see (divisions = null: all). "needs-159" before the tables exist. */
export async function loadChitGroups(db: Q, businessId: number, divisions: number[] | null): Promise<Array<ChitGroup & { lifted: number; membersNamed: number }> | "needs-159"> {
  if (divisions && divisions.length === 0) return [];
  try {
    const [rows] = await db.execute<Row[]>(
      `SELECT g.*, DATE_FORMAT(g.start_month, '%Y-%m-%d') AS sm,
              (SELECT COUNT(*) FROM acct_chit_lifts l WHERE l.legal_business_id = g.legal_business_id AND l.group_id = g.id AND l.status = 'RECORDED') AS lifted,
              (SELECT COUNT(*) FROM acct_chit_members m WHERE m.legal_business_id = g.legal_business_id AND m.group_id = g.id AND m.status = 'ACTIVE') AS named
         FROM acct_chit_groups g
        WHERE g.legal_business_id = ?${divisions ? ` AND g.division_id IN (${divisions.map(() => "?").join(",")})` : ""}
        ORDER BY g.status, g.start_month DESC, g.id DESC`,
      [businessId, ...(divisions ?? [])]);
    return rows.map((r) => ({ ...groupOf(r), lifted: Number(r.lifted), membersNamed: Number(r.named) }));
  } catch (e) {
    if (isMissingTable(e)) return "needs-159";
    throw e;
  }
}

/** One group with everything the group page needs; null when it is not this company's (or not in the person's divisions). */
export async function loadChitGroup(db: Q, businessId: number, groupId: number, divisions: number[] | null) {
  const [g] = await db.execute<Row[]>(
    `SELECT *, DATE_FORMAT(start_month, '%Y-%m-%d') AS sm FROM acct_chit_groups WHERE legal_business_id = ? AND id = ?`, [businessId, groupId]);
  if (g.length !== 1) return null;
  const group = groupOf(g[0]);
  if (divisions && !divisions.includes(group.divisionId)) return null;
  const [sched] = await db.execute<Row[]>(
    `SELECT month_no, not_lifted_amount, lifted_amount, payout_amount FROM acct_chit_schedule WHERE legal_business_id = ? AND group_id = ? ORDER BY month_no`, [businessId, groupId]);
  const schedule: ChitMonth[] = sched.map((r) => ({ month: Number(r.month_no), notLifted: p(r.not_lifted_amount), lifted: p(r.lifted_amount), payout: p(r.payout_amount) }));
  const [lr] = await db.execute<Row[]>(
    `SELECT id, lift_no, month_no, member_id, DATE_FORMAT(lift_date, '%Y-%m-%d') AS d, payout_amount, set_off_amount, paid_amount, month_dues, foreman_income,
            payment_method, paid_from, status
       FROM acct_chit_lifts WHERE legal_business_id = ? AND group_id = ? ORDER BY month_no, id`, [businessId, groupId]);
  const lifts: ChitLift[] = lr.map((r) => ({
    id: Number(r.id), liftNo: s(r.lift_no), month: Number(r.month_no), memberId: Number(r.member_id), date: s(r.d), payout: p(r.payout_amount),
    setOff: p(r.set_off_amount), paid: p(r.paid_amount), dues: p(r.month_dues), income: p(r.foreman_income), method: s(r.payment_method), paidFrom: s(r.paid_from), status: s(r.status),
  }));
  const live = lifts.filter((l) => l.status === "RECORDED");
  const liftedAt = new Map(live.map((l) => [l.memberId, l.month]));
  const [mr] = await db.execute<Row[]>(
    `SELECT id, ticket_no, member_name, phone, is_owner, status FROM acct_chit_members WHERE legal_business_id = ? AND group_id = ? ORDER BY ticket_no`, [businessId, groupId]);
  const members: ChitMember[] = mr.map((r) => ({
    id: Number(r.id), ticketNo: Number(r.ticket_no), name: s(r.member_name), phone: r.phone ? s(r.phone) : null, isOwner: Number(r.is_owner) === 1,
    status: s(r.status), liftedMonth: liftedAt.get(Number(r.id)) ?? null,
  }));
  const [rr] = await db.execute<Row[]>(
    `SELECT id, receipt_no, member_id, month_no, DATE_FORMAT(receipt_date, '%Y-%m-%d') AS d, amount, payment_method, paid_into, reference, status
       FROM acct_chit_receipts WHERE legal_business_id = ? AND group_id = ? ORDER BY receipt_date, id`, [businessId, groupId]);
  const receipts: ChitReceipt[] = rr.map((r) => ({
    id: Number(r.id), receiptNo: s(r.receipt_no), memberId: Number(r.member_id), month: Number(r.month_no), date: s(r.d), amount: p(r.amount),
    method: s(r.payment_method), paidInto: s(r.paid_into), reference: r.reference ? s(r.reference) : null, status: s(r.status),
  }));
  return { group, schedule, members, lifts, receipts };
}

export type ChitGroupData = NonNullable<Awaited<ReturnType<typeof loadChitGroup>>>;

/** Paid per ticket for one month (recorded receipts only). */
export function paidForMonth(receipts: ChitReceipt[], month: number): Map<number, bigint> {
  const m = new Map<number, bigint>();
  for (const r of receipts) if (r.status === "RECORDED" && r.month === month) m.set(r.memberId, (m.get(r.memberId) ?? 0n) + r.amount);
  return m;
}
