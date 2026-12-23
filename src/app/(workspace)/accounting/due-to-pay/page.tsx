/**
 * Author: Ravi Shanker Vidapalapati
 * Created (22 Dec 2026, tracker 1.71, owner 22 Dec 19:44): Due to pay. Payments planned for a later day (a confirmed
 * expense, or a supplier's bills), soonest first, overdue on top. A plan moves no money: on the day, Pay opens the
 * normal payment screen already filled in, which checks everything again and marks the plan paid with the payment.
 */
import Link from "next/link";
import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";

import ConfirmButton from "@/components/ConfirmButton";
import SubmitButton from "@/components/SubmitButton";
import { Badge, EmptyState, Field, Notice, PageHeader, Section, StatTile, Tabs } from "@/components/ui";
import { canAccess, canOpenPath } from "@/lib/access";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { dmy, inrPaise, todayInIndia } from "@/lib/format";
import { DUE_WORDS, addDays, dueState, type ScheduleKind } from "@/lib/scheduled-payment-rules";
import { loadSchedules, scheduleChoices, type ScheduleRow, type ScheduleUser } from "@/lib/scheduled-payments";
import { cancelScheduleAction, changeScheduleAction, createScheduleAction, planRemainderAction, reopenScheduleAction } from "@/lib/scheduled-payment-actions";
import { cellTopCompact as cell, fieldFull as field, formGrid, muted } from "@/lib/ui/styles";

type Props = { searchParams: Promise<{ show?: string; add?: string; target?: string; edit?: string; saved?: string; error?: string; id?: string }> };

const PAGE = "/accounting/due-to-pay";
const SOURCE_WORDS: Record<string, string> = { BUSINESS_BANK: "Bank", BUSINESS_CASH: "Cash drawer", OWNER_PERSONAL: "Your own pocket" };
const METHOD_WORDS: Record<string, string> = { CASH: "Cash", UPI: "UPI", BANK_TRANSFER: "Bank transfer", CHEQUE: "Cheque", CARD: "Card", OTHER: "Other" };
const SAVED: Record<string, string> = {
  planned: "Planned. Nothing is paid yet: on the day, press Pay.",
  already: "This form was already saved; the same plan is shown. Nothing was added.",
  changed: "Changed.",
  cancelled: "Cancelled. Nothing was paid.",
  reopened: "Put back to To pay: its earlier payment is no longer recorded.",
  rest: "The rest is planned as a new payment below. Nothing is paid yet.",
};
const right: React.CSSProperties = { ...cell, textAlign: "right", whiteSpace: "nowrap" };
const rupeeText = (p: bigint) => `${p / 100n}${p % 100n ? `.${String(p % 100n).padStart(2, "0")}` : ""}`;

/** Where Pay goes: the normal payment screen for this expense or supplier, filled from the plan. */
function payLink(r: ScheduleRow): string {
  return r.kind === "EXPENSE" ? `/accounting/expenses/${r.targetId}?scheduled=${r.id}` : `/accounting/pay-supplier?supplier=${r.targetId}&scheduled=${r.id}`;
}

