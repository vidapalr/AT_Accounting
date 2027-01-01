/**
 * Author: Ravi Shanker Vidapalapati
 * Created (1 Jan 2027, owner 1 Jan 18:59 and 19:06, "Abhiram Chits"): the rules of a chit group run by the business.
 * Pure (no database), money in paise, so every rule is tested.
 *
 * The owner's scheme (his sheet of 1 Jan 2027): every month one member lifts. The schedule gives, for each month, what
 * a member who has NOT lifted pays ("Non Lift"), what a member who HAS lifted pays ("Lift"), and the chit value the
 * month's lifter gets. In the month a member lifts, their "Non Lift" amount for that month is kept back from the chit
 * value (their instalment, paid by set-off) and the rest is paid to them; from the next month they pay "Lift".
 * The month's dues (every ticket's amount) less the chit value is the foreman's income for the month.
 */

export type ChitMonth = { month: number; notLifted: bigint; lifted: bigint; payout: bigint };
export type ChitTicket = { id: number; ticketNo: number; name: string; liftedMonth: number | null };

/** What one ticket owes for a month: "Lift" once lifted in an earlier month, else "Non Lift" (the lift month too). */
export function ticketDue(m: ChitMonth, liftedMonth: number | null): bigint {
  return liftedMonth !== null && liftedMonth < m.month ? m.lifted : m.notLifted;
}

/** Every ticket's due for a month, given who lifted when (tickets not yet lifted are "Non Lift"). */
export function monthDues(m: ChitMonth, tickets: ChitTicket[]): bigint {
  return tickets.reduce((t, k) => t + ticketDue(m, k.liftedMonth), 0n);
}

/**
 * The money of a month's lift: the chit value, the lifter's own instalment kept back (set-off), what is paid out, the
 * month's dues and the foreman's income (dues - chit value; below zero is a loss, shown as it is).
 * `tickets` are as they stand before this lift (the lifter not yet lifted).
 */
export function liftMoney(m: ChitMonth, tickets: ChitTicket[]): { payout: bigint; setOff: bigint; paid: bigint; dues: bigint; income: bigint } {
  const dues = monthDues(m, tickets);
  const setOff = m.notLifted;
  return { payout: m.payout, setOff, paid: m.payout - setOff, dues, income: dues - m.payout };
}

/** Which month may lift next: the first month with no lift. Months lift in order, one a month. */
export function nextLiftMonth(liftedMonths: number[], months: number): number | null {
  const done = new Set(liftedMonths);
  for (let m = 1; m <= months; m++) if (!done.has(m)) return m;
  return null;
}

/** The first day of month n of a group (1 = the start month). */
export function monthStart(startMonth: string, n: number): string {
  const [y, mo] = startMonth.split("-").map(Number);
  const d = new Date(Date.UTC(y, mo - 1 + (n - 1), 1));
  return d.toISOString().slice(0, 10);
}

/** The group month a date falls in (0 before the start; above `months` after the end). */
export function monthOf(startMonth: string, date: string): number {
  const [sy, sm] = startMonth.split("-").map(Number);
  const [y, m] = date.split("-").map(Number);
  return (y - sy) * 12 + (m - sm) + 1;
}

export type GroupInput = { name: string; value: bigint | null; members: number; months: number; startMonth: string; dueDay: number };

/** Checks a new group's basics. */
export function groupProblem(g: GroupInput): string | null {
  if (!g.name.trim()) return "Type a name for the chit group.";
  if (g.value === null || g.value <= 0n) return "Type the chit value, for example 5,00,000.";
  if (!Number.isInteger(g.members) || g.members < 2 || g.members > 100) return "Members must be 2 to 100.";
  if (!Number.isInteger(g.months) || g.months < 2 || g.months > 120) return "Months must be 2 to 120.";
  if (g.months !== g.members) return "Each month one member lifts, so months and members must be the same number.";
  if (!/^\d{4}-\d{2}-01$/.test(g.startMonth)) return "Choose the first month.";
  if (!Number.isInteger(g.dueDay) || g.dueDay < 1 || g.dueDay > 28) return "The due day must be 1 to 28.";
  return null;
}

/** Checks a schedule: one row a month, amounts above zero; "Lift" not below "Non Lift". */
export function scheduleProblem(rows: Array<{ month: number; notLifted: bigint | null; lifted: bigint | null; payout: bigint | null }>, months: number): string | null {
  if (rows.length !== months) return `Fill in all ${months} months.`;
  for (const r of rows) {
    if (r.notLifted === null || r.lifted === null || r.payout === null) return `Month ${r.month}: type all three amounts as numbers.`;
    if (r.notLifted <= 0n || r.lifted <= 0n || r.payout <= 0n) return `Month ${r.month}: amounts must be above zero.`;
    if (r.notLifted > r.lifted) return `Month ${r.month}: "Non Lift" cannot be more than "Lift".`;
    if (r.notLifted > r.payout) return `Month ${r.month}: "Non Lift" cannot be more than the chit value.`;
  }
  return null;
}

/** A receipt for one ticket's month: above zero, not more than still due (no overpaying by mistake). */
export function receiptProblem(amount: bigint | null, due: bigint, paidBefore: bigint): string | null {
  if (amount === null || amount <= 0n) return "Type the amount received.";
  const left = due - paidBefore;
  if (left <= 0n) return "This member has already paid this month in full.";
  if (amount > left) return `That is more than still due for this month (₹${(Number(left) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })}).`;
  return null;
}

export type SheetRow = { ticket: ChitTicket; due: bigint; paid: bigint; setOff: bigint; balance: bigint; lifts: boolean };

