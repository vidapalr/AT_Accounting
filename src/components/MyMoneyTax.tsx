/**
 * Author: Ravi Shanker Vidapalapati
 * Created (22 Dec 2026, tracker 1.76): My money > Business and tax. What the business has given you this tax year
 * (your share of the profit after the investors, money put in and taken out) and your own income tax for the year:
 * Form 16 salary + your profit share + other income, less tax already deducted or paid. An estimate for planning.
 */
import Link from "next/link";

import ConfirmButton from "@/components/ConfirmButton";
import Form16Form from "@/components/Form16Form";
import { Notice, Section, StatTile } from "@/components/ui";
import type { BusinessForOwner, Form16Row } from "@/lib/my-money-business-data";
import type { PersonalTax } from "@/lib/my-money-tax";
import { removeForm16Action, type Form16Text } from "@/lib/my-money-tax-actions";
import { inr } from "@/lib/reports/money";
import { taxYearLabel } from "@/lib/tax/tax-year";
import { cellTopCompact as cell, muted } from "@/lib/ui/styles";

type Tax = PersonalTax & { regime: string; proprietor: boolean; statementRead: string | null; next: { due: string; amount: bigint } | null; advanceNotRequired: boolean };

const tiles: React.CSSProperties = { display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", margin: "12px 0" };
const right: React.CSSProperties = { ...cell, textAlign: "right", whiteSpace: "nowrap" };
const pretty = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
const text = (p: bigint) => (p === 0n ? "" : `${p / 100n}${p % 100n ? `.${String(p % 100n).padStart(2, "0")}` : ""}`);
const asText = (f: Form16Row): Form16Text => ({
  employerName: f.employerName, employerTan: f.employerTan ?? "", periodFrom: f.periodFrom ?? "", periodTo: f.periodTo ?? "",
  grossSalary: text(f.grossSalary), exemptions: text(f.exemptions), standardDeduction: text(f.standardDeduction), otherDeductions: text(f.otherDeductions), taxableSalary: text(f.taxableSalary), tds: text(f.tds),
});

export default function MyMoneyTax({ year, thisYear, b, form16s, tax, editId, message }: {
  year: number; thisYear: number; b: BusinessForOwner; form16s: Form16Row[] | "needs-150"; tax: Tax | null; editId: number | null; message: string;
}) {
  const base = "/accounting/my-money?tab=tax";
  const editing = Array.isArray(form16s) ? form16s.find((f) => f.id === editId) : undefined;
  return (
    <>
      <p style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <strong>Tax year {taxYearLabel(year)}</strong>
        <Link href={`${base}&year=${year - 1}`}>← {taxYearLabel(year - 1)}</Link>
        {year < thisYear && <Link href={`${base}&year=${year + 1}`}>{taxYearLabel(year + 1)} →</Link>}
      </p>
      {message === "saved" && <Notice tone="ok">Form 16 saved.</Notice>}
      {message === "saved-other" && <Notice tone="ok">Form 16 saved under {taxYearLabel(year)}, the year of its period. You are now looking at {taxYearLabel(year)}.</Notice>}
      {message === "removed" && <Notice tone="ok">Form 16 taken off this year.</Notice>}
      {message && !["saved", "saved-other", "removed"].includes(message) && <Notice tone="error">{message.slice(0, 400)}</Notice>}

      <Section title="What the business gave you">
        {!b.started ? <p style={muted}>This tax year has not started yet.</p> : (
          <>
            <div style={tiles}>
              <StatTile label={`Your share of the profit (to ${pretty(b.upTo)})`} value={inr(b.yourShare)} note={`Net profit ${inr(b.netProfit)} − investors ${inr(b.investorShares)}`} />
              <StatTile label="Your share for the whole year (projected)" value={inr(b.projectedShare)} note={b.projectedPart > 0 ? `From ${Math.round(b.projectedPart * 100)}% of the year so far` : undefined} />
              <StatTile label="Taken out by you" value={inr(b.takenOut)} note="Owner money taken and shop cash taken home" />
              <StatTile label="Profit not taken out yet" value={inr(b.notTakenYet)} note={b.notTakenYet < 0n ? "You took out more than your profit so far" : "Stays in the business as your capital"} />
            </div>
            <div style={tiles}>
              <StatTile label="Money you put in" value={inr(b.putIn)} />
              <StatTile label="Business costs you paid yourself" value={inr(b.costsYouPaid)} note="Bills and expenses paid from your own pocket" />
              <StatTile label="Written in My money as salary or drawings" value={inr(b.salaryEntries + b.drawingEntries)} note="Your own note of the same money; not taken off again" />
            </div>
            {b.shareProblems.length > 0 && <Notice tone="warn">Some investor agreements could not be read, so your share may look higher than it is: {b.shareProblems.join(" ")}</Notice>}
            <p style={muted}>
              For a proprietor, money you take from the business (as &ldquo;salary&rdquo; or drawings) is your own profit coming out, not extra income: it is shown above but never counted again in the tax below.
            </p>
          </>
        )}
      </Section>

      <Section title="Form 16 from an employer">
        {form16s === "needs-150" ? (
          <Notice tone="warn">Form 16 needs the new database step <strong>150_personal_form16</strong>. Paste it in the phpMyAdmin SQL tab, then reload.</Notice>
        ) : (
          <>
            {form16s.length === 0 ? <p style={muted}>No Form 16 for {taxYearLabel(year)}. If you had a salary this year, add it below.</p> : (
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 560 }}>
                  <thead><tr><th style={cell}>Employer</th><th style={right}>Taxable salary</th><th style={right}>TDS</th><th style={cell}>PDF</th><th style={cell}></th></tr></thead>
                  <tbody>{form16s.map((f) => (
                    <tr key={f.id}>
                      <td style={cell}>{f.employerName}{f.employerTan ? <div style={muted}>TAN {f.employerTan}{f.periodFrom && f.periodTo ? ` · ${pretty(f.periodFrom)} to ${pretty(f.periodTo)}` : ""}</div> : null}</td>
                      <td style={right}>{inr(f.taxableSalary)}</td>
                      <td style={right}>{inr(f.tds)}</td>
                      <td style={cell}>{f.hasFile ? <a href={`/api/my-money/form16/${f.id}`} target="_blank" rel="noreferrer">Open</a> : <span style={muted}>—</span>}</td>
                      <td style={cell}>
                        <Link href={`${base}&year=${year}&f16edit=${f.id}`}>Change</Link>{" "}
                        <form action={removeForm16Action} style={{ display: "inline" }}>
                          <input type="hidden" name="id" value={f.id} /><input type="hidden" name="tax_year" value={year} />
                          <ConfirmButton label="Remove" question="Take this Form 16 off this year? Your tax will be worked out again without it." />
                        </form>
                      </td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
            <h3 style={{ marginTop: 16 }}>{editing ? `Change Form 16 from ${editing.employerName}` : "Add a Form 16"}</h3>
            <Form16Form key={editing?.id ?? "new"} taxYear={year} id={editing?.id} start={editing ? asText(editing) : undefined} />
          </>
        )}
      </Section>

      {tax && (
        <Section title={`Your income tax for ${taxYearLabel(year)} (estimate)`}>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", maxWidth: 640 }}>
              <tbody>
                {/* Review D33-02 (23 Dec 2026): salary for the year from every Form 16 together, one standard deduction. */}
                <tr><td style={cell}>Salary for the year (less exempt allowances), every Form 16 together</td><td style={right}>{inr(tax.salaryDetail.income)}</td></tr>
                <tr><td style={cell}>Less: standard deduction, once for the year</td><td style={right}>−{inr(tax.salaryDetail.standardDeduction)}</td></tr>
                {tax.salaryDetail.otherDeductions > 0n && <tr><td style={cell}>Less: professional tax and other salary deductions (old regime)</td><td style={right}>−{inr(tax.salaryDetail.otherDeductions)}</td></tr>}
                <tr><td style={cell}>Taxable salary{tax.salaryDetail.byCertificates !== tax.salary ? <div style={muted}>Your Form 16s add up to {inr(tax.salaryDetail.byCertificates)} on their own: each employer took its own standard deduction{tax.salaryDetail.otherDeductions === 0n ? " or other deductions" : ""}. Only one is allowed for the year.</div> : null}</td><td style={right}>{inr(tax.salary)}</td></tr>
                <tr><td style={cell}>Business profit, your share for the year{tax.proprietor ? "" : " (not yours to add: see below)"}</td><td style={right}>{inr(tax.business)}</td></tr>
                <tr><td style={cell}>Other income in My money (rent, interest, other)</td><td style={right}>{inr(tax.other)}</td></tr>
                <tr><td style={{ ...cell, fontWeight: 700 }}>Total income</td><td style={{ ...right, fontWeight: 700 }}>{inr(tax.total)}</td></tr>
                <tr><td style={cell}>Tax on it <div style={muted}>{tax.estimate.basis}</div></td><td style={right}>{inr(tax.estimate.total)}</td></tr>
                <tr><td style={cell}>Less: TDS on salary{tax.tdsChecks.filter((c) => c.kind === "EMPLOYER" && c.note).map((c, i) => <div key={i} style={{ color: "#92400e" }}>{c.employer}: {c.note}</div>)}</td><td style={right}>−{inr(tax.paid.salaryTds)}</td></tr>
                <tr><td style={cell}>Less: other TDS in the tax statement{tax.proprietor && !tax.statementRead ? <div style={muted}>No tax statement read yet (Accounting &gt; Income tax)</div> : null}{tax.tdsChecks.filter((c) => c.kind === "STATEMENT_NO_TAN").map((c, i) => <div key={i} style={{ color: "#92400e" }}>{c.note}</div>)}</td><td style={right}>−{inr(tax.paid.businessTds)}</td></tr>
                {/* Review D34 on D33-03: tax deducted not matched both ways is shown apart, to check before paying or filing. */}
                {tax.tdsUnconfirmed > 0n && <tr><td style={{ ...cell, color: "#92400e" }} colSpan={2}>Of the tax deducted above, {inr(tax.tdsUnconfirmed)} is not confirmed by both Form 16 and your tax statement. Check it before you pay tax or file.</td></tr>}
                {tax.salaryDetail.replaced > 0 && <tr><td style={{ ...cell, color: "#92400e" }} colSpan={2}>{tax.salaryDetail.replaced === 1 ? "One earlier Form 16 is" : `${tax.salaryDetail.replaced} earlier Form 16s are`} not counted: a later certificate from the same employer covers the same dates. Remove the old one if it was replaced.</td></tr>}
                <tr><td style={cell}>Less: tax paid (challans on Income tax)</td><td style={right}>−{inr(tax.paid.challans)}</td></tr>
                <tr><td style={{ ...cell, fontWeight: 700 }}>{tax.balance >= 0n ? "Still to pay" : "Paid more than the tax"}</td><td style={{ ...right, fontWeight: 700, color: tax.balance > 0n ? "#b91c1c" : "#166534" }}>{inr(tax.balance >= 0n ? tax.balance : -tax.balance)}</td></tr>
              </tbody>
            </table>
          </div>
          {tax.next && <Notice tone="warn">Next advance tax: <strong>{inr(tax.next.amount)}</strong> by <strong>{pretty(tax.next.due)}</strong>. Pay it, then enter the challan on <Link href={`/accounting/tax?year=${year}`}>Income tax</Link>.</Notice>}
          {tax.advanceNotRequired && tax.balance > 0n && <p style={muted}>The tax left after TDS is under ₹10,000, so advance tax is not needed; pay it with the return.</p>}
          {!tax.proprietor && <Notice tone="info">Your business is not a proprietorship, so it pays its own tax: its profit, TDS and challans are not added to your tax here. Only salary and other income you enter count.</Notice>}
          <p style={muted}>
            {tax.regime === "NEW" ? "New tax regime" : "Old tax regime"}, as set on Income tax. This is an estimate for planning: deductions, a business loss, capital gains and rebates are left to your accountant and the return.
            {tax.estimate.approximate ? " Some parts are approximate (see the line under Tax on it)." : ""}
          </p>
        </Section>
      )}
    </>
  );
}
