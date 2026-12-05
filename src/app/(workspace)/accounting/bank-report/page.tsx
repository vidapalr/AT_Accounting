import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { scopeOf } from "@/lib/scope";
import PrintHeader from "@/components/PrintHeader";
import PrintButton from "@/components/PrintButton";
import { Badge, EmptyState, Field, Notice, PageHeader, ResultNotice, Section, StatTile } from "@/components/ui";
import { bigButton, cell, fieldFull, formGrid, muted } from "@/lib/ui/styles";
import { inrShort, todayInIndia } from "@/lib/reports/money";
import { dmy } from "@/lib/format";
import { loadActuals } from "@/lib/bank-report/data";
import { buildReport, COST_ROWS, inputsFromJson, nextFinancialYearStart, type YearFigures } from "@/lib/bank-report/engine";
import { removeBankReportAction, reviewBankReportAction, saveBankReportAction } from "@/lib/bank-report-actions";

type Props = { searchParams: Promise<{ id?: string; result?: string }> };
type Row = RowDataPacket & Record<string, string | number | null>;

const MESSAGES = {
  saved: { tone: "ok", text: "Saved. The report below now follows these figures." },
  reviewed: { tone: "ok", text: "Marked as reviewed by the accountant." },
  unreviewed: { tone: "info", text: "Review tick taken off." },
  removed: { tone: "info", text: "Report removed from the list." },
  missing: { tone: "error", text: "That report was not found." },
  "not-allowed": { tone: "error", text: "Only the owner or the accountant (for the whole group) can change this report." },
  "no-table": { tone: "error", text: "The report could not be saved yet: run database file 121_bank_reports.sql in phpMyAdmin first." },
} as const;

