import { Suspense } from "react";
import { todayInIndia, daysAgoInIndia } from "@/lib/format";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { notPrivate } from "@/lib/private-history-rule";
import { requireAccess } from "@/lib/auth";
import { isDate as isRealDate } from "@/lib/reports/money";

type Props = { searchParams: Promise<{ from?: string; to?: string; what?: string; who?: string }> };
type Row = RowDataPacket & Record<string, string | number | null>;

const cell: React.CSSProperties = { padding: "6px 8px", borderBottom: "1px solid #e2e8f0", textAlign: "left", verticalAlign: "top" };
const field: React.CSSProperties = { padding: "8px 10px", fontSize: 15, minWidth: 0 };
// Review D28-04 (21 Dec 2026): the shared strict check (a real calendar day; 2027-02-29 refused). Before: a local copy let it pass.
const isDate = (v?: string): v is string => isRealDate(v);
const words = (code: string) => code.replaceAll("_", " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());
const LIMIT = 300;

/** One value as short text: lists and before/after pairs read as words, never raw JSON. */
function valueText(x: unknown, depth = 0): string {
  if (x === null || x === undefined || x === "") return "—";
  if (Array.isArray(x)) {
    if (x.length === 2 && depth > 0 && x.every((y) => y === null || typeof y !== "object")) return `${valueText(x[0])} → ${valueText(x[1])}`;
    return x.slice(0, 5).map((y) => valueText(y, depth + 1)).join("; ") + (x.length > 5 ? ` … (${x.length} in all)` : "");
  }
  if (typeof x === "object") {
    const o = x as Record<string, unknown>;
    if ("before" in o && "after" in o && depth > 0) return `${valueText(o.before, depth + 1)} → ${valueText(o.after, depth + 1)}`;
    return Object.entries(o).map(([k, y]) => `${k.replaceAll("_", " ")}: ${valueText(y, depth + 1)}`).join(", ");
  }
  return String(x);
}

/** The saved details as short "name: value" text, with the full record one click away. */
function Details({ json }: { json: unknown }) {
  if (json === null || json === undefined || json === "") return null;
  let v: unknown = json;
  // The database may hand the record back already read, or as text.
  if (typeof json === "string") { try { v = JSON.parse(json); } catch { return <>{json.slice(0, 300)}</>; } }
  const short = (v && typeof v === "object" && !Array.isArray(v)
    ? Object.entries(v as Record<string, unknown>).map(([k, x]) => `${k.replaceAll("_", " ")}: ${valueText(x, 1)}`).join(" · ")
    : valueText(v)).slice(0, 300);
  const long = JSON.stringify(v, null, 2);
  return (
    <>
      {short}
      {long.length > 300 && (
        <details><summary style={{ cursor: "pointer", color: "#2563eb" }}>Full record</summary>
          <pre style={{ whiteSpace: "pre-wrap", maxHeight: 320, overflow: "auto", fontSize: 12, background: "#f8fafc", padding: 8 }}>{long}</pre>
        </details>
      )}
    </>
  );
}

async function ChangesContent({ searchParams }: Props) {
  const user = await requireAccess("audit_view");
  const businessId = user.legal_business_id;
  const query = await searchParams;
  const today = todayInIndia();
  const from = isDate(query.from) ? query.from : daysAgoInIndia(30);
  const to = isDate(query.to) ? query.to : today;
  const what = /^[A-Z_]{1,80}$/.test(query.what ?? "") ? String(query.what) : "";
  const who = Number.isInteger(Number(query.who)) && Number(query.who) > 0 ? Number(query.who) : 0;

  const [actions] = await db.execute<Row[]>(
    `SELECT DISTINCT action FROM acct_audit_events WHERE legal_business_id = ? AND ${notPrivate()} ORDER BY action`,
    [businessId]
  );
  const [people] = await db.execute<Row[]>(
    `SELECT DISTINCT u.id, u.full_name FROM acct_audit_events e
       JOIN acct_app_users u ON u.id = e.actor_user_id WHERE e.legal_business_id = ? ORDER BY u.full_name`,
    [businessId]
  );

  // Review D35-01 (24 Dec 2026, Ravi Shanker Vidapalapati): one owner's private My money lines (Form 16 figures) are
  // never listed here. Before: anyone allowed this page saw them.
  const where = ["e.legal_business_id = ?", "DATE(CONVERT_TZ(e.occurred_at, '+00:00', '+05:30')) BETWEEN ? AND ?", notPrivate("e")];
  const params: (string | number)[] = [businessId, from, to];
  if (what) { where.push("e.action = ?"); params.push(what); }
  if (who) { where.push("e.actor_user_id = ?"); params.push(who); }

  const [events] = await db.execute<Row[]>(
    `SELECT DATE_FORMAT(CONVERT_TZ(e.occurred_at, '+00:00', '+05:30'), '%d %b %Y %H:%i') AS t,
            e.action, e.subject_type, e.subject_id, e.details_json, u.full_name AS who
       FROM acct_audit_events e LEFT JOIN acct_app_users u ON u.id = e.actor_user_id
      WHERE ${where.join(" AND ")}
      ORDER BY e.id DESC LIMIT ${LIMIT}`,
    params
  );

  return (
    <main style={{ padding: 24 }}>
      <h1>Change history</h1>
      <p style={{ color: "#64748b" }}>Who did what, and when. Newest first. This page only shows; nothing here can be changed.</p>
      <form method="get" style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "end", margin: "12px 0" }}>
        <label>From<br /><input type="date" name="from" defaultValue={from} style={field} /></label>
        <label>To<br /><input type="date" name="to" defaultValue={to} style={field} /></label>
        <label>What happened<br />
          <select name="what" defaultValue={what} style={{ ...field, maxWidth: 260 }}>
            <option value="">Anything</option>
            {actions.map((a) => <option key={String(a.action)} value={String(a.action)}>{words(String(a.action))}</option>)}
          </select>
        </label>
        <label>Who<br />
          <select name="who" defaultValue={who ? String(who) : ""} style={field}>
            <option value="">Anyone</option>
            {people.map((p) => <option key={String(p.id)} value={String(p.id)}>{p.full_name}</option>)}
          </select>
        </label>
        <button type="submit" className="btn-link btn-link-primary" style={{ cursor: "pointer", fontSize: 15, padding: "9px 18px" }}>Show</button>
      </form>
      <p>{events.length === LIMIT ? `Showing the latest ${LIMIT}; narrow the dates to see others.` : `${events.length} event${events.length === 1 ? "" : "s"}.`}</p>
      <div style={{ overflowX: "auto" }}>
        <table style={{ borderCollapse: "collapse", width: "100%", fontSize: 14 }}>
          <thead><tr><th style={cell}>When</th><th style={cell}>Who</th><th style={cell}>What happened</th><th style={cell}>About</th><th style={cell}>Details</th></tr></thead>
          <tbody>
            {events.map((e, i) => (
              <tr key={i}>
                <td style={{ ...cell, whiteSpace: "nowrap" }}>{e.t}</td>
                <td style={cell}>{e.who ?? "System"}</td>
                <td style={cell}>{words(String(e.action))}</td>
                <td style={cell}>{words(String(e.subject_type))} #{e.subject_id}</td>
                <td style={{ ...cell, maxWidth: 520 }}><Details json={e.details_json} /></td>
              </tr>
            ))}
            {events.length === 0 && <tr><td style={cell} colSpan={5}>Nothing recorded for these choices.</td></tr>}
          </tbody>
        </table>
      </div>
    </main>
  );
}

export default function ChangesPage(props: Props) {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <ChangesContent {...props} />
    </Suspense>
  );
}
