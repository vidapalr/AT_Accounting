/**
 * Author: Ravi Shanker Vidapalapati
 * Created (1 Jan 2027, owner 1 Jan 18:59 "Abhiram Chits", migration 159): Chits > Chit groups. The list of groups
 * and a new group (name, value, members, months, first month, due day, division). Owner and accountant.
 */
import { Suspense } from "react";
import Link from "next/link";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { todayInIndia } from "@/lib/format";
import { inr } from "@/lib/reports/money";
import { cell, fieldFull as field, formGrid, muted } from "@/lib/ui/styles";
import { Badge, EmptyState, Field, Notice, PageHeader, Section } from "@/components/ui";
import SubmitButton from "@/components/SubmitButton";
import { loadChitGroups, NEEDS_159 } from "@/lib/chit-data";
import { createChitGroupAction } from "@/lib/chit-actions";
import { canManageChits } from "@/lib/access";
import { visibleDivisions } from "@/lib/scope";

type Props = { searchParams: Promise<{ saved?: string; error?: string }> };

async function Content({ searchParams }: Props) {
  const user = await requireAccess("chits");
  const q = await searchParams;
  // 1 Jan 2027 (owner 19:45): staff see the groups of their own divisions; only owner and accountant start a group.
  const groups = await loadChitGroups(db, user.legal_business_id, visibleDivisions(user));
  const manages = canManageChits(user.role);
  const [divisions] = await db.execute<RowDataPacket[]>(`SELECT id, name FROM acct_divisions WHERE legal_business_id = ? AND status = 'ACTIVE' ORDER BY name`, [user.legal_business_id]);
  const chitDivision = divisions.find((d) => /chit/i.test(String(d.name)));
  const thisMonth = todayInIndia().slice(0, 7);
  return (
    <main style={{ padding: 16, maxWidth: 1000 }}>
      <PageHeader title="Chit groups" intro="Each group: its schedule from your sheet, the members, each month's payments and who lifts." />
      {q.saved && <Notice tone="ok">{q.saved.slice(0, 300)}</Notice>}
      {q.error && <Notice tone="error">{q.error.slice(0, 300)}</Notice>}
      {groups === "needs-159" ? <Notice tone="warn">{NEEDS_159}</Notice> : (
        <>
          <Section title="Groups">
            {groups.length === 0 ? <EmptyState>No chit groups yet. Start one below.</EmptyState> : (
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead><tr><th style={cell}>Group</th><th style={cell}>Chit value</th><th style={cell}>Members</th><th style={cell}>Started</th><th style={cell}>Lifted</th><th style={cell}>Status</th></tr></thead>
                <tbody>
                  {groups.map((g) => (
                    <tr key={g.id}>
                      <td style={cell}><Link href={`/chits/${g.id}`}><strong>{g.name}</strong></Link> <span style={muted}>{g.groupNo}</span></td>
                      <td style={cell}>{inr(g.value)}</td>
                      <td style={cell}>{g.membersNamed} of {g.members}</td>
                      <td style={cell}>{g.startMonth.slice(0, 7)}</td>
                      <td style={cell}>{g.lifted} of {g.months} months</td>
                      <td style={cell}><Badge tone={g.status === "ACTIVE" ? "ok" : "plain"}>{g.status === "ACTIVE" ? "Running" : g.status === "CANCELLED" ? "Cancelled" : "Closed"}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Section>
          {manages && <Section title="Start a new chit group">
            {divisions.length === 0 ? <Notice tone="warn">Add the division first (Set-up &gt; Divisions), for example &ldquo;Abhiram Chits&rdquo;.</Notice> : (
              <form action={createChitGroupAction} style={formGrid}>
                <Field label="Name"><input name="group_name" required maxLength={120} placeholder="5 lakh chit, Jan 2027" style={field} /></Field>
                <Field label="Division"><select name="division_id" required defaultValue={chitDivision ? String(chitDivision.id) : ""} style={field}>
                  <option value="" disabled>Choose…</option>
                  {divisions.map((d) => <option key={String(d.id)} value={String(d.id)}>{String(d.name)}</option>)}
                </select></Field>
                <Field label="Chit value (₹)"><input name="chit_value" required inputMode="decimal" defaultValue="500000" style={field} /></Field>
                <Field label="Members" hint="Each month one member lifts, so months = members."><input name="members_count" type="number" required min={2} max={100} defaultValue={12} style={field} /></Field>
                <Field label="Months"><input name="months_count" type="number" required min={2} max={120} defaultValue={12} style={field} /></Field>
                <Field label="First month"><input name="start_month" type="month" required defaultValue={thisMonth} style={field} /></Field>
                <Field label="Members pay by (day of month)"><input name="due_day" type="number" required min={1} max={28} defaultValue={10} style={field} /></Field>
                {/* 2 Jan 2027 (owner 13:31, migration 161): run for the chit holder: only the monthly fee is the business's income. */}
                <Field label="Run for" hint="For the chit holder: you keep the records and a monthly fee; the rest is theirs."><select name="run_for" defaultValue="OWN" style={field}>
                  <option value="OWN">Our business (the leftover is our income)</option>
                  <option value="HOLDER">The chit holder (only our fee is income)</option>
                </select></Field>
                <Field label="Note (optional)"><input name="note" maxLength={300} style={field} /></Field>
                <div style={{ alignSelf: "end" }}><SubmitButton label="Create group" /></div>
              </form>
            )}
          </Section>}
        </>
      )}
    </main>
  );
}

export default function ChitsPage(props: Props) {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <Content {...props} />
    </Suspense>
  );
}