const num: React.CSSProperties = { ...cell, textAlign: "right", whiteSpace: "nowrap" };
const head: React.CSSProperties = { ...num, background: "#f8fafc", fontWeight: 600 };
const pctText = (bp: number) => `${(bp / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const ratioText = (r: number | null) => (r === null ? "—" : r.toFixed(2));
const money = (p: bigint | null) => (p === null ? "—" : inrShort(p));

/** One table, a column per year: actual first, then each projected year marked as a projection. */
function YearTable({ years, rows }: { years: YearFigures[]; rows: Array<[string, (y: YearFigures) => ReactNode, boolean?]> }) {
  return (
    <div style={{ overflowX: "auto" }}>
      <table style={{ borderCollapse: "collapse", width: "100%", fontSize: 14 }}>
        <thead>
          <tr>
            <th style={{ ...head, textAlign: "left" }}>Figures in ₹</th>
            {years.map((y) => (
              <th key={y.label} style={head}>
                {y.label}
                <div style={{ fontWeight: 400, fontSize: 12, color: y.projected ? "#b45309" : "#166534" }}>{y.projected ? "Projection" : "From the books"}</div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, value, strong]) => (
            <tr key={label}>
              <td style={{ ...cell, fontWeight: strong ? 600 : 400 }}>{label}</td>
              {years.map((y) => <td key={y.label} style={{ ...num, fontWeight: strong ? 600 : 400 }}>{value(y)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

async function Content({ searchParams }: Props) {
  const user = await requireAccess("reports");
  const biz = user.legal_business_id;
  const q = await searchParams;
  const canEdit = (user.role === "GROUP_OWNER" || user.role === "ACCOUNTANT") && scopeOf(user).all;
  const today = todayInIndia();

  let saved: Row[] = [];
  let tableReady = true;
  try {
    [saved] = await db.execute<Row[]>(
      `SELECT r.id, r.title, r.inputs_json, DATE_FORMAT(r.reviewed_at, '%Y-%m-%d') AS reviewed_on, u.full_name AS reviewer,
              DATE_FORMAT(COALESCE(r.updated_at, r.created_at), '%Y-%m-%d') AS changed_on
         FROM acct_bank_reports r LEFT JOIN acct_app_users u ON u.id = r.reviewed_by
        WHERE r.legal_business_id = ? AND r.status = 'ACTIVE' ORDER BY r.id DESC`,
      [biz]
    );
  } catch (e) {
    if ((e as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw e;
    tableReady = false;
  }
  const wantNew = q.id === "new";
  const current = wantNew ? undefined : saved.find((r) => String(r.id) === q.id) ?? (q.id ? undefined : saved[0]);
  const inputs = inputsFromJson(current ? String(current.inputs_json) : null, nextFinancialYearStart(today));
  const actuals = await loadActuals(biz, today);
  const report = buildReport(actuals, inputs);
  const [y0, ...future] = report.years;
  const last = future[future.length - 1];
  const reviewed = Boolean(current?.reviewed_on);

  const costRows = Array.from({ length: COST_ROWS }, (_, k) => inputs.costLines[k] ?? null);
  const rupeesValue = (p: bigint | null) => (p && p > 0n ? String(p / 100n) : "");

  return (
    <main style={{ maxWidth: 1180 }}>
      <style>{`@media print { aside, form, details, [data-noprint] { display: none !important; } main { padding: 0 !important; } }`}</style>
      <PrintHeader title={`Project report: ${current ? String(current.title) : inputs.purpose || "Bank loan"}`} subtitle={`Past figures from the books up to ${dmy(today)}; later years are projections`} />
      <PageHeader
        title="Bank project report"
        intro="Project report (DPR) and CMA figures for a bank loan. Past figures come from your books and cannot be typed over; every later year is a projection from the assumptions below."
        actions={<span data-noprint><PrintButton /></span>}
      />
      <ResultNotice result={q.result} messages={MESSAGES} />
      {!tableReady && <Notice tone="warn">Run database file <strong>121_bank_reports.sql</strong> in phpMyAdmin to save reports. You can still try figures below.</Notice>}

      <Section title="Saved reports" aside={canEdit && tableReady ? <Link href="/accounting/bank-report?id=new">Start a new report</Link> : undefined}>
        {saved.length === 0 ? (
          <EmptyState>No report saved yet. Fill in the loan details below and press Save.</EmptyState>
        ) : (
          <ul data-noprint style={{ margin: 0, paddingLeft: 18, lineHeight: 1.9 }}>
            {saved.map((r) => (
              <li key={String(r.id)}>
                <Link href={`/accounting/bank-report?id=${r.id}`} style={{ fontWeight: current?.id === r.id ? 700 : 400 }}>{String(r.title)}</Link>{" "}
                <span style={muted}>changed {dmy(String(r.changed_on))}</span>{" "}
                {r.reviewed_on ? <Badge tone="ok">Reviewed</Badge> : <Badge tone="wait">Not reviewed</Badge>}
              </li>
            ))}
          </ul>
        )}
      </Section>

      {canEdit && (
        <form action={saveBankReportAction}>
          <input type="hidden" name="id" value={current ? String(current.id) : ""} />
          <Section title="1. The loan">
            <div style={formGrid}>
              <Field label="Name of this report"><input name="title" defaultValue={current ? String(current.title) : ""} placeholder="e.g. Kukatpally branch loan" style={fieldFull} /></Field>
              <Field label="What the loan is for"><input name="purpose" defaultValue={inputs.purpose} placeholder="e.g. Open a new pharmacy branch" style={fieldFull} /></Field>
              <Field label="Loan amount asked (₹)"><input name="loan_amount" inputMode="decimal" defaultValue={rupeesValue(inputs.loanAmount)} style={fieldFull} /></Field>
              <Field label="Interest a year (%)"><input name="rate" inputMode="decimal" defaultValue={pctText(inputs.rateBp)} style={fieldFull} /></Field>
              <Field label="Loan period (months)"><input name="tenure_months" inputMode="numeric" defaultValue={inputs.tenureMonths} style={fieldFull} /></Field>
              <Field label="Interest-only months at the start" hint="Banks call it moratorium; 0 if none"><input name="moratorium_months" inputMode="numeric" defaultValue={inputs.moratoriumMonths} style={fieldFull} /></Field>
              <Field label="Your own money put in (₹)"><input name="own_money" inputMode="decimal" defaultValue={rupeesValue(inputs.ownMoney)} style={fieldFull} /></Field>
            </div>
          </Section>

          <Section title="2. What the money will be spent on">
            <p style={muted}>Things that last (fit-out, furniture, machines) are &quot;Asset&quot;; stock and day-to-day money are &quot;Working money&quot;. Leave unused rows empty.</p>
            <table style={{ borderCollapse: "collapse", width: "100%" }}>
              <thead><tr><th style={{ ...cell, textAlign: "left" }}>Item</th><th style={{ ...cell, textAlign: "left" }}>Amount (₹)</th><th style={{ ...cell, textAlign: "left" }}>Kind</th></tr></thead>
              <tbody>
                {costRows.map((c, k) => (
                  <tr key={k}>
                    <td style={cell}><input name={`cost_label_${k}`} defaultValue={c?.label ?? ""} aria-label={`Item ${k + 1}`} style={fieldFull} /></td>
                    <td style={cell}><input name={`cost_amount_${k}`} inputMode="decimal" defaultValue={rupeesValue(c?.amount ?? null)} aria-label={`Amount ${k + 1}`} style={fieldFull} /></td>
                    <td style={cell}>
                      <select name={`cost_kind_${k}`} defaultValue={c?.kind ?? "FIXED"} aria-label={`Kind ${k + 1}`} style={fieldFull}>
                        <option value="FIXED">Asset</option>
                        <option value="WORKING">Working money</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>

          <Section title="3. Your guesses for the coming years">
            <div style={formGrid}>
              <Field label="Extra sales a year from this project (₹)" hint="e.g. what the new branch will sell in its first year"><input name="project_sales" inputMode="decimal" defaultValue={rupeesValue(inputs.projectSales)} style={fieldFull} /></Field>
              <Field label="Sales growth each year (%)"><input name="sales_growth" inputMode="decimal" defaultValue={pctText(inputs.salesGrowthBp)} style={fieldFull} /></Field>
              <Field label="Running costs growth each year (%)"><input name="expense_growth" inputMode="decimal" defaultValue={pctText(inputs.expenseGrowthBp)} style={fieldFull} /></Field>
              <Field label="Gross margin (%)" hint={`Empty = what your books show${y0.sales > 0n ? ` (${pctText(Number(((y0.sales - y0.costOfGoods) * 10000n) / y0.sales))}%)` : ""}`}>
                <input name="gross_margin" inputMode="decimal" defaultValue={inputs.grossMarginBp === null ? "" : pctText(inputs.grossMarginBp)} style={fieldFull} />
              </Field>
              {actuals.months === 0 && (
                <>
                  <Field label="First-year sales (₹)" hint="The books have no sales yet"><input name="first_year_sales" inputMode="decimal" defaultValue={rupeesValue(inputs.firstYearSales)} style={fieldFull} /></Field>
                  <Field label="Running costs a month (₹)" hint="Rent, salaries, power..."><input name="monthly_running_costs" inputMode="decimal" defaultValue={rupeesValue(inputs.monthlyRunningCosts)} style={fieldFull} /></Field>
                </>
              )}
            </div>
            <details style={{ marginTop: 12 }}>
              <summary>More settings (the accountant may change these)</summary>
              <div style={{ ...formGrid, marginTop: 12 }}>
                <Field label="Years to project"><input name="years" inputMode="numeric" defaultValue={inputs.years} style={fieldFull} /></Field>
                <Field label="Projection starts"><select name="starts_on" defaultValue={inputs.startsOn} style={fieldFull}>
                  {[0, 1, 2].map((k) => { const s = `${Number(nextFinancialYearStart(today).slice(0, 4)) - 1 + k}-04-01`; return <option key={s} value={s}>1 April {s.slice(0, 4)}</option>; })}
                </select></Field>
                <Field label="Wear on assets a year (%)" hint="Depreciation, reducing balance"><input name="depreciation" inputMode="decimal" defaultValue={pctText(inputs.depreciationBp)} style={fieldFull} /></Field>
                <Field label="Income tax on profit (%)"><input name="tax" inputMode="decimal" defaultValue={pctText(inputs.taxBp)} style={fieldFull} /></Field>
                <Field label="Days of stock held" hint="Empty = from the books"><input name="stock_days" inputMode="numeric" defaultValue={inputs.stockDays ?? ""} style={fieldFull} /></Field>
                <Field label="Days customers take to pay" hint="Empty = from the books"><input name="debtor_days" inputMode="numeric" defaultValue={inputs.debtorDays ?? ""} style={fieldFull} /></Field>
                <Field label="Days we take to pay suppliers" hint="Empty = from the books"><input name="creditor_days" inputMode="numeric" defaultValue={inputs.creditorDays ?? ""} style={fieldFull} /></Field>
              </div>
            </details>
          </Section>
          <button type="submit" className="btn-link btn-link-primary" style={bigButton}>{current ? "Save changes" : "Save report"}</button>
          {current && <span style={{ ...muted, marginLeft: 12 }}>Saving any change takes off the accountant&apos;s review tick.</span>}
        </form>
      )}

      <Section title="Report">
        <p style={muted}>{report.baseNote} Figures in whole rupees.</p>
        {report.warnings.map((w) => <Notice key={w} tone="warn">{w}</Notice>)}
        {current && (
          <div data-noprint style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", margin: "8px 0 16px" }}>
            {reviewed
              ? <Badge tone="ok">Reviewed by {String(current.reviewer ?? "the accountant")} on {dmy(String(current.reviewed_on))}</Badge>
              : <Badge tone="wait">Not yet reviewed by the accountant: do not send to the bank</Badge>}
            {canEdit && (
              <form action={reviewBankReportAction}>
                <input type="hidden" name="id" value={String(current.id)} />
                {reviewed && <input type="hidden" name="undo" value="1" />}
                <button type="submit" className="btn-link">{reviewed ? "Take off review tick" : "I have checked these figures"}</button>
              </form>
            )}
          </div>
        )}
        {reviewed && <p className="print-only" style={muted}>Reviewed by {String(current?.reviewer ?? "")} on {dmy(String(current?.reviewed_on))}.</p>}

        <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", margin: "12px 0" }}>
          <StatTile label="Loan asked" value={inrShort(inputs.loanAmount)} />
          <StatTile label="Monthly instalment" value={report.emi > 0n ? inrShort(report.emi) : "—"} note={inputs.moratoriumMonths > 0 ? `after ${inputs.moratoriumMonths} interest-only months` : undefined} />
          <StatTile label="Average DSCR" value={ratioText(report.averageDscr)} note="banks want 1.25 or more" />
          <StatTile label={`Sales in ${last?.label ?? "last year"}`} value={last ? inrShort(last.sales) : "—"} note="projection" />
        </div>

        <h3>Project at a glance</h3>
        <table style={{ borderCollapse: "collapse", width: "100%", maxWidth: 720 }}>
          <tbody>
            <tr><td style={cell}>Purpose</td><td style={cell}>{inputs.purpose || "—"}</td></tr>
            <tr><td style={cell}>Loan asked</td><td style={num}>{inrShort(inputs.loanAmount)}</td></tr>
            <tr><td style={cell}>Interest</td><td style={num}>{pctText(inputs.rateBp)}% a year</td></tr>
            <tr><td style={cell}>Period</td><td style={num}>{inputs.tenureMonths} months{inputs.moratoriumMonths ? `, first ${inputs.moratoriumMonths} interest only` : ""}</td></tr>
            <tr><td style={cell}>Monthly instalment (EMI)</td><td style={num}>{money(report.emi > 0n ? report.emi : null)}</td></tr>
            <tr><td style={cell}>Average / lowest DSCR</td><td style={num}>{ratioText(report.averageDscr)} / {ratioText(report.minimumDscr)}</td></tr>
          </tbody>
        </table>

        <h3>Cost of the project and how it is paid for</h3>
        {inputs.costLines.length === 0 ? <p style={muted}>No project cost typed yet.</p> : (
          <table style={{ borderCollapse: "collapse", width: "100%", maxWidth: 720 }}>
            <tbody>
              {inputs.costLines.map((c) => <tr key={c.label}><td style={cell}>{c.label} <span style={muted}>({c.kind === "FIXED" ? "asset" : "working money"})</span></td><td style={num}>{inrShort(c.amount)}</td></tr>)}
              <tr><td style={{ ...cell, fontWeight: 600 }}>Total project cost</td><td style={{ ...num, fontWeight: 600 }}>{inrShort(report.projectCost)}</td></tr>
              <tr><td style={cell}>Bank loan</td><td style={num}>{inrShort(inputs.loanAmount)}</td></tr>
              <tr><td style={cell}>Own money (promoter&apos;s share)</td><td style={num}>{inrShort(inputs.ownMoney)}</td></tr>
              <tr><td style={cell}>Own share of the project</td><td style={num}>{report.projectCost > 0n ? `${(Number((inputs.ownMoney * 1000n) / report.projectCost) / 10).toFixed(1)}%` : "—"}</td></tr>
            </tbody>
          </table>
        )}

        <h3>Profit statement (CMA Form II, operating statement)</h3>
        <YearTable years={report.years} rows={[
          ["Net sales", (y) => money(y.sales), true],
          ["Cost of goods sold", (y) => money(y.costOfGoods)],
          ["Gross profit", (y) => money(y.gross), true],
          ["Running costs", (y) => money(y.expenses)],
          ["Profit before interest, wear and tax", (y) => money(y.ebitda)],
          ["Depreciation", (y) => money(y.depreciation)],
          ["Interest", (y) => money(y.interest)],
          ["Profit before tax", (y) => money(y.pbt), true],
          ["Income tax", (y) => (y.projected ? money(y.tax) : "—")],
          ["Profit after tax", (y) => (y.projected ? money(y.pat) : "—"), true],
        ]} />

        <h3>Balance sheet (CMA Form III)</h3>
        <YearTable years={report.years} rows={[
          ["Fixed assets (after wear)", (y) => money(y.fixedAssets)],
          ["Stock", (y) => money(y.inventory)],
          ["Money customers owe", (y) => money(y.receivables)],
          ["Other current assets", (y) => money(y.otherCurrentAssets)],
          ["Deposits and other assets", (y) => money(y.otherAssets)],
          ["Cash and bank", (y) => money(y.cash)],
          ["Total assets", (y) => money(y.totalAssets), true],
          ["Owner's funds (net worth)", (y) => money(y.netWorth)],
          ["This bank loan", (y) => money(y.termLoan)],
          ["Other loans", (y) => money(y.otherLoans)],
          ["Owed to suppliers", (y) => money(y.payables)],
          ["Other current liabilities", (y) => money(y.otherCurrentLiabilities)],
          ["Total liabilities and funds", (y) => money(y.totalLiabilities), true],
        ]} />

        <h3>Cash flow (CMA Form VI, funds flow)</h3>
        <YearTable years={future} rows={[
          ["Profit after tax", (y) => money(y.flow?.profit ?? null)],
          ["Add back depreciation", (y) => money(y.flow?.depreciation ?? null)],
          ["More (−) or less (+) money in stock, dues and credit", (y) => money(y.flow?.workingCapital ?? null)],
          ["Spent on assets", (y) => money(y.flow?.capex ?? null)],
          ["Bank loan received", (y) => money(y.flow?.loanIn ?? null)],
          ["Own money put in", (y) => money(y.flow?.ownIn ?? null)],
          ["Loan repaid", (y) => money(y.flow?.repaid ?? null)],
          ["Change in cash", (y) => money(y.flow?.net ?? null), true],
          ["Cash at year end", (y) => money(y.cash), true],
        ]} />

        <h3>Loan repayment</h3>
        <div style={{ overflowX: "auto" }}>
          <table style={{ borderCollapse: "collapse", width: "100%", maxWidth: 820 }}>
            <thead><tr><th style={{ ...head, textAlign: "left" }}>Year</th><th style={head}>Owed at start</th><th style={head}>Interest</th><th style={head}>Repaid</th><th style={head}>Owed at end</th></tr></thead>
            <tbody>
              {report.repayment.map((r) => (
                <tr key={r.label}><td style={cell}>{r.label}</td><td style={num}>{money(r.opening)}</td><td style={num}>{money(r.interest)}</td><td style={num}>{money(r.principal)}</td><td style={num}>{money(r.closing)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        {report.repayment.length > 0 && report.repayment[report.repayment.length - 1].closing > 0n && (
          <p style={muted}>The loan runs past the last projected year; {inrShort(report.repayment[report.repayment.length - 1].closing)} is still owed then.</p>
        )}

        <h3>Ratios the bank checks</h3>
        <YearTable years={report.years} rows={[
          ["DSCR (profit, wear and interest ÷ interest and repayment)", (y) => ratioText(y.dscr), true],
          ["Current ratio (current assets ÷ current liabilities)", (y) => ratioText(y.currentRatio)],
          ["Debt to equity (loans ÷ owner's funds)", (y) => ratioText(y.debtEquity)],
          ["TOL / TNW (all outside money ÷ owner's funds)", (y) => ratioText(y.tolTnw)],
          ["Net profit on sales (%)", (y) => (y.netMarginPct === null ? "—" : `${y.netMarginPct}%`)],
          ["Break-even sales", (y) => money(y.breakEvenSales)],
        ]} />

        <h3>Working capital assessment (CMA Forms IV and V)</h3>
        <YearTable years={report.years} rows={[
          ["Total current assets", (y) => money(y.currentAssets)],
          ["Current liabilities other than bank borrowing", (y) => money(y.payables + y.otherCurrentLiabilities)],
          ["Working capital gap", (y) => money(y.wcGap), true],
          ["Own margin (25% of current assets)", (y) => money(y.ownMargin)],
          ["Most the bank can lend for working capital (MPBF, second method)", (y) => money(y.mpbf), true],
        ]} />

        <p style={{ ...muted, marginTop: 16 }}>
          How this is worked out: the actual year is the last 12 months of posted entries (scaled up when the books are younger), and the position on {dmy(today)}.
          Each projected year grows sales and running costs by the rates above, keeps the gross margin, holds stock and credit for the days above, and takes interest and repayment from the loan table.
          Cash is what is left after all of that, so the balance sheet always balances. Set-up costs paid once are not treated as a yearly cost.
        </p>
        {current && canEdit && (
          <form action={removeBankReportAction} data-noprint style={{ marginTop: 16 }}>
            <input type="hidden" name="id" value={String(current.id)} />
            <button type="submit" className="btn-link">Remove this report from the list</button>
          </form>
        )}
      </Section>
    </main>
  );
}

export default function Page(props: Props) {
  return <Suspense fallback={<p>Loading…</p>}><Content {...props} /></Suspense>;
}