function PlanFields({ r, banks, drawers, today }: { r?: ScheduleRow; banks: Array<{ id: number; name: string }>; drawers: Array<{ id: number; name: string }>; today: string }) {
  const account = r?.bankAccountId ? `BANK:${r.bankAccountId}` : r?.cashAccountId ? `CASH:${r.cashAccountId}` : "";
  return (
    <div style={formGrid}>
      <Field label="Amount (₹)"><input name="amount" inputMode="decimal" required defaultValue={r ? rupeeText(r.amount) : ""} style={field} /></Field>
      <Field label="Pay on" hint="Today or a later day"><input type="date" name="due_date" required min={today} max={addDays(today, 366)} defaultValue={r?.dueDate ?? addDays(today, 1)} style={field} /></Field>
      <Field label="From">
        <select name="payment_source" required defaultValue={r?.source ?? "BUSINESS_BANK"} style={field}>
          {Object.entries(SOURCE_WORDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </Field>
      <Field label="Bank or cash drawer" hint="Leave empty for your own pocket">
        <select name="account" defaultValue={account} style={field}>
          <option value="">None (your own pocket)</option>
          {banks.map((b) => <option key={`b${b.id}`} value={`BANK:${b.id}`}>Bank: {b.name}</option>)}
          {drawers.map((c) => <option key={`c${c.id}`} value={`CASH:${c.id}`}>Cash: {c.name}</option>)}
        </select>
      </Field>
      <Field label="How">
        <select name="payment_method" defaultValue={r?.method ?? "BANK_TRANSFER"} style={field}>
          {Object.entries(METHOD_WORDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </Field>
      <Field label="Note (optional)"><input name="note" maxLength={300} defaultValue={r?.note ?? ""} style={field} /></Field>
    </div>
  );
}

export default async function DueToPayPage({ searchParams }: Props) {
  const who = await requireUser();
  if (!canOpenPath(who, PAGE)) redirect("/");
  const user = who as ScheduleUser;
  const q = await searchParams;
  const today = todayInIndia();
  const kinds: ScheduleKind[] = [];
  if (canAccess(who, "expenses")) kinds.push("EXPENSE");
  if (canAccess(who, "purchases")) kinds.push("SUPPLIER");
  const canPlan = (k: ScheduleKind) => canAccess(who, k === "EXPENSE" ? "expenses" : "purchases", "EDIT");
  const show = q.show === "done" ? "done" : "due";
  const rows = await loadSchedules(db, user, show, kinds);
  const due = show === "due" && rows !== "needs-151" ? rows.filter((r) => r.status === "SCHEDULED") : [];
  const add: ScheduleKind | null = q.add === "SUPPLIER" && canPlan("SUPPLIER") ? "SUPPLIER" : q.add === "EXPENSE" && canPlan("EXPENSE") ? "EXPENSE" : null;
  const found = q.edit && rows !== "needs-151" ? await loadSchedules(db, user, "due", kinds.filter(canPlan), Number(q.edit)) : [];
  const editing = Array.isArray(found) ? found[0] : undefined;
  const choices = add || editing ? await scheduleChoices(db, user, add ? [add] : []) : null;
  const total = (f: (r: ScheduleRow) => boolean) => due.filter(f).reduce((t, r) => t + r.amount, 0n);

  return (
    <main style={{ display: "grid", gap: 16 }}>
      <PageHeader title="Due to pay" intro="Payments planned for a later day. Nothing is paid until you press Pay on the day: the payment screen then checks the money in the drawer or bank, and the bill, again." />
      {rows === "needs-151" && <Notice tone="warn">Due to pay needs the new database step <strong>151_scheduled_payments</strong>. Paste it in the phpMyAdmin SQL tab, then reload.</Notice>}
      {q.saved && SAVED[q.saved] && <Notice tone="ok">{SAVED[q.saved]}</Notice>}
      {q.error && <Notice tone="error">{q.error.slice(0, 400)}</Notice>}

      {rows !== "needs-151" && (
        <>
          {show === "due" && due.length > 0 && (
            <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" }}>
              <StatTile label="Overdue" value={inrPaise(total((r) => r.dueDate < today))} />
              <StatTile label="Due today" value={inrPaise(total((r) => r.dueDate === today))} />
              <StatTile label="Next 7 days" value={inrPaise(total((r) => r.dueDate > today && r.dueDate <= addDays(today, 7)))} />
              <StatTile label="All planned" value={inrPaise(total(() => true))} />
            </div>
          )}
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            {canPlan("EXPENSE") && <Link className="btn-link btn-link-primary" href={`${PAGE}?add=EXPENSE`}>Plan an expense payment</Link>}
            {canPlan("SUPPLIER") && <Link className="btn-link btn-link-primary" href={`${PAGE}?add=SUPPLIER`}>Plan a supplier payment</Link>}
          </div>

          {add && choices && (
            <Section title={add === "EXPENSE" ? "Plan an expense payment" : "Plan a supplier payment"}>
              <form action={createScheduleAction} style={{ display: "grid", gap: 12 }}>
                <input type="hidden" name="submit_token" value={randomUUID()} />
                <input type="hidden" name="kind" value={add} />
                {add === "EXPENSE" ? (
                  choices.expenses.length === 0 ? <EmptyState>No confirmed expense has anything left to pay.</EmptyState> : (
                    <Field label="Expense">
                      <select name="target_id" required defaultValue={q.target ?? ""} style={field}>
                        <option value="">Choose the expense</option>
                        {choices.expenses.map((e) => <option key={e.id} value={e.id}>{e.label} — owed {inrPaise(e.open)}</option>)}
                      </select>
                    </Field>
                  )
                ) : (
                  <Field label="Supplier" hint="Paid against their oldest open bills in this division, as on Pay a supplier">
                    <select name="target_id" required defaultValue={q.target ?? ""} style={field}>
                      <option value="">Choose the supplier</option>
                      {choices.suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  </Field>
                )}
                <PlanFields banks={choices.banks} drawers={choices.drawers} today={today} />
                <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
                  <SubmitButton label="Save the plan" /><Link href={PAGE}>Close</Link>
                </div>
              </form>
            </Section>
          )}

          {editing && choices && (
            <Section title={`Change: ${editing.targetName || "payment"} on ${dmy(editing.dueDate)}`}>
              <form action={changeScheduleAction} style={{ display: "grid", gap: 12 }}>
                <input type="hidden" name="id" value={editing.id} />
                <input type="hidden" name="version" value={editing.version} />
                <PlanFields r={editing} banks={choices.banks} drawers={choices.drawers} today={today} />
                <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
                  <SubmitButton label="Save changes" /><Link href={PAGE}>Close</Link>
                </div>
              </form>
            </Section>
          )}

          <Tabs base={PAGE} current={show} tabs={[{ key: "due", label: "To pay", count: show === "due" ? due.length : undefined }, { key: "done", label: "Paid and cancelled" }]} />
          {rows.length === 0 ? (
            <EmptyState>{show === "due" ? "Nothing planned. Use the buttons above to plan a payment for a later day." : "No paid or cancelled plans yet."}</EmptyState>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 760 }}>
                <thead><tr>
                  <th style={cell}>{show === "due" ? "Pay on" : "Planned for"}</th><th style={cell}>To</th><th style={cell}>For</th>
                  <th style={right}>Amount</th><th style={cell}>From</th><th style={cell}>{show === "due" ? "" : "What happened"}</th>
                </tr></thead>
                <tbody>
                  {rows.map((r) => {
                    const state = dueState(r.dueDate, today);
                    return (
                      <tr key={r.id}>
                        <td style={cell}>{dmy(r.dueDate)}{show === "due" && <div><Badge tone={state === "overdue" ? "bad" : state === "today" ? "wait" : "plain"}>{DUE_WORDS[state]}</Badge></div>}</td>
                        <td style={cell}>{r.targetName || "—"}<div style={muted}>{r.kind === "EXPENSE" ? "Expense" : "Supplier bills"}</div></td>
                        <td style={cell}>{r.detail || "—"}{r.note ? <div style={muted}>{r.note}</div> : null}
                          {/* Review D33-06 (23 Dec 2026): part paid another way, or its payment gone. */}
                          {r.status === "SCHEDULED" && r.owedNow !== null && r.owedNow < r.amount && <div style={{ color: "#92400e" }}>Owed now {inrPaise(r.owedNow > 0n ? r.owedNow : 0n)}: part was paid another way. Change or cancel this plan.</div>}
                          {r.paymentState === "GONE" && <div style={{ color: "#b91c1c" }}>It was paid{r.paidOn ? ` on ${dmy(r.paidOn)}` : ""}, but that payment is no longer recorded.</div>}
                          {/* Review D34 on D33-06: what the payment covers, by state. */}
                          {r.paymentState === "PARTLY" && <div style={{ color: "#b91c1c" }}>Paid{r.paidOn ? ` on ${dmy(r.paidOn)}` : ""}: {inrPaise(r.settled)} checked{r.awaiting > 0n ? `, ${inrPaise(r.awaiting)} waiting for its check` : ""}; {inrPaise(r.outstanding)} of the plan is not covered (a part was cancelled).</div>}
                          {r.remainderOf !== null && <div style={muted}>The rest of an earlier plan.</div>}
                        </td>
                        <td style={right}>{inrPaise(r.amount)}</td>
                        <td style={cell}>{SOURCE_WORDS[r.source] ?? r.source}{r.accountName ? `: ${r.accountName}` : ""}<div style={muted}>{METHOD_WORDS[r.method] ?? r.method}</div></td>
                        <td style={cell}>
                          {show === "due" && r.paymentState === "PARTLY" ? (
                            canPlan(r.kind) ? (
                              <form action={planRemainderAction} style={{ display: "grid", gap: 6 }}>
                                <input type="hidden" name="submit_token" value={randomUUID()} />
                                <input type="hidden" name="id" value={r.id} /><input type="hidden" name="version" value={r.version} />
                                <input type="date" name="due_date" required min={today} max={addDays(today, 366)} defaultValue={addDays(today, 1)} style={{ ...field, maxWidth: 170 }} />
                                <SubmitButton label={`Plan the remaining ${inrPaise(r.outstanding)}`} />
                              </form>
                            ) : <span style={muted}>See only</span>
                          ) : show === "due" && r.paymentState === "GONE" ? (
                            canPlan(r.kind) ? (
                              <form action={reopenScheduleAction}>
                                <input type="hidden" name="id" value={r.id} /><input type="hidden" name="version" value={r.version} />
                                <ConfirmButton label="Put back to pay" question="Its payment is no longer recorded. Put this plan back to To pay?" />
                              </form>
                            ) : <span style={muted}>See only</span>
                          ) : show === "due" ? (
                            canPlan(r.kind) ? (
                              <div style={{ display: "grid", gap: 6 }}>
                                <Link className="btn-link btn-link-primary" href={payLink(r)}>Pay</Link>
                                <Link href={`${PAGE}?edit=${r.id}`}>Change</Link>
                                <form action={cancelScheduleAction} style={{ display: "flex", gap: 6 }}>
                                  <input type="hidden" name="id" value={r.id} /><input type="hidden" name="version" value={r.version} />
                                  <input name="reason" placeholder="Why cancel?" required minLength={3} maxLength={300} style={{ ...field, maxWidth: 140 }} />
                                  <ConfirmButton label="Cancel" question="Cancel this planned payment? Nothing will be paid." />
                                </form>
                              </div>
                            ) : <span style={muted}>See only</span>
                          ) : r.status === "PAID" ? (
                            <>Paid on {r.paidOn ? dmy(r.paidOn) : "—"}{r.paymentState === "WAITING_CHECK" ? <div style={{ color: "#92400e" }}>Waiting for the payment to be checked ({inrPaise(r.awaiting)}{r.settled > 0n ? `; ${inrPaise(r.settled)} checked` : ""})</div> : r.paymentState === "CHECKED" ? <div style={muted}>Payment checked</div> : r.paymentState === "PARTLY" && r.remainderPlanned ? <div style={muted}>{inrPaise(r.settled + r.awaiting)} paid; the rest ({inrPaise(r.outstanding)}) is planned again</div> : null}{r.kind === "EXPENSE" ? <div><Link href={`/accounting/expenses/${r.targetId}`}>Open the expense</Link></div> : r.paidRecordNo ? <div><Link href={`/accounting/pay-supplier/${r.paidRecordNo}`}>Payment {r.paidRecordNo}</Link></div> : null}</>
                          ) : (
                            <>Cancelled<div style={muted}>{r.cancelReason}</div></>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </main>
  );
}