/**
 * One month's sheet: every ticket's due, what it paid for the month (receipts, plus the set-off for that month's
 * lifter), and the balance. `paidBy` maps ticket id to receipts for this month.
 */
export function monthSheet(m: ChitMonth, tickets: ChitTicket[], paidBy: Map<number, bigint>, lifterId: number | null) {
  const rows: SheetRow[] = tickets.map((t) => {
    const due = ticketDue(m, t.liftedMonth);
    const lifts = lifterId === t.id;
    const setOff = lifts ? m.notLifted : 0n;
    const paid = paidBy.get(t.id) ?? 0n;
    return { ticket: t, due, paid, setOff, balance: due - paid - setOff, lifts };
  });
  const sum = (f: (r: SheetRow) => bigint) => rows.reduce((t, r) => t + f(r), 0n);
  return { rows, dues: sum((r) => r.due), paid: sum((r) => r.paid), setOff: sum((r) => r.setOff), balance: sum((r) => r.balance) };
}

/** Everything one ticket pays over the whole chit if it lifts in `liftMonth` (for the member's plan and checks). */
export function ticketTotal(schedule: ChitMonth[], liftMonth: number): { pays: bigint; gets: bigint } {
  const pays = schedule.reduce((t, m) => t + ticketDue(m, m.month > liftMonth ? liftMonth : null), 0n);
  const lift = schedule.find((m) => m.month === liftMonth);
  return { pays, gets: lift ? lift.payout : 0n };
}

// -------------------------------------------------------------------------------- WhatsApp messages (tap-to-send)
/**
 * Author: Ravi Shanker Vidapalapati
 * Created (1 Jan 2027, owner 1 Jan 19:45 "send the payment details and chit details to the customers through
 * whatsapp"): the words of a payment receipt, a member's statement and the group's schedule. Only this member's own
 * figures; never another member's name or money.
 */
const rs = (p: bigint) => `₹${(Number(p) / 100).toLocaleString("en-IN", { minimumFractionDigits: p % 100n === 0n ? 0 : 2, maximumFractionDigits: 2 })}`;
export const chitMonthLabel = (startMonth: string, n: number) =>
  new Date(`${monthStart(startMonth, n)}T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });

export function receiptMessage(p: { business: string; group: string; startMonth: string; member: string; ticketNo: number; month: number; receiptNo: string; date: string; amount: bigint; stillDue: bigint }): string {
  return [
    `${p.business}: chit payment received`,
    `${p.group}, ticket ${p.ticketNo} (${p.member})`,
    `Month ${p.month} (${chitMonthLabel(p.startMonth, p.month)}): ${rs(p.amount)} received on ${p.date}, receipt ${p.receiptNo}.`,
    p.stillDue > 0n ? `Still due for this month: ${rs(p.stillDue)}.` : "This month is fully paid. Thank you.",
  ].join("\n");
}

/** A member's statement up to `uptoMonth`: each month's due, paid and balance, what is due now, and lift status. */
export function statementMessage(p: {
  business: string; group: string; value: bigint; startMonth: string; dueDay: number; member: ChitTicket; schedule: ChitMonth[];
  paidBy: Map<number, bigint>; uptoMonth: number; liftPaid: bigint | null;
}): string {
  const lines = [`${p.business}: chit statement`, `${p.group} (chit value ${rs(p.value)}), ticket ${p.member.ticketNo} (${p.member.name})`, ""];
  let due = 0n, paid = 0n;
  for (const m of p.schedule.filter((x) => x.month <= p.uptoMonth)) {
    const d = ticketDue(m, p.member.liftedMonth);
    const setOff = p.member.liftedMonth === m.month ? m.notLifted : 0n;
    const got = (p.paidBy.get(m.month) ?? 0n) + setOff;
    due += d; paid += got;
    lines.push(`Month ${m.month} (${chitMonthLabel(p.startMonth, m.month)}): due ${rs(d)}, paid ${rs(got)}${setOff > 0n ? " (kept back at lift)" : ""}${d - got > 0n ? `, balance ${rs(d - got)}` : " ✓"}`);
  }
  lines.push("", `Total due so far ${rs(due)}, paid ${rs(paid)}${due - paid > 0n ? `, balance ${rs(due - paid)} (please pay by the ${p.dueDay}th)` : ", nothing due"}.`);
  lines.push(p.member.liftedMonth !== null
    ? `Lifted in month ${p.member.liftedMonth}${p.liftPaid !== null ? `: ${rs(p.liftPaid)} paid to you` : ""}. From the next month the instalment is the Lift amount.`
    : "Not lifted yet.");
  return lines.join("\n");
}

/** The group's schedule, and what this member pays in all and gets if they lift in each month (their plan). */
export function scheduleMessage(p: { business: string; group: string; value: bigint; startMonth: string; schedule: ChitMonth[]; ticketNo?: number }): string {
  const lines = [`${p.business}: chit schedule`, `${p.group}: chit value ${rs(p.value)}, ${p.schedule.length} months${p.ticketNo ? `, your ticket ${p.ticketNo}` : ""}`, "",
    "Month: Non Lift / Lift"];
  for (const m of p.schedule) lines.push(`${m.month} (${chitMonthLabel(p.startMonth, m.month)}): ${rs(m.notLifted)} / ${rs(m.lifted)}`);
  lines.push("", "If you lift in month N you pay in all / you get:");
  for (const m of p.schedule) {
    const t = ticketTotal(p.schedule, m.month);
    lines.push(`Month ${m.month}: pay ${rs(t.pays)}, get ${rs(t.gets)} (${rs(t.gets - m.notLifted)} in hand that month)`);
  }
  return lines.join("\n");
}
