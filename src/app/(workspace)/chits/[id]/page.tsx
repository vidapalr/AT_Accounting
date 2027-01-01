/**
 * Author: Ravi Shanker Vidapalapati
 * Created (1 Jan 2027, owner 1 Jan 18:59 and 19:06 "Abhiram Chits", migration 159): one chit group.
 * - Month (default): every ticket's due for the month (Lift or Non Lift), what it paid, the balance; take a payment;
 *   a WhatsApp reminder; record the month's lift (who lifts, paid from where) and see the foreman's income.
 * - Schedule: the month-by-month amounts from the owner's sheet (changeable until money is recorded).
 * - Members: the tickets' names and phones, and the owner's own ticket.
 * - History: every lift and payment, cancelled ones too.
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
import { cell, fieldFull as field, formGrid, muted } from "@/lib/ui/styles";
import { Badge, EmptyState, Field, Notice, PageHeader, Section, StatTile, Tabs } from "@/components/ui";
import SubmitButton from "@/components/SubmitButton";
import { isMissingTable } from "@/lib/db-errors";
import { canManageChits } from "@/lib/access";
import { visibleDivisions } from "@/lib/scope";
import { liftMoney, monthOf, monthSheet, monthStart, nextLiftMonth, receiptMessage, scheduleMessage, statementMessage, ticketDue } from "@/lib/chit";
import type { RowDataPacket } from "mysql2";
import { loadChitGroup, NEEDS_159, paidForMonth } from "@/lib/chit-data";
import {
  cancelChitLiftAction, cancelChitReceiptAction, recordChitLiftAction, recordChitReceiptAction, saveChitMembersAction, saveChitScheduleAction,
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
  const { group, schedule, members, lifts, receipts } = data;
  const today = todayInIndia();
  const live = lifts.filter((l) => l.status === "RECORDED");
  const next = nextLiftMonth(live.map((l) => l.month), group.months);
  const calendar = Math.min(Math.max(monthOf(group.startMonth, today), 1), group.months);
  const month = /^\d{1,3}$/.test(q.month ?? "") && Number(q.month) >= 1 && Number(q.month) <= group.months ? Number(q.month) : calendar;
  const tab = ["schedule", "members", "history", "member"].includes(q.tab ?? "") ? String(q.tab) : "month";
  const base = `/chits/${group.id}`;
  const active = members.filter((m) => m.status === "ACTIVE");
  const money = live.length > 0 || receipts.some((r) => r.status === "RECORDED");
  const accounts = await paymentAccounts(user.legal_business_id);
  const manages = canManageChits(user.role);
  // WhatsApp messages carry the division's name (Abhiram Chits), not the group of companies.
  const [dv] = await db.execute<RowDataPacket[]>(`SELECT name FROM acct_divisions WHERE legal_business_id = ? AND id = ?`, [user.legal_business_id, group.divisionId]);
  const business = String(dv[0]?.name ?? "");
  const paidByMonth = (memberId: number) => {
    const m = new Map<number, bigint>();
    for (const r of receipts) if (r.status === "RECORDED" && r.memberId === memberId) m.set(r.month, (m.get(r.month) ?? 0n) + r.amount);
    return m;
  };

  const accountField = (label: string) => (
    <Field label={label}><select name="account" required defaultValue="" style={field}>
      <option value="" disabled>Choose…</option>
      {accounts.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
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
        <p style={{ ...muted, marginTop: 0 }}>A name can change any time. Tick your own ticket. The first lift needs all {group.members} named.</p>
        <form action={saveChitMembersAction}>
          <input type="hidden" name="group_id" value={group.id} /><input type="hidden" name="members_count" value={group.members} />
          <div style={{ overflowX: "auto" }}><table style={{ width: "100%", borderCollapse: "collapse", minWidth: 520 }}>
            <thead><tr><th style={cell}>Ticket</th><th style={cell}>Name</th><th style={cell}>Phone</th><th style={cell}>Mine</th></tr></thead>
            <tbody>{Array.from({ length: group.members }, (_, i) => {
              const m = members.find((x) => x.ticketNo === i + 1);
              return (
                <tr key={i}>
                  <td style={cell}>{i + 1}{m?.liftedMonth ? <span style={muted}> · lifted month {m.liftedMonth}</span> : null}{m ? <div><Link href={`${base}?tab=member&member=${m.id}`}>Statement</Link></div> : null}</td>
                  <td style={cell}><input name={`name_${i + 1}`} defaultValue={m?.name ?? ""} maxLength={120} style={field} /></td>
                  <td style={cell}><input name={`phone_${i + 1}`} defaultValue={m?.phone ?? ""} inputMode="tel" maxLength={20} style={field} /></td>
                  <td style={cell}><input type="checkbox" name={`owner_${i + 1}`} value="1" defaultChecked={m?.isOwner ?? false} style={{ width: 22, height: 22 }} /></td>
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
          <pre style={{ whiteSpace: "pre-wrap", background: "#f8fafc", padding: 12, borderRadius: 8, fontSize: 14, marginTop: 12 }}>{statement}</pre>
        </Section>
      );
    }
  } else if (tab === "history") {
    const name = (id: number) => members.find((m) => m.id === id)?.name ?? "—";
    body = (
      <>
        <Section title="Lifts">
          {lifts.length === 0 ? <EmptyState>No lifts yet.</EmptyState> : (
            <table style={{ width: "100%", borderCollapse: "collapse" }}><tbody>{lifts.map((l) => (
              <tr key={l.id}><td style={cell}>{l.liftNo} · month {l.month} · {l.date}</td><td style={cell}>{name(l.memberId)}</td>
                <td style={right}>{inr(l.paid)} paid</td><td style={right}>{inr(l.income)} income</td>
                <td style={cell}>{l.status === "RECORDED" ? <Badge tone="ok">Recorded</Badge> : <Badge>Cancelled</Badge>}</td></tr>
            ))}</tbody></table>
          )}
        </Section>
        <Section title="Payments">
          {receipts.length === 0 ? <EmptyState>No payments yet.</EmptyState> : (
            <table style={{ width: "100%", borderCollapse: "collapse" }}><tbody>{receipts.map((r) => (
              <tr key={r.id}><td style={cell}>{r.receiptNo} · {r.date}</td><td style={cell}>{name(r.memberId)} · month {r.month}</td>
                <td style={right}>{inr(r.amount)}</td><td style={cell}>{r.paidInto === "CASH" ? "Cash" : "Bank"}</td>
                <td style={cell}>{r.status === "RECORDED" ? <Badge tone="ok">Recorded</Badge> : <Badge>Cancelled</Badge>}</td></tr>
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
            <StatTile label="Foreman income" value={lifted ? inr(lifted.income) : preview ? inr(preview.income) : "—"} note={lifted ? "This month" : preview ? "When the month lifts" : undefined} />
          </div>

          <Section title={`Month ${month}: who lifts`}>
            {lifted ? (
              <>
                <p style={{ margin: 0 }}><strong>{members.find((x) => x.id === lifted.memberId)?.name}</strong> lifted on {lifted.date} ({lifted.liftNo}): chit value {inr(lifted.payout)} less their own {inr(lifted.setOff)} = <strong>{inr(lifted.paid)} paid</strong> ({lifted.paidFrom === "CASH" ? "cash" : "bank"}).</p>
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
                  <p style={{ ...muted, marginTop: 0 }}>The lifter gets {inr(preview.payout)} less their own {inr(preview.setOff)} for this month = <strong>{inr(preview.paid)}</strong>. Foreman income this month: {inr(preview.income)}.</p>
                  <form action={recordChitLiftAction} style={formGrid}>
                    <input type="hidden" name="submit_token" value={randomUUID()} />
                    <input type="hidden" name="group_id" value={group.id} /><input type="hidden" name="month_no" value={month} />
                    <Field label="Who lifts"><select name="member_id" required defaultValue="" style={field}>
                      <option value="" disabled>Choose…</option>
                      {active.filter((x) => x.liftedMonth === null).map((x) => <option key={x.id} value={x.id}>{x.ticketNo}. {x.name}{x.isOwner ? " (mine)" : ""}</option>)}
                    </select></Field>
                    <Field label="Date"><input name="lift_date" type="date" required defaultValue={today} max={today} style={field} /></Field>
                    {accountField("Paid from")}
                    {methodField}
                    <Field label="Reference (optional)"><input name="reference" maxLength={60} placeholder="UTR / cheque no." style={field} /></Field>
                    <div style={{ alignSelf: "end" }}><SubmitButton label={`Pay ${inr(preview.paid)}`} question="Record this lift? The money is paid from the chosen bank or cash now." /></div>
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
                    <td style={cell}><Link href={`${base}?tab=member&member=${r.ticket.id}`}>{r.ticket.name}</Link>{t?.isOwner ? <> <Badge>Mine</Badge></> : null}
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
                            {accountField("Came into")}
                            {methodField}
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
                  <td style={right}>{inr(r.amount)}</td><td style={cell}>{r.paidInto === "CASH" ? "Cash" : "Bank"}{r.reference ? ` · ${r.reference}` : ""}</td>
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
        intro={`${group.groupNo} · chit value ${inr(group.value)} · ${group.members} members · ${group.months} months from ${monthName(group.startMonth)} · pay by the ${group.dueDay}th`} />
      {q.saved && <Notice tone="ok">{q.saved.slice(0, 300)}</Notice>}
      {q.error && <Notice tone="error">{q.error.slice(0, 300)}</Notice>}
      <Tabs base={base} current={tab} tabs={[{ key: "month", label: "Month" }, { key: "schedule", label: "Schedule" }, { key: "members", label: `Members (${active.length}/${group.members})` }, { key: "history", label: "History" }]} />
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
