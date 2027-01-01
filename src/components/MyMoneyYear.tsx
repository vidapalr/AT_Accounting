/**
 * Author: Ravi Shanker Vidapalapati
 * Created (1 Jan 2027, owner 1 Jan 13:21 and 13:40, tracker: My money Year statements): My money > Year statements.
 * The owner's tax package for one tax year on one page: profit and loss, balance sheet with the check, portfolio,
 * ITR figures and tax, the Abhiram Group box (the business's banks from its books, and its net value to the owner),
 * and "earlier this year" income from before My money started. Print (save as PDF) or download Excel.
 * Shows data only; the rules are in my-money-year.ts.
 */
import Link from "next/link";

import type { YearPackage } from "@/lib/my-money-year-data";
import { YEAR_LINE_KINDS, YEAR_LINE_WORDS, type Line } from "@/lib/my-money-year";
import { addYearLineAction, removeYearLineAction } from "@/lib/my-money-year-actions";
import { inr } from "@/lib/reports/money";
import { cellTopCompact as cell, fieldFull as field, muted } from "@/lib/ui/styles";
import { Notice, Section, StatTile } from "@/components/ui";
import PrintButton from "@/components/PrintButton";
import SubmitButton from "@/components/SubmitButton";
import ConfirmButton from "@/components/ConfirmButton";

