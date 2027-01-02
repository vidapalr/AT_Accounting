/**
 * Author: Ravi Shanker Vidapalapati
 * Created (1 Jan 2027, owner 1 Jan 18:59 and 19:06 "Abhiram Chits", migration 159): one chit group.
 * - Month (default): every ticket's due for the month (Lift or Non Lift), what it paid, the balance; take a payment;
 *   a WhatsApp reminder; record the month's lift (who lifts, paid from where) and see the foreman's income.
 * - Schedule: the month-by-month amounts from the owner's sheet (changeable until money is recorded).
 * - Members: the tickets' names and phones, and the owner's own ticket.
 * - History: every lift and payment, cancelled ones too.
 * Change (2 Jan 2027, owner 2 Jan 13:31, migration 161), Ravi Shanker Vidapalapati:
 * - a group run for the chit holder: the lift form asks this month's fee %, shows the fee (our income) and what is held
 *   for the chit holder; a "Chit holder" tab shows held / transferred / still to transfer and records transfers;
 * - a ticket held by our own division (Abhiram Textiles): chosen on Members; its payments and lift move inside the
 *   books (no bank or drawer);
 * - Schedule: who the chit is run for (changeable until the first lift).
 * Change (2 Jan 2027, owner 2 Jan 18:02, migration 162), Ravi Shanker Vidapalapati:
 * - "Statement" tab: every money record of the chitti with its balance, totals, each member's summary, the chitti's
 *   expenses, "Spent for this chitti", print and Excel;
 * - "Cancel chitti" tab (before the first lift): money returned to each member who paid, then cancel with a reason;
 * - Member: details (emergency phone, address, Aadhaar last 4, PAN masked), money returned, print;
 * - Month: "Record lift and pay member", a WhatsApp message of the payout, and where the fee comes from.
 */
import { Suspense } from "react";
import Link from "next/link";
import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { todayInIndia } from "@/lib/format";
import { inr } from "@/lib/reports/money";
import { rupeesText } from "@/lib/sale-payments";
import { paymentAccounts } from "@/lib/payment-accounts";
import { waLink } from "@/lib/ai/dues";
import PrintButton from "@/components/PrintButton";
import { cell, fieldFull as field, formGrid, muted } from "@/lib/ui/styles";
import { Badge, EmptyState, Field, Notice, PageHeader, Section, StatTile, Tabs } from "@/components/ui";
import SubmitButton from "@/components/SubmitButton";
import { isMissingTable } from "@/lib/db-errors";
import { canManageChits } from "@/lib/access";
import { visibleDivisions } from "@/lib/scope";
import { chitStatement, netPaid, payoutMessage, holderBalance, liftMoney, monthOf, monthSheet, monthStart, nextLiftMonth, receiptMessage, scheduleMessage, statementMessage, ticketDue } from "@/lib/chit";
import type { RowDataPacket } from "mysql2";
import { loadChitGroup, NEEDS_159, paidForMonth } from "@/lib/chit-data";
import {
  cancelChitGroupAction, cancelChitRefundAction, recordChitRefundAction, saveChitMemberDetailsAction, spendForChitAction,
  cancelChitHolderPaymentAction, cancelChitLiftAction, cancelChitReceiptAction, recordChitHolderPaymentAction, recordChitLiftAction, recordChitReceiptAction,
  saveChitMembersAction, saveChitRunForAction, saveChitScheduleAction,
} from "@/lib/chit-actions";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; month?: string; member?: string; saved?: string; error?: string }> };

const right: React.CSSProperties = { ...cell, textAlign: "right", whiteSpace: "nowrap" };
const tiles: React.CSSProperties = { display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", margin: "12px 0" };
const monthName = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });
const METHODS: Array<[string, string]> = [["CASH", "Cash"], ["UPI", "UPI"], ["BANK_TRANSFER", "Bank transfer"], ["CHEQUE", "Cheque"]];

