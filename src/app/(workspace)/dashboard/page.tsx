import { Suspense } from "react";
import Link from "next/link";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { getSyncStatus } from "@/lib/ledger/sync-status";
import { BACKUP_REMINDER_DAYS, lastBackup } from "@/lib/backup-status";
import {
  getAccountPositions,
  getBalanceReport,
  getCashByPlace,
  getDailySeries,
  getExpenseBreakdown,
  getProfitReport,
} from "@/lib/reports/report-data";
import { addDays, inr, inrShort, percent, todayInIndia, toNumber } from "@/lib/reports/money";
import BarChart from "@/components/BarChart";
import styles from "./dashboard.module.css";
import { ACCOUNT } from "@/lib/ledger/posting-rules";
import { salesBreakdown } from "@/lib/reports/profit-levels";
import { upcomingInstalment } from "@/lib/tax/advance-tax";
import { checklist, summary } from "@/lib/loan-papers";
import { loadPaperLines } from "@/lib/loan-paper-data";
import { businessSetting } from "@/lib/business-settings";
import { canAccess, canOpenPath } from "@/lib/access";
import { customerBalances, WALK_IN } from "@/lib/customer-balance";
import { balanceTotals } from "@/lib/customer-balance-math";
import DashboardPicker from "@/components/DashboardPicker";
import { dashboardChoices } from "@/lib/dashboard-picker";

type Props = { searchParams: Promise<{ period?: string }> };

export default function DashboardPage(props: Props) {
  return (
    <Suspense fallback={<p>Loading dashboard…</p>}>
      <DashboardContent {...props} />
    </Suspense>
  );
}

const money = (value: bigint) => (
  <span className={value < 0n ? styles.negative : undefined}>{inr(value)}</span>
);