const PAGE = "/accounting/my-money";
const right: React.CSSProperties = { ...cell, textAlign: "right", whiteSpace: "nowrap" };
const strong: React.CSSProperties = { ...right, fontWeight: 700 };
const tiles: React.CSSProperties = { display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", margin: "12px 0" };
const pretty = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
const money = (p: bigint) => (p < 0n ? `−${inr(-p)}` : inr(p));

function Lines({ rows, total, totalLabel, empty }: { rows: Line[]; total: bigint; totalLabel: string; empty: string }) {
  return (
    <table style={{ width: "100%", borderCollapse: "collapse" }}>
      <tbody>
        {rows.length === 0 && <tr><td style={{ ...cell, ...muted }}>{empty}</td><td style={right}>—</td></tr>}
        {rows.map((r, n) => <tr key={n}><td style={cell}>{r.label}{r.note ? <span style={muted}> · {r.note}</span> : null}</td><td style={right}>{money(r.amount)}</td></tr>)}
        <tr><td style={{ ...cell, fontWeight: 700 }}>{totalLabel}</td><td style={strong}>{money(total)}</td></tr>
      </tbody>
    </table>
  );
}

export default function MyMoneyYear({ y, thisYear }: { y: YearPackage; thisYear: number }) {
  const label = `${y.taxYear}-${String((y.taxYear + 1) % 100).padStart(2, "0")}`;
  const lines = y.lines === "needs-157" ? null : y.lines;
  const years = [thisYear, thisYear - 1];
  return (
    <>
      <Section title={`Year statements · tax year ${label}`} aside={<span style={{ display: "flex", gap: 12 }}>
        <PrintButton label="Print or save as PDF" />
        <a className="btn-link" href={`/api/my-money/year?year=${y.taxYear}`}>Download Excel</a>
      </span>}>
        <p style={{ ...muted, marginTop: 0 }}>
          {pretty(y.from)} to {pretty(y.to)}. Figures up to <strong>{pretty(y.asOn)}</strong>
          {y.asOn < y.to ? " (the year is not over: the business profit is what it is so far)" : ""}. New tax regime{y.regime === "NEW" ? "" : " is not set: the regime chosen on the Income tax page is used"}.
          {" "}Other years: {years.map((yr) => <Link key={yr} href={`${PAGE}?tab=year&year=${yr}`} style={{ marginRight: 8 }}>{yr}-{String((yr + 1) % 100).padStart(2, "0")}</Link>)}
        </p>
        <div style={tiles}>
          <StatTile label="Income this year" value={money(y.pnl.totalIncome)} />
          <StatTile label="Spent this year" value={money(y.pnl.totalSpending)} />
          <StatTile label="What I own, less what I owe" value={money(y.balance.netWorth)} />
          <StatTile label={y.tax.balance >= 0n ? "Tax still to pay (estimate)" : "Refund due (estimate)"} value={money(y.tax.balance < 0n ? -y.tax.balance : y.tax.balance)} />
        </div>
      </Section>

      <Section title="1. Profit and loss">
        <h3 style={{ fontSize: 15, margin: "4px 0" }}>Income</h3>
        <Lines rows={y.pnl.income} total={y.pnl.totalIncome} totalLabel="Total income" empty="No income yet" />
        <h3 style={{ fontSize: 15, margin: "14px 0 4px" }}>Spending</h3>
        <Lines rows={y.pnl.spending} total={y.pnl.totalSpending} totalLabel="Total spending" empty="Nothing spent yet in My money" />
        <p style={{ fontWeight: 700, margin: "12px 0 0" }}>{y.pnl.surplus >= 0n ? "Saved this year" : "Spent more than earned"}: {money(y.pnl.surplus < 0n ? -y.pnl.surplus : y.pnl.surplus)}</p>
        {y.pnl.notTaxed.length > 0 && <p style={muted}>Not taxed, shown for the full picture: {y.pnl.notTaxed.map((l) => `${l.label} ${money(l.amount)}`).join(" · ")}.</p>}
        {y.pnl.takenFromBusiness > 0n && <p style={muted}>Taken from Abhiram Group {money(y.pnl.takenFromBusiness)}: not income, because the business profit above already is.</p>}
      </Section>

      <Section title={`2. Balance sheet on ${pretty(y.asOn)}`}>
        <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))" }}>
          <div><h3 style={{ fontSize: 15, margin: "4px 0" }}>What I own</h3><Lines rows={y.balance.assets} total={y.balance.totalAssets} totalLabel="Total" empty="Nothing yet" /></div>
          <div><h3 style={{ fontSize: 15, margin: "4px 0" }}>What I owe</h3><Lines rows={y.balance.liabilities} total={y.balance.totalLiabilities} totalLabel="Total" empty="Nothing owed" /></div>
        </div>
        <p style={{ fontWeight: 700, margin: "12px 0 0" }}>What I own, less what I owe: {money(y.balance.netWorth)}</p>
        {y.check ? (
          <div style={{ marginTop: 12 }}>
            <h3 style={{ fontSize: 15, margin: "4px 0" }}>Check from the My money start ({pretty(y.check.from)}), investments at what was put in</h3>
            <table style={{ width: "100%", borderCollapse: "collapse", maxWidth: 560 }}><tbody>
              <tr><td style={cell}>Worth at the start</td><td style={right}>{money(y.check.opening)}</td></tr>
              <tr><td style={cell}>+ Money in (My money)</td><td style={right}>{money(y.check.income)}</td></tr>
              <tr><td style={cell}>− Spent, with loan interest</td><td style={right}>{money(y.check.spending)}</td></tr>
              {y.proprietor && <tr><td style={cell}>+ Your share of the Abhiram Group profit</td><td style={right}>{money(y.check.businessShare)}</td></tr>}
              {y.check.taxFromBusiness > 0n && <tr><td style={cell}>− Income tax paid from the business</td><td style={right}>{money(y.check.taxFromBusiness)}</td></tr>}
              <tr><td style={{ ...cell, fontWeight: 700 }}>Should be now</td><td style={strong}>{money(y.check.expected)}</td></tr>
              <tr><td style={cell}>Is now</td><td style={right}>{money(y.check.closing)}</td></tr>
              <tr><td style={cell}>+ Investments above what was put in</td><td style={right}>{money(y.check.valueAbovePutIn)}</td></tr>
            </tbody></table>
            {y.check.gap > -100n && y.check.gap < 100n
              ? <Notice tone="ok">Checks out: every rupee from the start is accounted for.</Notice>
              : <Notice tone="warn">Differs by {money(y.check.gap)}. Usually money recorded on one side only: for example money taken from the business written in My money as income but not in the business (or the other way), or an account changed by hand. Look at the accounts&rsquo; statements from {pretty(y.check.from)}.</Notice>}
          </div>
        ) : <p style={muted}>The check starts once My money has a start date.</p>}
      </Section>

      <Section title="3. Portfolio">
        {y.portfolio.length === 0 ? <p style={muted}>No investments.</p> : (
          <div style={{ overflowX: "auto" }}><table style={{ width: "100%", borderCollapse: "collapse", minWidth: 560 }}>
            <thead><tr><th style={cell}>Investment</th><th style={right}>Put in</th><th style={right}>Value</th><th style={right}>Gain</th><th style={right}>Gain %</th><th style={cell}>Value on</th></tr></thead>
            <tbody>
              {y.portfolio.map((v, n) => <tr key={n}><td style={cell}>{v.name}</td><td style={right}>{money(v.putIn)}</td><td style={right}>{money(v.value)}</td><td style={right}>{money(v.gain)}</td><td style={right}>{v.gainPercent === null ? "—" : `${v.gainPercent.toFixed(2)}%`}</td><td style={cell}>{v.valueOn ? pretty(v.valueOn) : "—"}</td></tr>)}
              <tr><td style={{ ...cell, fontWeight: 700 }}>Total</td><td style={strong}>{money(y.portfolioTotal.putIn)}</td><td style={strong}>{money(y.portfolioTotal.value)}</td><td style={strong}>{money(y.portfolioTotal.value - y.portfolioTotal.putIn)}</td><td style={right} /><td style={cell} /></tr>
            </tbody>
          </table></div>
        )}
        <p style={muted}>A gain is taxed only when sold. Whether a sale is short or long term depends on each purchase date (SIP instalments each have their own): the fund statement shows them. Update a value on the Investments tab.</p>
      </Section>

      <Section title="4. Figures for the income-tax return (ITR-3, new regime)">
        <table style={{ width: "100%", borderCollapse: "collapse", maxWidth: 640 }}><tbody>
          <tr><td style={cell}>Salary (after the standard deduction)</td><td style={right}>{money(y.itr.salary)}</td></tr>
          <tr><td style={cell}>Business: Abhiram Group, your share so far{y.proprietor ? "" : " (not yours: the business pays its own tax)"}</td><td style={right}>{money(y.itr.business)}</td></tr>
          <tr><td style={cell}>Other sources: interest, dividends, rent, other</td><td style={right}>{money(y.itr.otherSources)}</td></tr>
          <tr><td style={{ ...cell, fontWeight: 700 }}>Income at slab rates</td><td style={strong}>{money(y.tax.total)}</td></tr>
          <tr><td style={cell}>Tax at slab rates, with rebate and cess</td><td style={right}>{money(y.tax.estimate.total)}</td></tr>
          <tr><td style={cell}>Equity gains: short term {money(y.itr.gains.short)} (20%), long term {money(y.itr.gains.long)} (12.5% above ₹1,25,000)</td><td style={right}>{money(y.tax.gainsTax)}</td></tr>
          <tr><td style={{ ...cell, fontWeight: 700 }}>Total tax</td><td style={strong}>{money(y.tax.totalTax)}</td></tr>
          <tr><td style={cell}>Already paid: TDS on salary {money(y.tax.paid.salaryTds)}, TDS on business {money(y.tax.paid.businessTds)}, advance / self-assessment tax {money(y.tax.paid.challans)}</td><td style={right}>{money(y.tax.paid.total)}</td></tr>
          <tr><td style={{ ...cell, fontWeight: 700 }}>{y.tax.balance >= 0n ? "Still to pay" : "Refund due"}</td><td style={strong}>{money(y.tax.balance < 0n ? -y.tax.balance : y.tax.balance)}</td></tr>
        </tbody></table>
        <p style={muted}>An estimate on the figures so far, for planning; the accountant confirms the return. {y.tax.estimate.basis.replace(/\.+$/, "")}. Surcharge on gains and setting off a loss are left to the return.{y.tax.tdsUnconfirmed ? " TDS is not yet confirmed against the tax statement (26AS)." : ""}</p>
      </Section>

      {y.proprietor && (
        <Section title="Abhiram Group (from the business books)">
          <table style={{ width: "100%", borderCollapse: "collapse", maxWidth: 640 }}><tbody>
            {y.banks.length === 0 && <tr><td style={{ ...cell, ...muted }}>No business bank accounts</td><td style={right}>—</td></tr>}
            {y.banks.map((b) => <tr key={b.id}><td style={cell}>{b.label} <span style={muted}>· {b.bank} •••• {b.last4}</span></td><td style={right}>{money(b.balance)}</td></tr>)}
          </tbody></table>
          <p style={{ margin: "10px 0 0" }}>Net value to you: <strong>{y.equityNow === null ? "—" : money(y.equityNow)}</strong> <span style={muted}>(what the business owns less what it owes, less the investors&rsquo; money and their profit shares). Only this figure is in your balance sheet, so the business banks are not counted twice.</span></p>
        </Section>
      )}

      <Section title="Earlier this year (before My money started)">
        <p style={{ ...muted, marginTop: 0 }}>Income of this tax year from before {y.start ? pretty(y.start) : "the My money start"}: bank interest, dividends, funds or shares sold, rent. It counts in the profit and loss and the return only; account balances do not change (that money is in the starting balances).</p>
        {lines === null ? <Notice tone="warn">Adding earlier income needs the database step <strong>157_my_money_year_lines</strong>. Paste it in the phpMyAdmin SQL tab, then reload.</Notice> : (
          <>
            {lines.length > 0 && (
              <table style={{ width: "100%", borderCollapse: "collapse", marginBottom: 12 }}><tbody>
                {lines.map((l) => (
                  <tr key={l.id}>
                    <td style={cell}>{YEAR_LINE_WORDS[l.kind]}{l.note ? <span style={muted}> · {l.note}</span> : null}{l.receivedOn ? <span style={muted}> · {pretty(l.receivedOn)}</span> : null}</td>
                    <td style={right}>{money(l.amount)}</td>
                    <td style={{ ...cell, width: 1 }}>
                      <form action={removeYearLineAction}><input type="hidden" name="id" value={l.id} /><input type="hidden" name="tax_year" value={y.taxYear} />
                        <ConfirmButton label="Remove" question="Remove this line from the year statements?" /></form>
                    </td>
                  </tr>
                ))}
              </tbody></table>
            )}
            <form action={addYearLineAction} style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", alignItems: "end" }}>
              <input type="hidden" name="tax_year" value={y.taxYear} />
              <label style={{ display: "grid", gap: 4 }}><span style={{ fontWeight: 600 }}>What</span>
                <select name="kind" style={field} defaultValue="INTEREST_SAVINGS">{YEAR_LINE_KINDS.map((k) => <option key={k} value={k}>{YEAR_LINE_WORDS[k]}</option>)}</select></label>
              <label style={{ display: "grid", gap: 4 }}><span style={{ fontWeight: 600 }}>Amount (₹)</span>
                <input name="amount" required inputMode="decimal" placeholder="329" style={field} /></label>
              <label style={{ display: "grid", gap: 4 }}><span style={{ fontWeight: 600 }}>Date (optional)</span>
                <input name="received_on" type="date" min={y.from} max={y.start ?? y.asOn} style={field} /></label>
              <label style={{ display: "grid", gap: 4 }}><span style={{ fontWeight: 600 }}>From (optional)</span>
                <input name="note" maxLength={300} placeholder="Canara savings" style={field} /></label>
              <div><SubmitButton label="Add" /></div>
            </form>
            <p style={muted}>A loss on a sale: type it below zero, for example -1500.</p>
          </>
        )}
      </Section>
    </>
  );
}