async function Content({ params, searchParams }: Props) {
  const user = await requireAccess("chits");
  const { id } = await params;
  const q = await searchParams;
  if (!/^\d{1,10}$/.test(id)) notFound();
  let data;
  // 1 Jan 2027 (owner 19:45): only groups of the person's own divisions; setting up, lifting and cancelling only for
  // owner and accountant (the actions check it again on the server).
  try { data = await loadChitGroup(db, user.legal_business_id, Number(id), visibleDivisions(user)); }
  catch (e) { if (isMissingTable(e)) return <main style={{ padding: 16 }}><Notice tone="warn">{NEEDS_159}</Notice></main>; throw e; }
  if (!data) notFound();
  const { group, schedule, members, lifts, receipts, transfers, refunds, expenses } = data;
  const cancelled = group.status === "CANCELLED";
  const holderRun = group.runFor === "HOLDER";
  const today = todayInIndia();
  const live = lifts.filter((l) => l.status === "RECORDED");
  const next = nextLiftMonth(live.map((l) => l.month), group.months);
  const calendar = Math.min(Math.max(monthOf(group.startMonth, today), 1), group.months);
  const month = /^\d{1,3}$/.test(q.month ?? "") && Number(q.month) >= 1 && Number(q.month) <= group.months ? Number(q.month) : calendar;
  const tab = ["schedule", "members", "history", "member", "statement", "cancel", ...(holderRun ? ["holder"] : [])].includes(q.tab ?? "") ? String(q.tab) : (cancelled ? "statement" : "month");
  const base = `/chits/${group.id}`;
  const active = members.filter((m) => m.status === "ACTIVE");
  const money = live.length > 0 || receipts.some((r) => r.status === "RECORDED");
  const accounts = await paymentAccounts(user.legal_business_id);
  const manages = canManageChits(user.role);
  // WhatsApp messages carry the division's name (Abhiram Chits), not the group of companies.
  const [dv] = await db.execute<RowDataPacket[]>(`SELECT name FROM acct_divisions WHERE legal_business_id = ? AND id = ?`, [user.legal_business_id, group.divisionId]);
  const business = String(dv[0]?.name ?? "");
  // 2 Jan 2027 (161): our other divisions, which may hold a ticket (Abhiram Textiles); never the chit's own division.
  const [odv] = await db.execute<RowDataPacket[]>(`SELECT id, name FROM acct_divisions WHERE legal_business_id = ? AND status = 'ACTIVE' AND id <> ? ORDER BY name`, [user.legal_business_id, group.divisionId]);
  const otherDivisions = odv.map((d) => ({ id: Number(d.id), name: String(d.name) }));
  const divisionName = (id: number | null) => (id === null ? "" : otherDivisions.find((d) => d.id === id)?.name ?? `division ${id}`);
  const whereWords = (kind: string) => (kind === "CASH" ? "Cash" : kind === "OWN_DIVISION" ? "Inside our books" : "Bank");
  const heldTickets = members.filter((m) => m.status === "ACTIVE" && m.heldByDivisionId !== null);
  const paidByMonth = (memberId: number) => {
    const m = new Map<number, bigint>();
    for (const r of receipts) if (r.status === "RECORDED" && r.memberId === memberId) m.set(r.month, (m.get(r.month) ?? 0n) + r.amount);
    return m;
  };

  const accountField = (label: string, own: Array<{ id: number; name: string }> = []) => (
    <Field label={label} hint={own.length > 0 ? "A ticket held by our own division: choose “Inside our books”." : undefined}><select name="account" required defaultValue="" style={field}>
      <option value="" disabled>Choose…</option>
      {accounts.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
      {own.map((d) => <option key={`own-${d.id}`} value={`OWN:${d.id}`}>Inside our books ({d.name}&rsquo;s ticket)</option>)}
    </select></Field>
  );
  const methodField = (
    <Field label="How"><select name="method" required defaultValue="UPI" style={field}>
      {METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select></Field>
  );

  let body: React.ReactNode = null;
  if (tab === "schedule") {
    body = (
      <Section title="Schedule">
        <p style={{ ...muted, marginTop: 0 }}>From your sheet: each month, what a member who has not lifted pays, what a member who has lifted pays, and the chit value the month&rsquo;s lifter gets. The lifter&rsquo;s own &ldquo;Non Lift&rdquo; amount for the month is kept back from the chit value.</p>
        {money && <Notice tone="info">Money is recorded, so the schedule can no longer change.</Notice>}
        {group.has161 && (
          <form action={saveChitRunForAction} style={{ ...formGrid, margin: "12px 0" }}>
            <input type="hidden" name="group_id" value={group.id} />
            <Field label="Run for" hint={live.length > 0 ? "A lift is recorded, so this can no longer change." : "For the chit holder: only your monthly fee is income; the rest is held for the chit holder."}>
              <select name="run_for" defaultValue={group.runFor} disabled={live.length > 0 || !manages} style={field}>
                <option value="OWN">Our business (the leftover is our income)</option>
                <option value="HOLDER">The chit holder (only our fee is income)</option>
              </select>
            </Field>
            {live.length === 0 && manages && <div style={{ alignSelf: "end" }}><SubmitButton label="Save" /></div>}
          </form>
        )}
        <form action={saveChitScheduleAction}>
          <input type="hidden" name="group_id" value={group.id} /><input type="hidden" name="months_count" value={group.months} />
          <div style={{ overflowX: "auto" }}><table style={{ width: "100%", borderCollapse: "collapse", minWidth: 520 }}>
            <thead><tr><th style={cell}>Month</th><th style={cell}>Non Lift (₹)</th><th style={cell}>Lift (₹)</th><th style={cell}>Chit value (₹)</th></tr></thead>
            <tbody>{schedule.map((m) => (
              <tr key={m.month}>
                <td style={cell}>{m.month} <span style={muted}>{monthName(monthStart(group.startMonth, m.month))}</span></td>
                <td style={cell}><input name={`not_lifted_${m.month}`} defaultValue={rupeesText(m.notLifted)} inputMode="decimal" disabled={money} style={field} /></td>
                <td style={cell}><input name={`lifted_${m.month}`} defaultValue={rupeesText(m.lifted)} inputMode="decimal" disabled={money} style={field} /></td>
                <td style={cell}><input name={`payout_${m.month}`} defaultValue={rupeesText(m.payout)} inputMode="decimal" disabled={money} style={field} /></td>
              </tr>
            ))}</tbody>
          </table></div>
          {!money && manages && <p><SubmitButton label="Save schedule" /></p>}
        </form>
      </Section>
    );
  } else if (tab === "members") {
    body = (
      <Section title="Members (tickets)">
        <p style={{ ...muted, marginTop: 0 }}>A name can change any time. Tick your own ticket. If one of our divisions (for example Abhiram Textiles) holds a ticket, choose it: its payments and its lift then move inside our books, not through the bank. The first lift needs all {group.members} named.</p>
        <form action={saveChitMembersAction}>
          <input type="hidden" name="group_id" value={group.id} /><input type="hidden" name="members_count" value={group.members} />
          <div style={{ overflowX: "auto" }}><table style={{ width: "100%", borderCollapse: "collapse", minWidth: 520 }}>
            <thead><tr><th style={cell}>Ticket</th><th style={cell}>Name</th><th style={cell}>Phone</th><th style={cell}>Mine</th>{group.has161 && <th style={cell}>Held by our division</th>}</tr></thead>
            <tbody>{Array.from({ length: group.members }, (_, i) => {
              const m = members.find((x) => x.ticketNo === i + 1);
              return (
                <tr key={i}>
                  <td style={cell}>{i + 1}{m?.liftedMonth ? <span style={muted}> · lifted month {m.liftedMonth}</span> : null}{m ? <div><Link href={`${base}?tab=member&member=${m.id}`}>Statement</Link></div> : null}</td>
                  <td style={cell}><input name={`name_${i + 1}`} defaultValue={m?.name ?? ""} maxLength={120} style={field} /></td>
                  <td style={cell}><input name={`phone_${i + 1}`} defaultValue={m?.phone ?? ""} inputMode="tel" maxLength={20} style={field} /></td>
                  <td style={cell}><input type="checkbox" name={`owner_${i + 1}`} value="1" defaultChecked={m?.isOwner ?? false} style={{ width: 22, height: 22 }} /></td>
                  {group.has161 && <td style={cell}><select name={`held_by_${i + 1}`} defaultValue={m?.heldByDivisionId ? String(m.heldByDivisionId) : ""} style={field}>
                    <option value="">No (an outside member)</option>
                    {otherDivisions.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select></td>}
                </tr>
              );
            })}</tbody>
          </table></div>
          {manages && <p><SubmitButton label="Save members" /></p>}
        </form>
      </Section>
    );
  } else if (tab === "member") {
    const t = members.find((x) => String(x.id) === q.member);
    if (!t || schedule.length !== group.months) body = <Notice tone="warn">Choose a member from the Members or Month tab.</Notice>;
    else {
      const paidBy = paidByMonth(t.id);
      const lift = live.find((l) => l.memberId === t.id);
      const upto = Math.max(calendar, t.liftedMonth ?? 0);
      const statement = statementMessage({ business, group: group.name, value: group.value, startMonth: group.startMonth, dueDay: group.dueDay, member: t, schedule, paidBy, uptoMonth: upto, liftPaid: lift ? lift.paid : null });
      const plan = scheduleMessage({ business, group: group.name, value: group.value, startMonth: group.startMonth, schedule, ticketNo: t.ticketNo });
      const waStatement = t.phone ? waLink(t.phone, statement) : null;
      const waPlan = t.phone ? waLink(t.phone, plan) : null;
      body = (
        <Section title={`Ticket ${t.ticketNo}: ${t.name}`} aside={<span style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          {waStatement ? <a className="btn-link" href={waStatement} target="_blank" rel="noreferrer">Send statement on WhatsApp</a> : <span style={muted}>No phone number</span>}
          {waPlan && <a className="btn-link" href={waPlan} target="_blank" rel="noreferrer">Send schedule and plan</a>}
        </span>}>
          <div style={{ overflowX: "auto" }}><table style={{ width: "100%", borderCollapse: "collapse", minWidth: 520 }}>
            <thead><tr><th style={cell}>Month</th><th style={right}>Due</th><th style={right}>Paid</th><th style={right}>Balance</th></tr></thead>
            <tbody>{schedule.filter((m) => m.month <= upto).map((m) => {
              const due = ticketDue(m, t.liftedMonth);
              const got = (paidBy.get(m.month) ?? 0n) + (t.liftedMonth === m.month ? m.notLifted : 0n);
              return <tr key={m.month}><td style={cell}>{m.month} <span style={muted}>{monthName(monthStart(group.startMonth, m.month))}{t.liftedMonth === m.month ? " · lifted" : ""}</span></td>
                <td style={right}>{inr(due)}</td><td style={right}>{inr(got)}</td><td style={right}>{due - got > 0n ? <strong>{inr(due - got)}</strong> : <Badge tone="ok">Paid</Badge>}</td></tr>;
            })}</tbody>
          </table></div>
          {refunds.filter((r) => r.memberId === t.id && r.status === "RECORDED").length > 0 && (
            <p style={{ marginTop: 12 }}><strong>Money returned:</strong> {refunds.filter((r) => r.memberId === t.id && r.status === "RECORDED").map((r) => `${inr(r.amount)} on ${r.date} (${r.refundNo})`).join(", ")}. Paid in now: {inr(netPaid(t.id, receipts, refunds))}.</p>
          )}
          <pre style={{ whiteSpace: "pre-wrap", background: "#f8fafc", padding: 12, borderRadius: 8, fontSize: 14, marginTop: 12 }}>{statement}</pre>
          <div data-no-print><PrintButton label="Print this statement" /></div>
        </Section>
      );
      // 2 Jan 2027 (162): the member's details. The PAN is never shown in full; Aadhaar is kept as its last 4 digits only.
      const details = (
        <Section title="Member details" aside={<span style={muted}>All optional</span>}>
          {!group.has162 ? <Notice tone="warn">Member details need the database step 162.</Notice> : manages ? (
            <form action={saveChitMemberDetailsAction} style={formGrid} data-no-print>
              <input type="hidden" name="group_id" value={group.id} /><input type="hidden" name="member_id" value={t.id} />
              <Field label="Phone"><input value={t.phone ?? ""} readOnly style={{ ...field, background: "#f8fafc" }} title="Change it on the Members tab" /></Field>
              <Field label="Emergency contact number"><input name="emergency_phone" inputMode="tel" maxLength={15} defaultValue={t.emergencyPhone ?? ""} style={field} /></Field>
              <Field label="Address"><input name="address" maxLength={300} defaultValue={t.address ?? ""} style={field} /></Field>
              <Field label="Aadhaar" hint="Only the last 4 digits are kept."><input name="aadhaar" inputMode="numeric" maxLength={14} defaultValue={t.aadhaarLast4 ?? ""} placeholder="12 digits or last 4" style={field} /></Field>
              <Field label="PAN" hint={t.panHint ? `Saved: ${t.panHint}. Leave empty to keep it.` : "Saved encrypted; lists show XXXXX1234X."}><input name="pan" maxLength={10} placeholder={t.panHint ?? "ABCDE1234F"} style={{ ...field, textTransform: "uppercase" }} autoComplete="off" /></Field>
              {t.panHint && <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" name="remove_pan" value="1" /> Remove the saved PAN</label>}
              <div style={{ alignSelf: "end" }}><SubmitButton label="Save details" /></div>
            </form>
          ) : (
            <p style={{ margin: 0 }}>Emergency: {t.emergencyPhone ?? "—"} · Address: {t.address ?? "—"} · Aadhaar: {t.aadhaarLast4 ? `XXXX XXXX ${t.aadhaarLast4}` : "—"} · PAN: {t.panHint ?? "—"}</p>
          )}
        </Section>
      );
      body = <>{body}{details}</>;
    }
  } else if (tab === "history") {
    const name = (id: number) => members.find((m) => m.id === id)?.name ?? "—";
    body = (
      <>
        <Section title="Lifts">
          {lifts.length === 0 ? <EmptyState>No lifts yet.</EmptyState> : (
            <table style={{ width: "100%", borderCollapse: "collapse" }}><tbody>{lifts.map((l) => (
              <tr key={l.id}><td style={cell}>{l.liftNo} · month {l.month} · {l.date}</td><td style={cell}>{name(l.memberId)}</td>
                <td style={right}>{inr(l.paid)} {l.paidFrom === "OWN_DIVISION" ? "inside our books" : "paid"}</td>
                <td style={right}>{l.fee !== null ? <>{inr(l.fee)} fee<div style={muted}>{inr(l.holder ?? 0n)} for the chit holder</div></> : <>{inr(l.income)} income</>}</td>
                <td style={cell}>{l.status === "RECORDED" ? <Badge tone="ok">Recorded</Badge> : <Badge>Cancelled</Badge>}</td></tr>
            ))}</tbody></table>
          )}
        </Section>
        <Section title="Payments">
          {receipts.length === 0 ? <EmptyState>No payments yet.</EmptyState> : (
            <table style={{ width: "100%", borderCollapse: "collapse" }}><tbody>{receipts.map((r) => (
              <tr key={r.id}><td style={cell}>{r.receiptNo} · {r.date}</td><td style={cell}>{name(r.memberId)} · month {r.month}</td>
                <td style={right}>{inr(r.amount)}</td><td style={cell}>{whereWords(r.paidInto)}</td>
                <td style={cell}>{r.status === "RECORDED" ? <Badge tone="ok">Recorded</Badge> : <Badge>Cancelled</Badge>}</td></tr>
            ))}</tbody></table>
          )}
        </Section>
        {holderRun && (
          <Section title="Transfers to the chit holder">
            {transfers.length === 0 ? <EmptyState>No transfers yet.</EmptyState> : (
              <table style={{ width: "100%", borderCollapse: "collapse" }}><tbody>{transfers.map((t) => (
                <tr key={t.id}><td style={cell}>{t.paymentNo} · {t.date}</td><td style={right}>{inr(t.amount)}</td><td style={cell}>{whereWords(t.paidFrom)}</td>
                  <td style={cell}>{t.status === "RECORDED" ? <Badge tone="ok">Recorded</Badge> : <Badge>Cancelled</Badge>}</td></tr>
              ))}</tbody></table>
            )}
          </Section>
        )}
      </>
    );
  } else if (tab === "statement") {
    const st = chitStatement(data);
    const liveExpenses = expenses.filter((e) => e.status !== "CANCELLED" && e.status !== "REJECTED");
    const spent = liveExpenses.reduce((t, e) => t + e.amount, 0n);
    body = (
      <>
        <div style={tiles}>
          <StatTile label="Money in" value={inr(st.totals.moneyIn)} note="Members' payments" />
          <StatTile label="Money out" value={inr(st.totals.moneyOut)} note="Lifts, transfers, money returned" />
          <StatTile label="With the chitti now" value={inr(st.totals.balance)} />
          {holderRun ? <StatTile label="Your fees" value={inr(st.totals.fees)} note={`Held for the chit holder ${inr(st.totals.held)}`} /> : <StatTile label="Foreman income" value={inr(st.totals.income)} />}
          <StatTile label="Expenses" value={inr(spent)} note={holderRun ? "Paid from the chit holder's money" : "The business's spending"} />
        </div>
        <p data-no-print style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
          <PrintButton label="Print statement" />
          <a className="btn-link" href={`/api/chits/${group.id}/statement`}>Download Excel</a>
          {!cancelled && <form action={spendForChitAction} style={{ display: "inline" }}><input type="hidden" name="group_id" value={group.id} /><button type="submit" className="btn-link btn-link-primary">Spent for this chitti</button></form>}
        </p>
        <Section title="Every money record">
          {st.rows.length === 0 ? <EmptyState>No money recorded yet.</EmptyState> : (
            <div style={{ overflowX: "auto" }}><table style={{ width: "100%", borderCollapse: "collapse", minWidth: 820 }}>
              <thead><tr><th style={cell}>Date</th><th style={cell}>What</th><th style={cell}>Member</th><th style={right}>Month</th><th style={right}>In</th><th style={right}>Out</th><th style={right}>{holderRun ? "Fee / holder" : ""}</th><th style={right}>Balance</th></tr></thead>
              <tbody>
                {st.rows.map((r, i) => (
                  <tr key={i}><td style={cell}>{r.date}</td><td style={cell}>{r.what}</td><td style={cell}>{r.member ?? "—"}</td><td style={right}>{r.month ?? ""}</td>
                    <td style={right}>{r.moneyIn ? inr(r.moneyIn) : ""}</td><td style={right}>{r.moneyOut ? inr(r.moneyOut) : ""}</td>
                    <td style={right}>{r.fee !== null ? `${inr(r.fee)} / ${inr(r.held ?? 0n)}` : ""}</td><td style={right}>{inr(r.balance)}</td></tr>
                ))}
                <tr><td style={cell} colSpan={4}><strong>Total</strong></td><td style={{ ...right, fontWeight: 700 }}>{inr(st.totals.moneyIn)}</td><td style={{ ...right, fontWeight: 700 }}>{inr(st.totals.moneyOut)}</td><td style={right} /><td style={{ ...right, fontWeight: 700 }}>{inr(st.totals.balance)}</td></tr>
              </tbody>
            </table></div>
          )}
        </Section>
        <Section title="Each member">
          <div style={{ overflowX: "auto" }}><table style={{ width: "100%", borderCollapse: "collapse", minWidth: 560 }}>
            <thead><tr><th style={cell}>Member</th><th style={right}>Paid in</th><th style={right}>Lifted</th><th style={right}>Received</th></tr></thead>
            <tbody>{st.perMember.map((m) => (
              <tr key={m.memberId}><td style={cell}><Link href={`${base}?tab=member&member=${m.memberId}`}>{m.name}</Link></td><td style={right}>{inr(m.paid)}</td>
                <td style={right}>{m.liftedMonth ? `Month ${m.liftedMonth}` : "—"}</td><td style={right}>{m.received ? inr(m.received) : "—"}</td></tr>
            ))}</tbody>
          </table></div>
        </Section>
        <Section title="Expenses for this chitti">
          {!group.has162 ? <Notice tone="warn">Expenses for a chitti need the database step 162.</Notice> : liveExpenses.length === 0 ? <EmptyState>No expenses recorded for this chitti. Use &ldquo;Spent for this chitti&rdquo; above.</EmptyState> : (
            <table style={{ width: "100%", borderCollapse: "collapse" }}><tbody>{liveExpenses.map((e) => (
              <tr key={e.id}><td style={cell}>{e.date}</td><td style={cell}>{e.expenseNo}</td><td style={cell}>{e.category}: {e.description}</td><td style={right}>{inr(e.amount)}</td><td style={cell}>{e.status === "CONFIRMED" ? <Badge tone="ok">Saved</Badge> : <Badge>{e.status.toLowerCase()}</Badge>}</td></tr>
            ))}</tbody></table>
          )}
          <p style={muted}>{holderRun
            ? "This chitti is run for the chit holder, so its expenses come out of the money held for the chit holder (see the Chit holder tab); they do not reduce your fee income."
            : "Expenses are the business's spending in the chit division, so they reduce your foreman income; they are not taken from the members' money."}</p>
        </Section>
      </>
    );
  } else if (tab === "cancel") {
    const paidIn = members.map((m) => ({ m, left: netPaid(m.id, receipts, refunds) })).filter((x) => x.left !== 0n);
    const liveRefunds = refunds.filter((r) => r.status === "RECORDED");
    body = cancelled ? <Notice tone="info">This chitti is cancelled{group.cancelReason ? `: ${group.cancelReason}` : ""}.</Notice>
      : !group.has162 ? <Notice tone="warn">Cancelling needs the database step 162.</Notice>
      : !manages ? <Notice tone="info">Only the owner or the accountant can cancel a chitti.</Notice>
      : live.length > 0 ? <Notice tone="info">A lift is recorded, so this chitti cannot be cancelled. If the lift was a mistake, cancel it on the Month tab first.</Notice> : (
      <>
        <p style={{ marginTop: 0 }}>To cancel a chitti that did not start: first return the money each member paid (or cancel a payment entered by mistake on the Month tab), then cancel the chitti with the reason.</p>
        <Section title="1. Return the money">
          {paidIn.length === 0 ? <EmptyState>Nobody has money paid in. You can cancel below.</EmptyState> : paidIn.map(({ m, left }) => (
            <form key={m.id} action={recordChitRefundAction} style={{ ...formGrid, borderBottom: "1px solid #e2e8f0", paddingBottom: 12, marginBottom: 12 }}>
              <input type="hidden" name="submit_token" value={randomUUID()} />
              <input type="hidden" name="group_id" value={group.id} /><input type="hidden" name="member_id" value={m.id} />
              <Field label={`${m.ticketNo}. ${m.name}`}><input name="amount" required inputMode="decimal" defaultValue={rupeesText(left)} style={field} /></Field>
              <Field label="Date"><input name="refund_date" type="date" required defaultValue={today} max={today} style={field} /></Field>
              {m.heldByDivisionId ? (
                <><input type="hidden" name="account" value={`OWN:${m.heldByDivisionId}`} /><p style={{ ...muted, margin: 0, alignSelf: "end" }}>Returned inside our books to {divisionName(m.heldByDivisionId)}.</p></>
              ) : <>{accountField("Paid back from")}{methodField}</>}
              <div style={{ alignSelf: "end" }}><SubmitButton label="Save money returned" question={`Record ${m.name}'s money as returned? It leaves the chosen bank or cash.`} /></div>
            </form>
          ))}
        </Section>
        {liveRefunds.length > 0 && (
          <Section title="Money returned">
            <table style={{ width: "100%", borderCollapse: "collapse" }}><tbody>{liveRefunds.map((r) => (
              <tr key={r.id}><td style={cell}>{r.refundNo} · {r.date}</td><td style={cell}>{members.find((x) => x.id === r.memberId)?.name}</td><td style={right}>{inr(r.amount)}</td><td style={cell}>{whereWords(r.paidFrom)}</td>
                <td style={cell}><details><summary style={{ cursor: "pointer" }}>Cancel</summary>
                  <form action={cancelChitRefundAction} style={{ display: "grid", gap: 8, marginTop: 8 }}>
                    <input type="hidden" name="group_id" value={group.id} /><input type="hidden" name="refund_id" value={r.id} />
                    <Field label="Why (the money was not given back)"><input name="reason" required maxLength={300} style={field} /></Field>
                    <SubmitButton label="Cancel refund" question="Cancel this refund? Its entry is reversed in the books." />
                  </form></details></td></tr>
            ))}</tbody></table>
          </Section>
        )}
        <Section title="2. Cancel the chitti">
          {paidIn.length > 0 ? <p style={muted}>Return the money above first.</p> : (
            <form action={cancelChitGroupAction} style={formGrid}>
              <input type="hidden" name="group_id" value={group.id} />
              <Field label="Why is it cancelled?"><input name="reason" required maxLength={300} placeholder="e.g. not enough members joined" style={field} /></Field>
              <div style={{ alignSelf: "end" }}><SubmitButton label="Cancel this chitti" question="Cancel this chitti for good? No more payments or lifts can be recorded in it." /></div>
            </form>
          )}
        </Section>
      </>
    );
  } else if (tab === "holder") {
    const bal = holderBalance(lifts, transfers, expenses);
    const liveTransfers = transfers.filter((t) => t.status === "RECORDED");
    const fees = live.reduce((t, l) => t + (l.fee ?? 0n), 0n);
    body = (
      <>
        <div style={tiles}>
          <StatTile label="Held for the chit holder" value={inr(bal.held)} note="Leftover of the months lifted, less your fee" />
          <StatTile label="Chitti expenses" value={inr(bal.charged)} note="Taken from the chit holder's money" />
          <StatTile label="Transferred" value={inr(bal.transferred)} />
          <StatTile label="Still to transfer" value={inr(bal.left)} note={bal.left < 0n ? "The chit holder owes this back from the next leftover" : undefined} />
          <StatTile label="Your fee so far" value={inr(fees)} note="Your income from this chit" />
        </div>
        <Section title="Month by month">
          {live.length === 0 ? <EmptyState>No month has lifted yet.</EmptyState> : (
            <div style={{ overflowX: "auto" }}><table style={{ width: "100%", borderCollapse: "collapse", minWidth: 520 }}>
              <thead><tr><th style={cell}>Month</th><th style={right}>Leftover</th><th style={right}>Your fee</th><th style={right}>For the chit holder</th></tr></thead>
              <tbody>{live.map((l) => (
                <tr key={l.id}><td style={cell}>{l.month} <span style={muted}>{l.liftNo}</span></td><td style={right}>{inr(l.income)}</td>
                  <td style={right}>{l.fee === null ? "—" : inr(l.fee)}</td><td style={right}>{l.holder === null ? "—" : inr(l.holder)}</td></tr>
              ))}</tbody>
            </table></div>
          )}
        </Section>
        {manages && bal.left > 0n && (
          <Section title="Transfer to the chit holder">
            <form action={recordChitHolderPaymentAction} style={formGrid}>
              <input type="hidden" name="submit_token" value={randomUUID()} />
              <input type="hidden" name="group_id" value={group.id} />
              <Field label="Amount (₹)"><input name="amount" required inputMode="decimal" defaultValue={rupeesText(bal.left)} style={field} /></Field>
              <Field label="Date"><input name="payment_date" type="date" required defaultValue={today} max={today} style={field} /></Field>
              {accountField("Paid from")}
              {methodField}
              <Field label="Reference (optional)"><input name="reference" maxLength={60} placeholder="UTR / cheque no." style={field} /></Field>
              <div style={{ alignSelf: "end" }}><SubmitButton label="Save transfer" question="Record this transfer to the chit holder? The money leaves the chosen bank or cash." /></div>
            </form>
          </Section>
        )}
        <Section title="Transfers">
          {liveTransfers.length === 0 ? <EmptyState>No transfers yet.</EmptyState> : (
            <table style={{ width: "100%", borderCollapse: "collapse" }}><tbody>{liveTransfers.map((t) => (
              <tr key={t.id}>
                <td style={cell}>{t.paymentNo} · {t.date}</td><td style={right}>{inr(t.amount)}</td><td style={cell}>{whereWords(t.paidFrom)}{t.reference ? ` · ${t.reference}` : ""}</td>
                <td style={cell}>{manages && <details><summary style={{ cursor: "pointer" }}>Cancel</summary>
                  <form action={cancelChitHolderPaymentAction} style={{ display: "grid", gap: 8, marginTop: 8 }}>
                    <input type="hidden" name="group_id" value={group.id} /><input type="hidden" name="payment_id" value={t.id} />
                    <Field label="Why"><input name="reason" required maxLength={300} style={field} /></Field>
                    <SubmitButton label="Cancel transfer" question="Cancel this transfer? Its entry is reversed in the books." />
                  </form></details>}</td>
              </tr>
            ))}</tbody></table>
          )}
        </Section>
      </>
    );
  } else {
    const m = schedule.find((x) => x.month === month);
    const lifted = live.find((l) => l.month === month);
    if (!m || schedule.length !== group.months) {
      body = <Notice tone="warn">The schedule is not complete. <Link href={`${base}?tab=schedule`}>Enter the schedule</Link>.</Notice>;
    } else {
      const sheet = monthSheet(m, active, paidForMonth(receipts, month), lifted?.memberId ?? null);
      const preview = !lifted && next === month ? liftMoney(m, active) : null;
      const monthReceipts = receipts.filter((r) => r.month === month && r.status === "RECORDED");
      body = (
        <>
          <p style={{ margin: "8px 0" }}>
            {schedule.map((x) => (
              <Link key={x.month} href={`${base}?month=${x.month}`} style={{ display: "inline-block", padding: "6px 10px", marginRight: 6, marginBottom: 6, borderRadius: 6,
                border: "1px solid #cbd5e1", background: x.month === month ? "#0f766e" : "#fff", color: x.month === month ? "#fff" : "#0f172a", textDecoration: "none" }}>
                {x.month}{live.some((l) => l.month === x.month) ? " ✓" : ""}
              </Link>
            ))}
          </p>
          <div style={tiles}>
            <StatTile label={`Month ${month} dues`} value={inr(sheet.dues)} note={monthName(monthStart(group.startMonth, month))} />
            <StatTile label="Collected" value={inr(sheet.paid + sheet.setOff)} note={sheet.setOff > 0n ? `Includes the lifter's ${inr(sheet.setOff)} kept back` : undefined} />
            <StatTile label="Still to collect" value={inr(sheet.balance)} />
            {holderRun
              ? <StatTile label="Leftover (fee + chit holder)" value={lifted ? inr(lifted.income) : preview ? inr(preview.income) : "—"} note={lifted && lifted.fee !== null ? `Your fee ${inr(lifted.fee)}, chit holder ${inr(lifted.holder ?? 0n)}` : preview ? "When the month lifts" : undefined} />
              : <StatTile label="Foreman income" value={lifted ? inr(lifted.income) : preview ? inr(preview.income) : "—"} note={lifted ? "This month" : preview ? "When the month lifts" : undefined} />}
          </div>

          <Section title={`Month ${month}: who lifts`}>
            {lifted ? (
              <>
                <p style={{ margin: 0 }}><strong>{members.find((x) => x.id === lifted.memberId)?.name}</strong> lifted on {lifted.date} ({lifted.liftNo}): chit value {inr(lifted.payout)} less their own {inr(lifted.setOff)} = <strong>{inr(lifted.paid)} {lifted.paidFrom === "OWN_DIVISION" ? "received inside our books" : "paid"}</strong> ({whereWords(lifted.paidFrom).toLowerCase()}).
                  {lifted.fee !== null && <> Your fee {inr(lifted.fee)}; held for the chit holder {inr(lifted.holder ?? 0n)}.</>}</p>
                {(() => {
                  const who = members.find((x) => x.id === lifted.memberId);
                  if (!who?.phone) return null;
                  const msg = payoutMessage({ business, group: group.name, startMonth: group.startMonth, member: who.name, ticketNo: who.ticketNo, month, liftNo: lifted.liftNo, date: lifted.date, payout: lifted.payout, setOff: lifted.setOff, paid: lifted.paid, how: whereWords(lifted.paidFrom).toLowerCase() });
                  const link = waLink(who.phone, msg);
                  return link ? <p style={{ margin: "8px 0 0" }}><a className="btn-link" href={link} target="_blank" rel="noreferrer">Send payout details on WhatsApp</a></p> : null;
                })()}
                {manages && !live.some((l) => l.month > month) && (
                  <details style={{ marginTop: 8 }}><summary style={{ cursor: "pointer" }}>Cancel this lift</summary>
                    <form action={cancelChitLiftAction} style={{ ...formGrid, marginTop: 8 }}>
                      <input type="hidden" name="group_id" value={group.id} /><input type="hidden" name="month_no" value={month} /><input type="hidden" name="lift_id" value={lifted.id} />
                      <Field label="Why"><input name="reason" required maxLength={300} style={field} /></Field>
                      <div style={{ alignSelf: "end" }}><SubmitButton label="Cancel lift" question="Cancel this lift? Its payout entry is reversed in the books." /></div>
                    </form>
                  </details>
                )}
              </>
            ) : next === month && preview && !manages ? <p style={muted}>Not lifted yet. The owner records who lifts.</p>
            : next === month && preview ? (
              active.length !== group.members ? <Notice tone="warn">Name all {group.members} tickets first (<Link href={`${base}?tab=members`}>Members</Link>).</Notice> : (
                <>
                  <p style={{ ...muted, marginTop: 0 }}>The lifter gets {inr(preview.payout)} less their own {inr(preview.setOff)} for this month = <strong>{inr(preview.paid)}</strong>. {holderRun
                    ? <>Leftover this month: {inr(preview.income)}. Your fee is the percentage of the chit value ({inr(group.value)}) you type; the rest is held for the chit holder.</>
                    : <>Foreman income this month: {inr(preview.income)} (the whole leftover is your income). To take a percentage fee instead and keep the rest for the chit holder, set &ldquo;Run for&rdquo; to the chit holder on the <Link href={`${base}?tab=schedule`}>Schedule</Link> tab before the first lift.</>}</p>
                  <form action={recordChitLiftAction} style={formGrid}>
                    <input type="hidden" name="submit_token" value={randomUUID()} />
                    <input type="hidden" name="group_id" value={group.id} /><input type="hidden" name="month_no" value={month} />
                    <Field label="Who lifts"><select name="member_id" required defaultValue="" style={field}>
                      <option value="" disabled>Choose…</option>
                      {active.filter((x) => x.liftedMonth === null).map((x) => <option key={x.id} value={x.id}>{x.ticketNo}. {x.name}{x.isOwner ? " (mine)" : ""}</option>)}
                    </select></Field>
                    <Field label="Date"><input name="lift_date" type="date" required defaultValue={today} max={today} style={field} /></Field>
                    {holderRun && <Field label="Your fee this month (%)" hint={`Of the chit value ${inr(group.value)}; 0 if none.`}><input name="fee_pct" required inputMode="decimal" placeholder="e.g. 1" style={field} /></Field>}
                    {accountField("Paid from", heldTickets.filter((x) => x.liftedMonth === null).map((x) => ({ id: x.heldByDivisionId as number, name: divisionName(x.heldByDivisionId) })))}
                    {methodField}
                    <Field label="Reference (optional)"><input name="reference" maxLength={60} placeholder="UTR / cheque no." style={field} /></Field>
                    <div style={{ alignSelf: "end" }}><SubmitButton label={`Record lift and pay member ${inr(preview.paid)}`} question="Record this lift? The money is paid to the member from the chosen bank or cash now." /></div>
                  </form>
                </>
              )
            ) : next !== null && next < month ? <p style={muted}>Month {next} lifts first.</p> : <p style={muted}>Every month has lifted.</p>}
          </Section>

          <Section title={`Month ${month}: members`}>
            <div style={{ overflowX: "auto" }}><table style={{ width: "100%", borderCollapse: "collapse", minWidth: 640 }}>
              <thead><tr><th style={cell}>Ticket</th><th style={cell}>Member</th><th style={right}>Due</th><th style={right}>Paid</th><th style={right}>Balance</th><th style={cell}></th></tr></thead>
              <tbody>{sheet.rows.map((r) => {
                const t = members.find((x) => x.id === r.ticket.id);
                const remind = r.balance > 0n && t?.phone ? waLink(t.phone, `Dear ${r.ticket.name}, your chit instalment for ${group.name}, month ${month} (${monthName(monthStart(group.startMonth, month))}) is ${inr(r.balance)}, due by the ${group.dueDay}th. Thank you.`) : null;
                return (
                  <tr key={r.ticket.id}>
                    <td style={cell}>{r.ticket.ticketNo}</td>
                    <td style={cell}><Link href={`${base}?tab=member&member=${r.ticket.id}`}>{r.ticket.name}</Link>{t?.isOwner ? <> <Badge>Mine</Badge></> : null}{t?.heldByDivisionId ? <> <Badge>{divisionName(t.heldByDivisionId)}</Badge></> : null}
                      <div style={muted}>{r.lifts ? "Lifts this month" : r.ticket.liftedMonth !== null && r.ticket.liftedMonth < month ? `Lifted in month ${r.ticket.liftedMonth}: pays Lift` : "Not lifted: pays Non Lift"}</div></td>
                    <td style={right}>{inr(r.due)}</td>
                    <td style={right}>{inr(r.paid + r.setOff)}{r.setOff > 0n ? <div style={muted}>kept back</div> : null}</td>
                    <td style={right}>{r.balance > 0n ? <strong>{inr(r.balance)}</strong> : <Badge tone="ok">Paid</Badge>}</td>
                    <td style={cell}>
                      {r.balance > 0n && (
                        <details><summary style={{ cursor: "pointer" }}>Take payment</summary>
                          <form action={recordChitReceiptAction} style={{ display: "grid", gap: 8, marginTop: 8, minWidth: 220 }}>
                            <input type="hidden" name="submit_token" value={randomUUID()} />
                            <input type="hidden" name="group_id" value={group.id} /><input type="hidden" name="month_no" value={month} /><input type="hidden" name="member_id" value={r.ticket.id} />
                            <Field label="Amount (₹)"><input name="amount" required inputMode="decimal" defaultValue={rupeesText(r.balance)} style={field} /></Field>
                            <Field label="Date"><input name="receipt_date" type="date" required defaultValue={today} max={today} style={field} /></Field>
                            {t?.heldByDivisionId ? (
                              <>
                                <input type="hidden" name="account" value={`OWN:${t.heldByDivisionId}`} />
                                <p style={{ ...muted, margin: 0 }}>Paid inside our books by {divisionName(t.heldByDivisionId)}: no bank or cash moves.</p>
                              </>
                            ) : <>{accountField("Came into")}{methodField}</>}
                            <Field label="Reference (optional)"><input name="reference" maxLength={60} style={field} /></Field>
                            <SubmitButton label="Save payment" />
                          </form>
                        </details>
                      )}
                      {remind && <a href={remind} target="_blank" rel="noreferrer" style={{ fontSize: 14 }}>WhatsApp reminder</a>}
                    </td>
                  </tr>
                );
              })}
              <tr><td style={cell} /><td style={{ ...cell, fontWeight: 700 }}>Total</td><td style={{ ...right, fontWeight: 700 }}>{inr(sheet.dues)}</td><td style={{ ...right, fontWeight: 700 }}>{inr(sheet.paid + sheet.setOff)}</td><td style={{ ...right, fontWeight: 700 }}>{inr(sheet.balance)}</td><td style={cell} /></tr>
              </tbody>
            </table></div>
          </Section>

          {monthReceipts.length > 0 && (
            <Section title={`Month ${month}: payments taken`}>
              <table style={{ width: "100%", borderCollapse: "collapse" }}><tbody>{monthReceipts.map((r) => (
                <tr key={r.id}>
                  <td style={cell}>{r.receiptNo} · {r.date}</td><td style={cell}>{members.find((x) => x.id === r.memberId)?.name}</td>
                  <td style={right}>{inr(r.amount)}</td><td style={cell}>{whereWords(r.paidInto)}{r.reference ? ` · ${r.reference}` : ""}</td>
                  <td style={cell}>{(() => {
                    const t = members.find((x) => x.id === r.memberId);
                    const row = sheet.rows.find((x) => x.ticket.id === r.memberId);
                    const link = t?.phone ? waLink(t.phone, receiptMessage({ business, group: group.name, startMonth: group.startMonth, member: t.name, ticketNo: t.ticketNo, month, receiptNo: r.receiptNo, date: r.date, amount: r.amount, stillDue: row && row.balance > 0n ? row.balance : 0n })) : null;
                    return link ? <a href={link} target="_blank" rel="noreferrer">WhatsApp receipt</a> : null;
                  })()}</td>
                  <td style={cell}>{manages && <details><summary style={{ cursor: "pointer" }}>Cancel</summary>
                    <form action={cancelChitReceiptAction} style={{ display: "grid", gap: 8, marginTop: 8 }}>
                      <input type="hidden" name="group_id" value={group.id} /><input type="hidden" name="month_no" value={month} /><input type="hidden" name="receipt_id" value={r.id} />
                      <Field label="Why"><input name="reason" required maxLength={300} style={field} /></Field>
                      <SubmitButton label="Cancel payment" question="Cancel this payment? Its entry is reversed in the books." />
                    </form></details>}</td>
                </tr>
              ))}</tbody></table>
            </Section>
          )}
        </>
      );
    }
  }

  return (
    <main style={{ padding: 16, maxWidth: 1100 }}>
      <PageHeader title={group.name} back={{ href: "/chits", label: "Chit groups" }}
        intro={`${group.groupNo} · chit value ${inr(group.value)} · ${group.members} members · ${group.months} months from ${monthName(group.startMonth)} · pay by the ${group.dueDay}th${holderRun ? " · run for the chit holder" : ""}`} />
      {cancelled && <Notice tone="warn">This chitti is cancelled{group.cancelReason ? `: ${group.cancelReason}` : ""}. Its records stay for reference.</Notice>}
      {q.saved && <Notice tone="ok">{q.saved.slice(0, 300)}</Notice>}
      {q.error && <Notice tone="error">{q.error.slice(0, 300)}</Notice>}
      <Tabs base={base} current={tab} tabs={[{ key: "month", label: "Month" }, { key: "schedule", label: "Schedule" }, { key: "members", label: `Members (${active.length}/${group.members})` }, { key: "history", label: "History" }, { key: "statement", label: "Statement" }, ...(holderRun ? [{ key: "holder", label: "Chit holder" }] : []),
        ...(manages && !cancelled && live.length === 0 ? [{ key: "cancel", label: "Cancel chitti" }] : [])]} />
      {body}
    </main>
  );
}

export default function ChitGroupPage(props: Props) {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <Content {...props} />
    </Suspense>
  );
}