async function DashboardContent({ searchParams }: Props) {
  const user = await requireAccess("dashboard");
  const businessId = user.legal_business_id;
  const { period } = await searchParams;

  const today = todayInIndia();
  const monthStart = `${today.slice(0, 8)}01`;
  const [fyRows] = await db.execute<RowDataPacket[]>(
    `SELECT DATE_FORMAT(starts_on, '%Y-%m-%d') AS starts_on
     FROM acct_financial_years
     WHERE legal_business_id = ? AND starts_on <= ? AND ends_on >= ?
     LIMIT 1`,
    [businessId, today, today]
  );
  const fyStart = String(fyRows[0]?.starts_on ?? `${today.slice(0, 4)}-04-01`);
  const showYear = period === "year";
  const from = showYear ? fyStart : monthStart;
  const periodLabel = showYear ? "this financial year" : "this month";

  const [sync, scopes, todayScopes, positions, balances, daily, expenses, people] = await Promise.all([
    getSyncStatus(db, businessId),
    getProfitReport(db, businessId, from, today),
    getProfitReport(db, businessId, today, today),
    getAccountPositions(db, businessId, today),
    getBalanceReport(db, businessId, today),
    getDailySeries(db, businessId, addDays(today, -29), today),
    getExpenseBreakdown(db, businessId, from, today),
    customerBalances(db, businessId, { includeSupplier: canAccess(user, "both_sides") }),
  ]);

  const pendingOpeningHeld = [...positions.banks, ...positions.cash].reduce(
    (s, a) => s + a.openingPending,
    0n
  );
  const byPlace = await getCashByPlace(db, businessId, today, pendingOpeningHeld);

  const period_ = scopes[0].figures;
  const day = todayScopes[0].figures;
  const netSales = (f: typeof day) => f.sales - f.discounts;

  const net = (a: { debit: bigint; credit: bigint }) => a.debit - a.credit;
  const byCode = (code: string) => balances.accounts.find((a) => a.standard === code);
  // Each person counts once, on one side: returns and credit are set off against their bills, and a
  // customer who also sells to us is set off against what we owe them (so not on both tiles).
  const walkIn = people.get(WALK_IN);
  people.delete(WALK_IN);
  const owedTotals = balanceTotals(people.values());
  const receivables = owedTotals.owedToUs + (walkIn && walkIn.billsDue > 0n ? walkIn.billsDue : 0n);
  const refundsOwed = owedTotals.owedToCustomers + (walkIn ? walkIn.returnOwed : 0n);
  const supplierSetoff = owedTotals.supplierSetoff;
  const payables = (byCode(ACCOUNT.PAYABLES) ? -net(byCode(ACCOUNT.PAYABLES)!) : 0n) - supplierSetoff;
  const stock = byCode(ACCOUNT.INVENTORY) ? net(byCode(ACCOUNT.INVENTORY)!) : 0n;
  const investorMoney = byCode(ACCOUNT.INVESTOR_CAPITAL) ? -net(byCode(ACCOUNT.INVESTOR_CAPITAL)!) : 0n;
  const setupAsset = byCode(ACCOUNT.SETUP_ASSET) ? net(byCode(ACCOUNT.SETUP_ASSET)!) : 0n;

  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (23 Dec 2026, tracker 4.10): each figure links to the list behind it, only when this login may open that
   * list. Before: the tiles were figures only.
   */
  const see = (href: string, words: string) => (canOpenPath(user, href) ? <p className={styles.kpiNote}><Link href={href}>{words} →</Link></p> : null);

  const businessHeld = [...positions.banks, ...positions.cash];
  const totalHeld = businessHeld.reduce((s, a) => s + a.balance, 0n);
  const needsReview = sync.changedAfterPosting.length + sync.noLongerValid.length + sync.problems.length;

  const running = expenses.filter((e) => !e.setup);
  const setup = expenses.filter((e) => e.setup);
  const f = period_;
  const discountsOnly = f.discounts - f.returns;
  const costOnly = f.costOfGoods - f.damagedStock - f.supplierReturnLoss;

  const [orderRows] = await db
    .execute<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM acct_online_orders WHERE legal_business_id = ? AND status = 'REQUESTED'`, [businessId])
    .catch(() => [[{ n: 0 }]] as unknown as [RowDataPacket[]]);
  const newOrders = Number(orderRows[0]?.n ?? 0);
  const backup = user.role === "GROUP_OWNER" ? await lastBackup(db, businessId) : null;
  // Papers for the bank ending within 30 days or ended (owner only; 1.46).
  const papers = user.role === "GROUP_OWNER" ? summary(checklist((await loadPaperLines(businessId)).lines, today)) : null;
  // Quality problems still open or late (ISO, 1.41); hidden before migration 133.
  const [qRows] = await db
    .execute<RowDataPacket[]>(
      `SELECT SUM(status IN ('OPEN','ACTION_PLANNED')) AS open_n, SUM(status IN ('OPEN','ACTION_PLANNED') AND action_due < ?) AS late_n
         FROM acct_quality_issues WHERE legal_business_id = ?`, [today, businessId])
    .catch(() => [[{ open_n: 0, late_n: 0 }]] as unknown as [RowDataPacket[]]);
  const qualityOpen = Number(qRows[0]?.open_n ?? 0);
  // Procedures and forms past their review date (owner; 1.41 part 2).
  const [dRows] = user.role === "GROUP_OWNER"
    ? await db
        .execute<RowDataPacket[]>(
          `SELECT COUNT(*) AS n FROM acct_quality_docs d JOIN acct_quality_doc_versions v ON v.doc_id = d.id AND v.status = 'CURRENT'
            WHERE d.legal_business_id = ? AND d.status = 'ACTIVE' AND v.review_due < ?`, [businessId, today])
        .catch(() => [[{ n: 0 }]] as unknown as [RowDataPacket[]])
    : [[{ n: 0 }] as RowDataPacket[]];
  const docsLate = Number(dRows[0]?.n ?? 0);
  const qualityLate = Number(qRows[0]?.late_n ?? 0);
  const taxDue = upcomingInstalment(today, (await businessSetting(businessId, "tax_presumptive")) === "1");
  // 2 Jan 2027 (owner 14:29): "Show": the whole group (this page) or one division's own dashboard.
  const picker = await dashboardChoices(user, period);

  return (
    <div className={styles.page}>
      <DashboardPicker options={picker.options} current={`/dashboard${showYear ? "?period=year" : ""}`} />
      <div className={styles.titleRow}>
        <h1>Dashboard</h1>
        {newOrders > 0 && (
          <p role="status" style={{ background: "#fffbeb", border: "1px solid #fde68a", borderRadius: 8, padding: "10px 14px" }}>
            {newOrders} new online order{newOrders === 1 ? "" : "s"} waiting. <a href="/accounting/online-orders">Open Online orders</a>
          </p>
        )}
        <span className={styles.asAt}>As at {today} · all figures from posted accounts</span>
      </div>

      {backup && (backup.days === null || backup.days >= BACKUP_REMINDER_DAYS) && (
        <p className={`${styles.notice} ${styles.noticeWarn}`}>
          {backup.days === null ? "You have never taken a backup." : `Your last backup was ${backup.days} days ago.`}{" "}
          <Link href="/accounting/backup">Take one now</Link>.
        </p>
      )}
      {papers && papers.expiring + papers.expired > 0 && (
        <p className={`${styles.notice} ${styles.noticeWarn}`}>
          {papers.expired > 0 ? `${papers.expired} paper${papers.expired === 1 ? " has" : "s have"} ended` : ""}
          {papers.expired > 0 && papers.expiring > 0 ? " and " : ""}
          {papers.expiring > 0 ? `${papers.expiring} end${papers.expiring === 1 ? "s" : ""} within 30 days` : ""} (licences, rent agreements).{" "}
          <Link href="/documents/bank-papers">Open Papers for the bank</Link>.
        </p>
      )}
      {qualityOpen > 0 && (
        <p className={`${styles.notice} ${qualityLate > 0 ? styles.noticeWarn : ""}`}>
          {qualityOpen} complaint{qualityOpen === 1 ? "" : "s"} or problem{qualityOpen === 1 ? "" : "s"} open{qualityLate > 0 ? `, ${qualityLate} late` : ""}.{" "}
          <Link href="/quality">Open Complaints and problems</Link>.
        </p>
      )}
      {docsLate > 0 && (
        <p className={`${styles.notice} ${styles.noticeWarn}`}>
          {docsLate} procedure{docsLate === 1 ? "" : "s"} or form{docsLate === 1 ? "" : "s"} past the review date. <Link href="/quality/documents">Open Procedures and forms</Link>.
        </p>
      )}
      {taxDue && (
        <p className={`${styles.notice} ${styles.noticeWarn}`}>
          Advance tax instalment due on {taxDue.due} ({taxDue.days === 0 ? "today" : `${taxDue.days} day${taxDue.days === 1 ? "" : "s"} left`}).{" "}
          <Link href="/accounting/tax">See how much to pay</Link>.
        </p>
      )}
      {sync.pending.length > 0 && (
        <p className={`${styles.notice} ${styles.noticeWarn}`}>
          {sync.pending.length} new record(s) are not in the ledger yet, so profit figures are behind.{" "}
          <Link href="/accounting/reports">Post them from Reports</Link>.
        </p>
      )}
      {needsReview > 0 && (
        <p className={`${styles.notice} ${styles.noticeWarn}`}>
          {needsReview} posted item(s) no longer match their records. <Link href="/accounting/reports">Review on Reports</Link>.
        </p>
      )}
      {user.role === "GROUP_OWNER" && !positions.openingBatchPosted && positions.openingPendingTotal > 0n && (
        <p className={`${styles.notice} ${styles.noticeWarn}`}>
          Opening balances of {inr(positions.openingPendingTotal)} are entered but not posted to the ledger yet.
          The balances below include them. Approve and post them in{" "}
          <Link href="/accounting/opening-balances">Opening Balances</Link> so the ledger and reports agree.
        </p>
      )}

      <h2 className={styles.sectionTitle}>Today</h2>
      <section className={styles.grid}>
        <article className={`${styles.card} ${styles.kpi}`}>
          <p className={styles.kpiLabel}>Net sales today</p>
          <p className={styles.kpiValue}>{inrShort(netSales(day))}</p>
          <p className={styles.kpiNote}>{salesBreakdown(day, inrShort).line}</p>
          {see(`/accounting/budgets/entries?kind=sales&from=${today}&to=${today}`, "Sales entries today")}
          {salesBreakdown(day, inrShort).returnsExceedSales && (
            <p className={styles.kpiNote}>Returns taken back today are more than today&apos;s sales. A return counts on the day the goods come back, even for an older bill. <Link href="/accounting/returns">See the returns</Link></p>
          )}
        </article>
        <article className={`${styles.card} ${styles.kpiGood}`}>
          <p className={styles.kpiLabel}>Operating profit today</p>
          <p className={styles.kpiValue}>{inrShort(day.operating)}</p>
          <p className={styles.kpiNote}>
            Gross profit {inrShort(day.gross)} less running expenses {inrShort(day.runningExpenses)}
            {day.damagedStock > 0n ? ` (gross is after ${inrShort(day.damagedStock)} damaged stock)` : ""}
          </p>
          {see(`/accounting/reports?from=${today}&to=${today}`, "Today's profit report")}
        </article>
        <article className={`${styles.card} ${styles.kpiMoney}`}>
          <p className={styles.kpiLabel}>Cash and bank (business)</p>
          <p className={styles.kpiValue}>{inrShort(totalHeld)}</p>
          <p className={styles.kpiNote}>{businessHeld.length} accounts · details below</p>
          {see("/accounting/account-balances", "Each bank and drawer")}
        </article>
        <article className={`${styles.card} ${styles.kpiMoney}`}>
          <p className={styles.kpiLabel}>Customers owe you</p>
          <p className={styles.kpiValue}>{inrShort(receivables)}</p>
          <p className={styles.kpiNote}>{refundsOwed > 0n ? `You owe customers (returns and credit): ${inrShort(refundsOwed)}` : "Nothing owed to customers"}</p>
          {see("/accounting/customer-ageing", "Who owes, and for how long")}
        </article>
      </section>

      <div className={styles.titleRow} style={{ marginTop: 28 }}>
        <h2 className={styles.sectionTitle} style={{ margin: 0 }}>Profit {periodLabel}</h2>
        <span>
          <Link href="/dashboard">This month</Link>{" · "}
          <Link href="/dashboard?period=year">This financial year</Link>
        </span>
      </div>
      <section className={styles.grid2}>
        <article className={styles.card}>
          <h3 className={styles.cardTitle}>How net profit is worked out</h3>
          <p className={styles.cardHint}>From {from} to {today}. Each line is taken from posted accounts.</p>
          <ul className={styles.flow}>
            <li><span>Sales at selling price</span>{money(f.sales)}</li>
            <li className={styles.minus}><span>Discounts given</span>{money(discountsOnly)}</li>
            <li className={styles.minus}><span>Customer returns</span>{money(f.returns)}</li>
            <li className={`${styles.result}`}><span>Net sales</span>{money(netSales(f))}</li>
            <li className={styles.minus}><span>Cost of the goods sold</span>{money(costOnly)}</li>
            <li className={styles.minus}><span>Damaged and lost stock</span>{money(f.damagedStock)}</li>
            {f.supplierReturnLoss > 0n && (
              <li className={styles.minus}><span>Loss on goods returned to suppliers</span>{money(f.supplierReturnLoss)}</li>
            )}
            <li className={styles.result}>
              <span>Gross profit ({percent(f.gross, netSales(f))})</span>{money(f.gross)}
            </li>
            {running.map((e) => (
              <li key={e.code} className={`${styles.minus} ${styles.indent}`}>
                <span>{e.name}</span>{money(e.amount)}
              </li>
            ))}
            {running.length === 0 && (
              <li className={`${styles.minus} ${styles.indent}`}><span>Running expenses</span>{money(0n)}</li>
            )}
            <li className={styles.result}>
              <span>Operating profit ({percent(f.operating, netSales(f))})</span>{money(f.operating)}
            </li>
            {setup.map((e) => (
              <li key={e.code} className={styles.minus}>
                <span>{e.name} (one-off costs of starting)</span>{money(e.amount)}
              </li>
            ))}
            <li className={`${styles.result} ${styles.resultFinal}`}>
              <span>Net profit</span>{money(f.net)}
            </li>
          </ul>
          {setupAsset > 0n && (
            <p className={styles.cardHint} style={{ marginTop: 10 }}>
              Starting costs of {inr(setupAsset)} are carried as an asset on the balance sheet,
              so they are not taken off profit.
            </p>
          )}
        </article>

        <article className={styles.card}>
          <h3 className={styles.cardTitle}>Money you hold now</h3>
          <p className={styles.cardHint}>
            Current balance of each business account, with opening balances included.
          </p>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr><th>Account</th><th>Opening balance</th><th>Trading since opening</th><th>Balance now</th></tr>
              </thead>
              <tbody>
                {[...positions.banks.map((a) => ({ key: `b${a.id}`, a })), ...positions.cash.map((a) => ({ key: `c${a.id}`, a }))].map(({ key, a }) => (
                  <tr key={key}>
                    <td>{a.label}<span className={styles.sub}>{a.detail}{a.openingPending !== 0n ? " · opening not yet posted" : ""}</span></td>
                    <td>{money(a.opening)}</td>
                    <td>{money(a.trading)}</td>
                    <td>{money(a.balance)}</td>
                  </tr>
                ))}
                <tr className={styles.totalRow}>
                  <td>Total cash and bank</td>
                  <td>{money(businessHeld.reduce((s, a) => s + a.opening, 0n))}</td>
                  <td>{money(businessHeld.reduce((s, a) => s + a.trading, 0n))}</td>
                  <td>{money(totalHeld)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className={styles.cardHint} style={{ marginTop: 6 }}>
            Opening balance = what the business started with on the opening date. Trading = money in
            from sales less money out for purchases, expenses and refunds since then.
          </p>

          <h4 style={{ margin: "18px 0 4px", fontSize: 14 }}>Cash and bank by place</h4>
          <p className={styles.cardHint}>
            Which part of the group, division or branch the money belongs to. Opening balances sit at group level.
          </p>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr><th>Place</th><th>Opening balance</th><th>Trading since opening</th><th>Balance now</th></tr>
              </thead>
              <tbody>
                {byPlace.map((r, i) => (
                  <tr key={i}>
                    <td style={{ paddingLeft: 8 + r.depth * 18 }}>{r.label}</td>
                    <td>{money(r.opening)}</td>
                    <td>{money(r.trading)}</td>
                    <td>{money(r.balance)}</td>
                  </tr>
                ))}
                <tr className={styles.totalRow}>
                  <td>Total</td>
                  <td>{money(byPlace.reduce((s, r) => s + r.opening, 0n))}</td>
                  <td>{money(byPlace.reduce((s, r) => s + r.trading, 0n))}</td>
                  <td>{money(byPlace.reduce((s, r) => s + r.balance, 0n))}</td>
                </tr>
              </tbody>
            </table>
          </div>

          {positions.investorBanks.length > 0 && (
            <>
              <h4 style={{ margin: "18px 0 4px", fontSize: 14 }}>Investor&apos;s own bank accounts</h4>
              <p className={styles.cardHint}>
                Business money that moved through the investor&apos;s account. A negative balance means
                payments made from it are larger than the deposits recorded, so deposits still need to be entered.
              </p>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr><th>Account</th><th>Deposits</th><th>From customers</th><th>Paid out</th><th>Balance</th></tr>
                  </thead>
                  <tbody>
                    {positions.investorBanks.map((a) => (
                      <tr key={a.id}>
                        <td>{a.label}<span className={styles.sub}>{a.detail}</span></td>
                        <td>{inr(a.opening + a.deposits)}</td>
                        <td>{inr(a.received)}</td>
                        <td>{inr(a.paidOut)}</td>
                        <td>{money(a.balance)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </article>
      </section>

      <h2 className={styles.sectionTitle}>This month so far</h2>
      <section className={styles.grid}>
        {(() => {
          const m = scopes[0].figures;
          return (
            <>
              <article className={`${styles.card} ${styles.kpi}`}>
                <p className={styles.kpiLabel}>Net sales</p>
                <p className={styles.kpiValue}>{inrShort(netSales(m))}</p>
                {see(`/accounting/budgets/entries?kind=sales&from=${from}&to=${today}`, "Sales entries")}
              </article>
              <article className={`${styles.card} ${styles.kpiGood}`}>
                <p className={styles.kpiLabel}>Gross profit</p>
                <p className={styles.kpiValue}>{inrShort(m.gross)}</p>
                <p className={styles.kpiNote}>{percent(m.gross, netSales(m))} of net sales</p>
              </article>
              <article className={`${styles.card} ${styles.kpiGood}`}>
                <p className={styles.kpiLabel}>Operating profit</p>
                <p className={styles.kpiValue}>{inrShort(m.operating)}</p>
                <p className={styles.kpiNote}>{percent(m.operating, netSales(m))} of net sales</p>
              </article>
              <article className={`${styles.card} ${styles.kpiGood}`}>
                <p className={styles.kpiLabel}>Net profit</p>
                <p className={styles.kpiValue}>{inrShort(m.net)}</p>
                <p className={styles.kpiNote}>After set-up costs {inrShort(m.setupCosts)}</p>
                {see(`/accounting/reports?from=${from}&to=${today}`, "Profit report")}
              </article>
            </>
          );
        })()}
      </section>

      <h2 className={styles.sectionTitle}>Last 30 days</h2>
      <section className={styles.grid2}>
        <div className={styles.card}>
          <BarChart
            title="Net sales per day (₹)"
            points={daily.map((d) => ({ label: d.date.slice(5), value: toNumber(d.sales) }))}
          />
        </div>
        <div className={styles.card}>
          <BarChart
            title="Operating profit per day (₹)"
            color="#059669"
            points={daily.map((d) => ({ label: d.date.slice(5), value: toNumber(d.operating) }))}
          />
        </div>
      </section>

      <h2 className={styles.sectionTitle}>Profit by place — {periodLabel}</h2>
      <div className={`${styles.card} ${styles.tableWrap}`}>
        <table className={styles.table}>
          <thead>
            <tr><th></th><th>Net sales</th><th>Gross profit</th><th>Operating profit</th><th>Net profit</th></tr>
          </thead>
          <tbody>
            {scopes.map((s) => (
              <tr key={`${s.scope}-${s.divisionId}-${s.branchId}`} style={s.depth === 0 ? { fontWeight: 700 } : undefined}>
                <td style={{ paddingLeft: 10 + s.depth * 18 }}>{s.label}</td>
                <td>{inr(netSales(s.figures))}</td>
                <td>{inr(s.figures.gross)}</td>
                <td>{inr(s.figures.operating)}</td>
                <td>{money(s.figures.net)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2 className={styles.sectionTitle}>Stock, suppliers and investors</h2>
      <section className={styles.grid}>
        <article className={`${styles.card} ${styles.kpiMoney}`}>
          <p className={styles.kpiLabel}>Stock on hand (at cost)</p>
          <p className={styles.kpiValue}>{inrShort(stock)}</p>
          {see("/accounting/stock-value", "Every item with its value")}
        </article>
        <article className={`${styles.card} ${styles.kpiMoney}`}>
          <p className={styles.kpiLabel}>You owe suppliers</p>
          <p className={styles.kpiValue}>{inrShort(payables)}</p>
          {supplierSetoff > 0n && (
            <p className={styles.kpiNote}>After setting off {inrShort(supplierSetoff)} owed by suppliers who also buy from you</p>
          )}
          {see("/accounting/supplier-statement", "Each supplier, and how old")}
        </article>
        <article className={`${styles.card} ${styles.kpiMoney}`}>
          <p className={styles.kpiLabel}>Investor money in the business</p>
          <p className={styles.kpiValue}>{inrShort(investorMoney)}</p>
          <p className={styles.kpiNote}>Treated as capital</p>
          {see("/funding", "Investors and lenders")}
        </article>
      </section>

      <p className={styles.links}>
        <Link href="/accounting/reports">Reports, balance sheet and Excel</Link>
        <Link href="/accounting/returns">Returns and damaged stock</Link>
        <Link href="/accounting/sales">Sales</Link>
      </p>
    </div>
  );
}
