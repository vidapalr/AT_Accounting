import { Suspense } from "react";

import Link from "next/link";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { inr } from "@/lib/reports/money";
import { monthRange, sourceLink } from "@/lib/budget-math";
import { cellTop as cell } from "@/lib/ui/styles";
import { budgetEntries, ENTRY_LIST_LIMIT, type BudgetPlace } from "@/lib/budget-entries";

type Props = { searchParams: Promise<{ month?: string; from?: string; to?: string; kind?: string; branch?: string; division?: string; own?: string }> };
const isDay = (v: string | undefined): v is string => /^\d{4}-\d{2}-\d{2}$/.test(v ?? "") && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

const num = (v: string | undefined) => (/^[1-9]\d*$/.test(v ?? "") ? Number(v) : null);

/**
 * Author: Ravi Shanker Vidapalapati
 * Change (23 Dec 2026, tracker 4.10): reads through budgetEntries. Before: the total was of the first 500 entries
 * only and a division matched only lines naming it. Now: the total and count are of every entry (the list shows the
 * newest 500 and says so), places follow the profit report, and own=1 lists a division's or the group's own entries.
 */
async function Content({ searchParams }: Props) {
  const user = await requireAccess("reports");
  const biz = user.legal_business_id;
  const q = await searchParams;
  // 4.10: a day range (from the Dashboard tiles) or a month (from the budget page).
  const range = isDay(q.from) && isDay(q.to) && q.from <= q.to ? { from: q.from, to: q.to } : monthRange(q.month ?? "");
  const period = isDay(q.from) && isDay(q.to) && q.from <= q.to ? (q.from === q.to ? q.from : `${q.from} to ${q.to}`) : `Month ${q.month}`;
  const kind = q.kind === "expenses" ? "expenses" : "sales";
  if (!range) return <main style={{ padding: 16 }}><p>Pick a month on the <Link href="/accounting/budgets">budget page</Link>.</p></main>;
  const branch = num(q.branch);
  const division = num(q.division);
  const own = q.own === "1";
  const place: BudgetPlace = branch ? { kind: "branch", id: branch }
    : division ? (own ? { kind: "divisionOwn", id: division } : { kind: "division", id: division })
    : own ? { kind: "groupOwn" } : { kind: "group" };
  const [names] = await db.execute<RowDataPacket[]>(
    branch ? `SELECT branch_name AS n FROM acct_branches WHERE id = ? AND legal_business_id = ?` : `SELECT name AS n FROM acct_divisions WHERE id = ? AND legal_business_id = ?`,
    [branch ?? division ?? 0, biz]);
  const placeName = branch || division ? String(names[0]?.n ?? (branch ? `branch ${branch}` : `division ${division}`)) : "";
  const where = branch ? placeName : division ? `${placeName}${own ? " (own, not at a branch)" : ""}` : own ? "group office (not in a division)" : "whole group";
  const { rows: list, total, count } = await budgetEntries(db, biz, range, kind, place);

  return (
    <main style={{ padding: 16, maxWidth: 1000 }}>
      <h1>{kind === "sales" ? "Sales" : "Running expenses"} behind the figure</h1>
      <p style={{ color: "#64748b" }}>{period}, {where}. Posted ledger entries only. Total {inr(total)} from {count} {count === 1 ? "entry" : "entries"}{count > ENTRY_LIST_LIMIT ? `; the newest ${ENTRY_LIST_LIMIT} are listed` : ""}.</p>
      <p><Link className="btn-link" href={q.month ? `/accounting/budgets?month=${q.month}` : "/dashboard"}>&larr; Back</Link></p>
      {list.length === 0 ? <p style={{ fontSize: 18 }}>No entries.</p> : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 620 }}>
            <thead><tr><th style={cell}>Day</th><th style={cell}>Entry</th><th style={cell}>Account</th><th style={cell}>What</th><th style={{ ...cell, textAlign: "right" }}>Amount</th><th style={cell}>Document</th></tr></thead>
            <tbody>
              {list.map(({ r, amount }) => {
                const link = sourceLink(String(r.source_type), r.source_id === null ? null : Number(r.source_id));
                return (
                  <tr key={`${r.id}-${r.account_code}`}>
                    <td style={cell}>{String(r.day)}</td>
                    <td style={cell}><Link href={`/accounting/journals/${r.id}`}>{String(r.journal_no)}</Link></td>
                    <td style={cell}>{String(r.account_code)} {String(r.account_name)}</td>
                    <td style={cell}>{String(r.description ?? "")}</td>
                    <td style={{ ...cell, textAlign: "right" }}>{inr(amount)}</td>
                    <td style={cell}>{link ? <Link href={link}>Open</Link> : "-"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}

export default function Page(props: Props) {
  return <Suspense fallback={<main style={{ padding: 16 }}>Loading...</main>}><Content {...props} /></Suspense>;
}
