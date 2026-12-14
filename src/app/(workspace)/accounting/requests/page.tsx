import { Suspense } from "react";
import { connection } from "next/server";
import Link from "next/link";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { Badge, EmptyState, Notice, PageHeader, Tabs } from "@/components/ui";
import SubmitButton from "@/components/SubmitButton";
import { box, fieldBlock as field, muted } from "@/lib/ui/styles";
import { dmy, todayInIndia } from "@/lib/format";
import { canDecide, DAY_LABEL, DAY_STATUSES, KIND_LABEL, MANAGER_WAIT_DAYS, type DayStatus, type RequestKind } from "@/lib/staff-requests";
import { loadRequests, myEmployee, myTeam, type RequestRow } from "@/lib/staff-request-data";
import { cancelRequestAction, createRequestAction, decideRequestAction } from "@/lib/staff-request-actions";

type Props = { searchParams: Promise<{ tab?: string; ask?: string; saved?: string; error?: string }> };

const big = { fontSize: 16, padding: "12px 20px", minHeight: 48, cursor: "pointer" } as const;
const KINDS = Object.keys(KIND_LABEL) as RequestKind[];

/** One line saying what is asked, in plain words. */
function what(r: RequestRow): string {
  const days = r.fromDate ? (r.toDate && r.toDate !== r.fromDate ? `${dmy(r.fromDate)} to ${dmy(r.toDate)}` : dmy(r.fromDate)) : "";
  if (r.kind === "ADVANCE") return `Salary advance of Rs ${Number(r.amount).toLocaleString("en-IN")}`;
  if (r.kind === "ATTENDANCE_FIX") return `Attendance on ${days} should show ${DAY_LABEL[(r.dayStatus ?? "PRESENT") as DayStatus]}`;
  if (r.kind === "SHIFT_MOVE") return `Work at ${r.branchName ?? "another branch"} on ${days}`;
  return `Leave on ${days}`;
}

function StatusBadge({ r }: { r: RequestRow }) {
  if (r.status === "APPROVED") return <Badge tone="ok">Approved</Badge>;
  if (r.status === "REJECTED") return <Badge tone="bad">Refused</Badge>;
  if (r.status === "CANCELLED") return <Badge>Taken back</Badge>;
  return <Badge tone="wait">{r.step === "OWNER" ? "Waiting for the owner" : `Waiting for ${r.managerName ?? "the manager"}`}</Badge>;
}

