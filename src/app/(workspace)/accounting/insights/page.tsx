import { Suspense } from "react";
import Link from "next/link";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { getBalanceReport } from "@/lib/reports/report-data";
import { cell } from "@/lib/ui/styles";
import { ACCOUNT } from "@/lib/ledger/posting-rules";
import BarChart from "@/components/BarChart";
import PieChart from "@/components/PieChart";
import { salesInsights } from "@/lib/reports/breakdowns";
import { salesMetrics, stockAlertsByPlace } from "@/lib/reports/sales-metrics";
import { changePct, METRIC_WORDS, periodLabel, previousPeriod } from "@/lib/reports/metric-defs";
import { Notice, StatTile } from "@/components/ui";

type Row = RowDataPacket & Record<string, string | number | null>;

const T = "DATE(CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+05:30'))";
const box: React.CSSProperties = { background: "#fff", border: "1px solid #e2e8f0", borderRadius: 12, padding: 16, margin: "0 0 16px" };
const num: React.CSSProperties = { ...cell, textAlign: "right", whiteSpace: "nowrap" };
const muted: React.CSSProperties = { color: "#64748b", margin: "4px 0 10px" };

const day = (v: unknown): string => {
  if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}`;
  return String(v ?? "").slice(0, 10);
};
const rs = (n: unknown) => `₹${Math.round(Number(n ?? 0)).toLocaleString("en-IN")}`;
const q = (n: unknown) => { const v = Number(n ?? 0); return Number.isInteger(v) ? String(v) : v.toFixed(1); };
const item2 = (name: string, reason: string) => `${reason === "OUT" ? "Sold out: " : reason === "LOW" ? "Low: " : ""}${name}`;
const item = (r: Row) => `${r.product_name}${r.size_label || r.color_name ? ` (${[r.size_label, r.color_name].filter(Boolean).join(", ")})` : ""}`;

function Table({ heads, rows, empty }: { heads: string[]; rows: React.ReactNode[][]; empty: string }) {
  if (rows.length === 0) return <p style={muted}>{empty}</p>;
  return (
    <div style={{ overflowX: "auto" }}>
      <table style={{ borderCollapse: "collapse", width: "100%" }}>
        <thead><tr>{heads.map((h, i) => <th key={h} style={i === 0 ? cell : num}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} style={j === 0 ? cell : num}>{c}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
  );
}

const PERIODS = [
  { days: 30, label: "Last 30 days" },
  { days: 90, label: "Last 3 months" },
  { days: 365, label: "Last 12 months" },
];

async function Content({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const user = await requireAccess("reports");
  const businessId = user.legal_business_id;
  const sp = await searchParams;

  const [[dates]] = await db.execute<Row[]>(`SELECT ${T} AS today`);
  const today = day(dates.today);
  const period = PERIODS.find((p) => String(p.days) === sp.days) ?? PERIODS[0];
  const start = new Date(`${today}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - period.days + 1);
  const si = await salesInsights(db, businessId, start.toISOString().slice(0, 10), today);

  const from = start.toISOString().slice(0, 10);
  const before = previousPeriod(from, today);
  const [m, prev] = await Promise.all([salesMetrics(db, businessId, from, today), salesMetrics(db, businessId, before.from, before.to)]);
  const label = periodLabel(from, today);
  const paise = (v: bigint) => rs(Number(v) / 100);

  const [best] = await db.execute<Row[]>(
    `SELECT p.product_name, v.size_label, v.color_name, SUM(l.quantity) AS sold, SUM(l.line_total) AS amount
       FROM acct_sales_lines l
       JOIN acct_sales_headers h ON h.id = l.sale_id AND h.legal_business_id = l.legal_business_id
       JOIN acct_product_variants v ON v.id = l.variant_id
       JOIN acct_products p ON p.id = v.product_id
      WHERE h.legal_business_id = ? AND h.status = 'POSTED' AND h.invoice_date BETWEEN ? AND ?
      GROUP BY l.variant_id, p.product_name, v.size_label, v.color_name ORDER BY sold DESC LIMIT 10`,
    [businessId, from, today]
  );

  const [branches] = await db.execute<Row[]>(
    `SELECT b.branch_name, COUNT(*) AS bills, SUM(h.grand_total) AS total
       FROM acct_sales_headers h JOIN acct_branches b ON b.id = h.branch_id AND b.legal_business_id = h.legal_business_id
      WHERE h.legal_business_id = ? AND h.status = 'POSTED' AND h.invoice_date BETWEEN ? AND ?
      GROUP BY h.branch_id, b.branch_name ORDER BY total DESC`,
    [businessId, from, today]
  );

  const [owing] = await db.execute<Row[]>(
    `SELECT MAX(h.customer_name) AS name, MAX(h.customer_phone) AS phone, MIN(h.invoice_date) AS since,
            DATEDIFF(${T}, MIN(CASE WHEN due_row.due > 0.004 THEN h.invoice_date END)) AS days,
            SUM(due_row.due) AS due
       FROM acct_sales_headers h
       JOIN (SELECT h2.id,
                    h2.grand_total
                    - COALESCE((SELECT SUM(p.amount) FROM acct_sales_payments p WHERE p.sale_id = h2.id AND p.status = 'RECORDED'), 0)
                    - COALESCE((SELECT SUM(r.refund_value) FROM acct_sales_returns r WHERE r.sale_id = h2.id AND r.status = 'POSTED'), 0)
                    + COALESCE((SELECT SUM(px.amount) FROM acct_sales_payments px JOIN acct_sales_returns r3 ON r3.id = px.exchange_return_id WHERE r3.sale_id = h2.id AND px.status = 'RECORDED'), 0)
                    + COALESCE((SELECT SUM(f.amount) FROM acct_sales_refunds f JOIN acct_sales_returns r2 ON r2.id = f.return_id WHERE r2.sale_id = h2.id AND f.status = 'RECORDED'), 0) AS due
               FROM acct_sales_headers h2 WHERE h2.legal_business_id = ? AND h2.status = 'POSTED') due_row ON due_row.id = h.id
      WHERE h.legal_business_id = ?
      GROUP BY COALESCE(CONCAT('c', h.customer_id), CONCAT('n', h.customer_name)) HAVING due > 0.004 ORDER BY due DESC LIMIT 10`,
    [businessId, businessId]
  );

  const [quiet] = await db.execute<Row[]>(
    `SELECT c.full_name AS name, c.phone, MAX(h.invoice_date) AS last_buy, COUNT(*) AS bills, SUM(h.grand_total) AS spent
       FROM acct_sales_headers h JOIN acct_customers c ON c.id = h.customer_id
      WHERE h.legal_business_id = ? AND h.status = 'POSTED'
      GROUP BY h.customer_id, c.full_name, c.phone
     HAVING last_buy < ${T} - INTERVAL 60 DAY
      ORDER BY spent DESC LIMIT 10`,
    [businessId]
  );

  const [lowSetting] = await db.execute<Row[]>(`SELECT setting_value FROM acct_business_settings WHERE legal_business_id = ? AND setting_key = 'low_stock_units'`, [businessId]).catch(() => [[] as Row[]]);
  const limit = Number.isFinite(Number(lowSetting[0]?.setting_value)) && lowSetting[0] ? Number(lowSetting[0].setting_value) : 5;

  const [stock] = await db.execute<Row[]>(
    `SELECT p.product_name, v.size_label, v.color_name, s.onhand, s.value,
            COALESCE(sold.s30, 0) AS sold30, COALESCE(sold.last_sale, NULL) AS last_sale
       FROM (SELECT variant_id, SUM(quantity_change) AS onhand,
                    SUM(CASE WHEN quantity_change > 0 THEN total_cost ELSE -total_cost END) AS value
               FROM acct_stock_movements WHERE legal_business_id = ? GROUP BY variant_id) s
       JOIN acct_product_variants v ON v.id = s.variant_id
       JOIN acct_products p ON p.id = v.product_id
       LEFT JOIN (SELECT l.variant_id,
                         SUM(CASE WHEN h.invoice_date > ${T} - INTERVAL 30 DAY THEN l.quantity END) AS s30,
                         MAX(h.invoice_date) AS last_sale
                    FROM acct_sales_lines l JOIN acct_sales_headers h ON h.id = l.sale_id AND h.legal_business_id = l.legal_business_id
                   WHERE h.legal_business_id = ? AND h.status = 'POSTED' GROUP BY l.variant_id) sold ON sold.variant_id = s.variant_id
      WHERE v.legal_business_id = ? AND s.onhand > 0`,
    [businessId, businessId, businessId]
  );
  const alerts = (await stockAlertsByPlace(db, businessId, from, today, period.days, limit)).slice(0, 20);
  const cutoff = new Date(`${today}T00:00:00Z`);
  cutoff.setUTCDate(cutoff.getUTCDate() - 60);
  const cutoffText = cutoff.toISOString().slice(0, 10);
  const slow = stock
    .filter((r) => !r.last_sale || day(r.last_sale) < cutoffText)
    .sort((a, b) => Number(b.value) - Number(a.value))
    .slice(0, 10);

  const balances = await getBalanceReport(db, businessId, today);
  const byCode = (code: string) => balances.accounts.find((a) => a.standard === code);
  const recv = byCode(ACCOUNT.RECEIVABLES) ? Number(byCode(ACCOUNT.RECEIVABLES)!.debit - byCode(ACCOUNT.RECEIVABLES)!.credit) / 100 : 0;
  const pay = byCode(ACCOUNT.PAYABLES) ? Number(byCode(ACCOUNT.PAYABLES)!.credit - byCode(ACCOUNT.PAYABLES)!.debit) / 100 : 0;

  const change = changePct(m.netBilled, prev.netBilled);
  const tiles: [keyof typeof METRIC_WORDS, string][] = [
    ["billed", `${paise(m.billed)}`], ["returns", paise(m.returns)], ["netBilled", paise(m.netBilled)], ["cashCollected", paise(m.cashCollected)],
    ["netSales", paise(m.netSales)], ["cogs", paise(m.cogs)], ["grossMargin", `${paise(m.grossMargin)}${m.marginPct === null ? "" : ` (${m.marginPct}%)`}`],
  ];

  return (
    <div style={{ maxWidth: 980 }}>
      <h1>Insights</h1>
      <p style={muted}>
        Plain answers from the bills, stock and books you already keep. Nothing here can change anything.
        Every figure on this page is for the period you choose. Profit in full is on <Link href="/accounting/reports">Profit and balance sheet</Link>.
      </p>
      <nav aria-label="Period" style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
        {PERIODS.map((p) => (
          <Link key={p.days} href={`/accounting/insights?days=${p.days}`} className={p.days === period.days ? "btn-link btn-link-primary" : "btn-link"} aria-current={p.days === period.days ? "page" : undefined}>{p.label}</Link>
        ))}
      </nav>

      <section style={box}>
        <h2 style={{ marginTop: 0 }}>Sales figures, {label}</h2>
        <p style={muted}>
          {m.bills} bills · average bill {paise(m.averageBill)}.
          {change !== null && <> Net billed is <strong style={{ color: change >= 0 ? "#166534" : "#b91c1c" }}>{change >= 0 ? "up" : "down"} {Math.abs(change)}%</strong> on {periodLabel(before.from, before.to)} ({paise(prev.netBilled)}).</>}
        </p>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
          {tiles.map(([k, v]) => <StatTile key={k} label={METRIC_WORDS[k].name} value={v} note={METRIC_WORDS[k].meaning} />)}
        </div>
        {m.notInBooks > 0 && (
          <Notice tone="warn">
            {m.notInBooks} {m.notInBooks === 1 ? "bill" : "bills"} of this period ({paise(m.notInBooksAmount)}) {m.notInBooks === 1 ? "is" : "are"} not in the books yet, so Net sales and Gross margin leave {m.notInBooks === 1 ? "it" : "them"} out. See <Link href="/accounting/health">Accounting health</Link>.
          </Notice>
        )}
      </section>

      <section style={box}>
        <h2 style={{ marginTop: 0 }}>Sales and products, {label}</h2>
        <div style={{ display: "grid", gap: 24, gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", margin: "12px 0" }}>
          <PieChart title="Sales by kind of product" parts={si.byCategory} note="Without GST." />
          <PieChart title="New and returning customers" parts={si.customerMix} money={false} note="Named customers with a bill in the period. Returning = bought before this period too." />
          <PieChart title="Pieces sold by size" parts={si.bySize} money={false} />
          <PieChart title="Pieces sold by colour" parts={si.byColour} money={false} />
        </div>
        <div style={{ display: "grid", gap: 24, gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))" }}>
          <BarChart title="Sales by day of the week" points={si.byWeekday} />
          <BarChart title="Sales by time of day (when the bill was made)" points={si.byHour} />
        </div>
        <h3>Top 10 products</h3>
        <Table heads={["Product", "Pieces", "Sales (without GST)", "Margin", "Margin %"]} empty="No sales in this period."
          rows={si.top.map((r) => [r.name, q(r.qty), rs(r.amount), rs(r.margin), r.amount ? `${Math.round((r.margin / r.amount) * 100)}%` : "-"])} />
        <h3>Lowest margin</h3>
        <p style={muted}>Products that earn the least on each rupee sold. Check their price or what you pay for them.</p>
        <Table heads={["Product", "Sales", "Margin", "Margin %"]} empty="No sales in this period."
          rows={si.lowMargin.map((r) => [r.name, rs(r.amount), rs(r.margin), r.amount ? `${Math.round((r.margin / r.amount) * 100)}%` : "-"])} />
        <h3>In stock but not sold in this period</h3>
        <Table heads={["Product", "In stock", "Cost tied up"]} empty="Every product in stock sold at least once in this period."
          rows={si.notSelling.map((r) => [r.name, q(r.onhand), rs(r.value)])} />
      </section>

      <section style={box}>
        <h2 style={{ marginTop: 0 }}>Best sellers and branches, {label}</h2>
        <h3>Best sellers</h3>
        <Table heads={["Item", "Sold", "Amount"]} empty="No sales in this period."
          rows={best.map((r) => [item(r), q(r.sold), rs(r.amount)])} />
        <h3>Each branch</h3>
        <p style={muted}>Bill totals as printed (with GST).</p>
        <Table heads={["Branch", "Bills", "Billed"]} empty="No sales in this period."
          rows={branches.map((r) => [String(r.branch_name), String(r.bills), rs(r.total)])} />
      </section>

      <section style={box}>
        <h2 style={{ marginTop: 0 }}>Customers</h2>
        <h3>Who owes you money</h3>
        <Table heads={["Customer", "Owes", "Days since first unpaid bill"]} empty="Nobody owes you anything."
          rows={owing.map((r) => [`${r.name ?? "Walk-in"}${r.phone ? ` (${r.phone})` : ""}`, rs(r.due), String(r.days ?? "-")])} />
        <h3>Good customers who have gone quiet (no bill for 60 days)</h3>
        <p style={muted}>Biggest spenders first. A short WhatsApp message from you may bring them back.</p>
        <Table heads={["Customer", "Spent so far", "Bills", "Last bought"]} empty="No quiet customers."
          rows={quiet.map((r) => [`${r.name}${r.phone ? ` (${r.phone})` : ""}`, rs(r.spent), String(r.bills), day(r.last_buy)])} />
      </section>

      <section style={box}>
        <h2 style={{ marginTop: 0 }}>Stock</h2>
        <h3>Sold out, low or about to run out, at each place</h3>
        <p style={muted}>Each shop and store counted on its own, so stock in one place does not hide an empty shelf in another. Low means {limit} or fewer; about to run out means gone within about 2 weeks at this period&apos;s pace.</p>
        <Table heads={["Item", "Place", "In stock", "Sold in the period", "Lasts about"]} empty="Nothing is sold out, low or about to run out."
          rows={alerts.map((a) => [item2(a.item, a.reason), a.place, q(a.onhand), q(a.sold), a.reason === "OUT" ? "sold out" : a.lastsDays === null ? "not selling" : `${Math.max(1, Math.round(a.lastsDays))} days`])} />
        <h3>Slow movers (in stock across all places, not sold for 60 days)</h3>
        <p style={muted}>Most money tied up first. Think of an offer, or a bundle with a fast seller.</p>
        <Table heads={["Item", "In stock", "Cost tied up", "Last sold"]} empty="Everything in stock has sold recently."
          rows={slow.map((r) => [item(r), q(r.onhand), rs(r.value), r.last_sale ? day(r.last_sale) : "never"])} />
      </section>

      <section style={box}>
        <h2 style={{ marginTop: 0 }}>Cash coming and going</h2>
        <p style={{ fontSize: 18 }}>
          Customers owe you <strong>{rs(recv)}</strong>. You owe suppliers <strong>{rs(pay)}</strong>.
        </p>
        <p style={muted}>Taken from the books, so it counts only entries already posted. We do not guess dates: collect the first and pay the second as they fall due.</p>
      </section>

      <p style={muted}>
        Want these sent to you? Add the <strong>Morning digest</strong> on <Link href="/accounting/whatsapp">WhatsApp reports</Link>.
      </p>
    </div>
  );
}

export default function InsightsPage(props: { searchParams: Promise<{ days?: string }> }) {
  return <Suspense fallback={<p>Loading…</p>}><Content {...props} /></Suspense>;
}