async function Content({ searchParams }: Props) {
  await connection();
  const user = await requireUser();
  const q = await searchParams;
  const biz = user.legal_business_id;
  const isOwner = user.role === "GROUP_OWNER";
  const canFileForOthers = isOwner || canAccess(user, "salary", "EDIT");
  const me = await myEmployee(biz, user.id);
  const today = todayInIndia();
  const { ready, mine, waiting, decided } = await loadRequests(biz, me, isOwner);
  const team = me ? await myTeam(biz, me.id, today) : [];
  const isManager = team.length > 0;
  const answerable = waiting.filter((r) => canDecide(r, { isOwner, employeeId: me?.id ?? null }));

  const tabs = [
    ...(me || canFileForOthers ? [{ key: "mine", label: me ? "My requests" : "Ask for someone", count: me ? mine.filter((r) => r.status === "WAITING").length : undefined }] : []),
    ...(isOwner || isManager ? [{ key: "waiting", label: "Waiting for me", count: answerable.length }] : []),
    ...(isManager ? [{ key: "team", label: "My team", count: team.length }] : []),
  ];
  const tab = tabs.some((t) => t.key === q.tab) ? String(q.tab) : (answerable.length > 0 ? "waiting" : tabs[0]?.key ?? "mine");
  const ask = KINDS.includes(q.ask as RequestKind) ? (q.ask as RequestKind) : null;

  const [branches] = await db.execute<RowDataPacket[]>(`SELECT id, branch_name FROM acct_branches WHERE legal_business_id = ? AND status = 'ACTIVE' ORDER BY branch_name`, [biz]);
  const [people] = canFileForOthers
    ? await db.execute<RowDataPacket[]>(`SELECT id, full_name FROM acct_employees WHERE legal_business_id = ? AND status <> 'LEFT' ORDER BY full_name`, [biz])
    : [[] as RowDataPacket[]];

  return (
    <main style={{ padding: 16, maxWidth: 860 }}>
      <PageHeader title="Requests and approvals" intro="Ask for leave, an attendance correction, a day at another branch or a salary advance. Your manager answers here; advances above Rs 5,000 also go to the owner." />
      {q.saved && <Notice tone="ok">{q.saved.slice(0, 300)}</Notice>}
      {q.error && <Notice tone="error">{q.error.slice(0, 300)}</Notice>}
      {!ready && <Notice tone="warn">Not set up yet. Run the database file 111_staff_requests in phpMyAdmin.</Notice>}
      {!me && !canFileForOthers && <Notice tone="warn">Your login is not tied to a staff record yet. Ask the owner to make your login from your staff record (Staff records &gt; the person &gt; Login).</Notice>}
      {tabs.length > 1 && <Tabs tabs={tabs} current={tab} base="/accounting/requests" />}

      {tab === "mine" && (me || canFileForOthers) && (
        <>
          <section style={box}>
            <h2 style={{ marginTop: 0 }}>What do you need?</h2>
            <div style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" }}>
              {KINDS.map((k) => (
                <Link key={k} href={`?tab=mine&ask=${k}`} className={`btn-link${ask === k ? " btn-link-primary" : ""}`} style={{ ...big, textAlign: "center" }}>{KIND_LABEL[k]}</Link>
              ))}
            </div>
            {ask && (
              <form action={createRequestAction} style={{ display: "grid", gap: 12, marginTop: 16 }}>
                <input type="hidden" name="kind" value={ask} />
                {(!me || canFileForOthers) && people.length > 0 && (
                  <label>For
                    <select name="employee_id" defaultValue={me ? "" : ""} required={!me} style={field}>
                      {me ? <option value="">Me ({me.name})</option> : <option value="" disabled>Choose the person</option>}
                      {people.filter((p) => Number(p.id) !== me?.id).map((p) => <option key={String(p.id)} value={String(p.id)}>{String(p.full_name)}</option>)}
                    </select>
                  </label>
                )}
                {ask === "ADVANCE" ? (
                  <label>How much (Rs)<input name="amount" inputMode="decimal" required placeholder="e.g. 3000" style={field} /></label>
                ) : (
                  <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))" }}>
                    <label>{ask === "ATTENDANCE_FIX" ? "Day" : "First day"}<input type="date" name="from_date" required defaultValue={today} max={ask === "ATTENDANCE_FIX" ? today : undefined} style={field} /></label>
                    {ask !== "ATTENDANCE_FIX" && <label>Last day (if more than one)<input type="date" name="to_date" style={field} /></label>}
                  </div>
                )}
                {ask === "ATTENDANCE_FIX" && (
                  <label>The day should show
                    <select name="day_status" required defaultValue="PRESENT" style={field}>
                      {DAY_STATUSES.map((s) => <option key={s} value={s}>{DAY_LABEL[s]}</option>)}
                    </select>
                  </label>
                )}
                {ask === "SHIFT_MOVE" && (
                  <label>Branch
                    <select name="branch_id" required defaultValue="" style={field}>
                      <option value="" disabled>Choose</option>
                      {branches.filter((b) => Number(b.id) !== me?.branchId).map((b) => <option key={String(b.id)} value={String(b.id)}>{String(b.branch_name)}</option>)}
                    </select>
                  </label>
                )}
                <label>{ask === "LEAVE" || ask === "SHIFT_MOVE" ? "Reason (optional)" : "Reason"}
                  <input name="reason" maxLength={300} required={ask === "ADVANCE" || ask === "ATTENDANCE_FIX"} placeholder={ask === "ATTENDANCE_FIX" ? "e.g. Forgot to send IN on WhatsApp" : ask === "ADVANCE" ? "e.g. School fees" : ""} style={field} />
                </label>
                <div><SubmitButton label="Send request" /></div>
              </form>
            )}
          </section>
          {me && (
            <section style={box}>
              <h2 style={{ marginTop: 0 }}>My requests</h2>
              {mine.length === 0 ? <EmptyState>You have not asked for anything yet.</EmptyState> : (
                <div style={{ display: "grid", gap: 10 }}>
                  {mine.map((r) => (
                    <div key={r.id} style={{ border: "1px solid #e2e8f0", borderRadius: 8, padding: 12, display: "grid", gap: 6 }}>
                      <div style={{ display: "flex", gap: 8, justifyContent: "space-between", flexWrap: "wrap" }}><strong>{what(r)}</strong><StatusBadge r={r} /></div>
                      {r.reason && <span style={muted}>Reason: {r.reason}</span>}
                      {r.decisionNote && <span>Answer: {r.decisionNote}</span>}
                      <span style={muted}>Asked {r.createdLabel}{r.decidedByName && r.status !== "WAITING" ? ` · answered by ${r.decidedByName}` : ""}</span>
                      {r.status === "WAITING" && (
                        <form action={cancelRequestAction}><input type="hidden" name="request_id" value={r.id} /><button type="submit" className="btn-link btn-link-small" style={{ cursor: "pointer" }}>Take it back</button></form>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </>
      )}

      {tab === "waiting" && (
        <>
          <section style={box}>
            <h2 style={{ marginTop: 0 }}>Waiting for an answer</h2>
            {waiting.length === 0 ? <EmptyState>Nothing is waiting. All answered.</EmptyState> : (
              <div style={{ display: "grid", gap: 12 }}>
                {waiting.map((r) => {
                  const mayAnswer = canDecide(r, { isOwner, employeeId: me?.id ?? null });
                  return (
                    <div key={r.id} style={{ border: "1px solid #e2e8f0", borderRadius: 8, padding: 12, display: "grid", gap: 8 }}>
                      <div style={{ display: "flex", gap: 8, justifyContent: "space-between", flexWrap: "wrap" }}>
                        <strong>{r.employeeName}: {what(r)}</strong><StatusBadge r={r} />
                      </div>
                      {r.reason && <span>Reason: {r.reason}</span>}
                      {r.managerSaidYes && <span style={muted}>{r.managerName} said yes.</span>}
                      <span style={muted}>Asked {r.createdLabel}</span>
                      {mayAnswer ? (
                        <form action={decideRequestAction} style={{ display: "grid", gap: 8 }}>
                          <input type="hidden" name="request_id" value={r.id} />
                          <input name="note" maxLength={300} placeholder="Note to them (optional)" style={field} />
                          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                            <button type="submit" name="decision" value="yes" className="btn-link btn-link-primary" style={big}>Yes, approve</button>
                            <button type="submit" name="decision" value="no" className="btn-link" style={big}>No, refuse</button>
                          </div>
                        </form>
                      ) : (
                        <span style={muted}>With {r.managerName ?? "the manager"}. You can answer it yourself if there is no answer within {MANAGER_WAIT_DAYS} days.</span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
          <section style={box}>
            <h2 style={{ marginTop: 0 }}>Answered recently</h2>
            {decided.length === 0 ? <EmptyState>Nothing answered yet.</EmptyState> : (
              <div style={{ display: "grid", gap: 8 }}>
                {decided.map((r) => (
                  <div key={r.id} style={{ display: "flex", gap: 8, justifyContent: "space-between", flexWrap: "wrap", borderBottom: "1px solid #e2e8f0", paddingBottom: 8 }}>
                    <span>{r.employeeName}: {what(r)}{r.decidedByName ? <span style={muted}> · by {r.decidedByName}</span> : null}</span>
                    <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
                      <StatusBadge r={r} />
                      {r.kind === "ADVANCE" && r.advanceId ? <Badge tone="info">Given</Badge> : null}
                      {r.kind === "ADVANCE" && r.status === "APPROVED" && !r.advanceId && canAccess(user, "salary", "EDIT") && (
                        <Link className="btn-link btn-link-small" href={`/accounting/staff-advances?request=${r.id}`} /* tracker 1.59 part 2: only the request number; the advance page reads the rest from the database */>Give the advance</Link>
                      )}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {tab === "team" && isManager && (
        <section style={box}>
          <h2 style={{ marginTop: 0 }}>My team today ({dmy(today)})</h2>
          <div style={{ display: "grid", gap: 8 }}>
            {team.map((p) => (
              <div key={p.id} style={{ display: "flex", gap: 8, justifyContent: "space-between", flexWrap: "wrap", borderBottom: "1px solid #e2e8f0", paddingBottom: 8 }}>
                <span><strong>{p.name}</strong><span style={muted}> · {[p.job, p.branch].filter(Boolean).join(" · ")}</span></span>
                <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  {p.dayStatus ? <Badge tone={p.dayStatus === "PRESENT" ? "ok" : p.dayStatus === "ABSENT" ? "bad" : "info"}>{DAY_LABEL[p.dayStatus as DayStatus] ?? p.dayStatus}{p.inTime ? ` · in ${p.inTime}` : ""}</Badge> : <Badge tone="wait">Not in yet</Badge>}
                  {p.openRequests > 0 && <Link href="?tab=waiting">{p.openRequests} waiting</Link>}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}

export default function RequestsPage(props: Props) {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <Content {...props} />
    </Suspense>
  );
}
