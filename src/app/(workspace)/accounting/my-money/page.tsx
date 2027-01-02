import { Suspense } from "react";
import Link from "next/link";

import { db } from "@/lib/db";
import { requireGroupOwner } from "@/lib/auth";
import { loadPersonalMoney, ACCOUNT_KIND_WORDS, type PersonalAccount } from "@/lib/personal-money-data";
import { revealPersonalAccountNoAction, setPersonalLoanStatusAction, updatePersonalInvestmentAction, voidPersonalEntryAction } from "@/lib/personal-money-actions";
import { rupeesText } from "@/lib/sale-payments";
import type { StatementLine } from "@/lib/personal-money-data";
import PersonalAccountForm, { type AccountFormValues } from "@/components/PersonalAccountForm";
import RevealPassword from "@/components/RevealPassword";
import { ENTRY_WORDS } from "@/lib/personal-money";
import { inr, todayInIndia } from "@/lib/reports/money";
import { cellTopCompact as cell, fieldFull as field, muted } from "@/lib/ui/styles";
import { Badge, EmptyState, Notice, PageHeader, Section, StatTile, Tabs } from "@/components/ui";
import MyMoneyStart from "@/components/MyMoneyStart";
import PlansNotebook from "@/components/PlansNotebook";
import { startCheck, startOf } from "@/lib/my-money-start-data";
import { loadNotes, openCount } from "@/lib/plans-notebook-data";
import ConfirmButton from "@/components/ConfirmButton";
import MyMoneyTax from "@/components/MyMoneyTax";
import MyMoneyYear from "@/components/MyMoneyYear";
import { OneStatement, SpendingAnalysis, statementPeriod } from "@/components/MyMoneyStatement";
import { businessEquity, loadYearPackage } from "@/lib/my-money-year-data";
import { loadTaxSettings } from "@/lib/tax/data";
import { loadBusinessForOwner, loadForm16s, ownerTax } from "@/lib/my-money-business-data";
import { parseTaxYear, taxYearOf } from "@/lib/tax/tax-year";
import SubmitButton from "@/components/SubmitButton";
import {
  CardPayForm, EntryForm, InvestmentForm, InvestmentMoveForm, LoanAddMoreForm, LoanForm, LoanPaymentForm, INVESTMENT_KIND_WORDS,
} from "@/components/PersonalMoneyForms";

type Props = { searchParams: Promise<{ tab?: string; account?: string; edit?: string; saved?: string; error?: string; q?: string; kind?: string; stage?: string; year?: string; f16?: string; f16edit?: string; from?: string; to?: string }> };

const PAGE = "/accounting/my-money";
const right: React.CSSProperties = { ...cell, textAlign: "right", whiteSpace: "nowrap" };
const tiles: React.CSSProperties = { display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", margin: "12px 0" };
const pretty = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
const signed = (p: bigint) => <span style={{ color: p < 0n ? "#b91c1c" : "#166534" }}>{p < 0n ? "−" : "+"}{inr(p < 0n ? -p : p)}</span>;

function accountLine(a: PersonalAccount) {
  const bits = [ACCOUNT_KIND_WORDS[a.kind], a.bankName, a.last4 ? `•••• ${a.last4}` : null].filter(Boolean);
  return bits.join(" · ");
}

function formValues(a: PersonalAccount): AccountFormValues {
  // The boxes show the starting figure and its date (a card's as what was owed).
  const asOn = a.openingDate ?? "";
  const start = a.kind === "CREDIT_CARD" ? -a.openingBalance : a.openingBalance;
  return {
    id: a.id, name: a.name, kind: a.kind, bankName: a.bankName ?? "", last4: a.last4 ?? "", note: a.note ?? "",
    limit: a.creditLimit != null ? rupeesText(a.creditLimit) : "", billDay: a.billDay ? String(a.billDay) : "", dueDay: a.dueDay ? String(a.dueDay) : "", dueAfterDays: a.dueAfterDays ? String(a.dueAfterDays) : "",
    amount: (start < 0n ? "-" : "") + rupeesText(start < 0n ? -start : start), date: asOn,
    holder: a.holder ?? "", ifsc: a.ifsc ?? "", hasAccountNo: a.hasAccountNo,
  };
}

function Lines({ lines, accountId }: { lines: StatementLine[]; accountId: number }) {
  return (
    <div style={{ overflowX: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 520 }}>
        <thead><tr><th style={cell}>Date</th><th style={cell}>What</th><th style={right}>Amount</th><th style={right}>Balance</th><th style={cell}></th></tr></thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <td style={cell}>{pretty(l.date)}</td>
              <td style={cell}>{l.label}{l.fromBusiness ? <> <Badge tone="info" title="Recorded in the business; change it there">Business</Badge></> : null}</td>
              <td style={right}>{signed(l.amount)}</td>
              <td style={right}>{inr(l.balance)}</td>
              <td style={cell}>{l.entryId ? (
                <form action={voidPersonalEntryAction}>
                  <input type="hidden" name="id" value={l.entryId} /><input type="hidden" name="tab" value="accounts" /><input type="hidden" name="account" value={accountId} />
                  <ConfirmButton label="Remove" question="Remove this entry? The balance will be recalculated." />
                </form>
              ) : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function balanceText(a: PersonalAccount) {
  if (a.card) return a.card.owed > 0n ? <>Owed <strong>{inr(a.card.owed)}</strong></> : <>Nothing owed{a.balance > 0n ? <> (in credit {inr(a.balance)})</> : null}</>;
  return <strong style={{ color: a.balance < 0n ? "#b91c1c" : undefined }}>{inr(a.balance)}</strong>;
}

async function Content({ searchParams }: Props) {
  const user = await requireGroupOwner();
  const q = await searchParams;
  const today = todayInIndia();
  const data = await loadPersonalMoney(db, user.legal_business_id, user.id, today);
  // 2 Jan 2027 (owner 14:29): "statement" (one statement of every account) and "analysis" (spending by kind, charts).
  const tab = ["overview", "accounts", "spending", "statement", "analysis", "loans", "investments", "plans", "tax", "year"].includes(q.tab ?? "") ? q.tab! : "overview";
  const period = statementPeriod(q, today);
  const opts = data.accounts.map((a) => ({ id: a.id, name: a.name }));
  const accountNames = new Map(data.accounts.map((a) => [a.id, a.name]));

  const header = (
    <PageHeader title="My money" intro="Your personal accounts, cards, spending, loans and investments. Only you can see this page; nothing here goes into the business books." />
  );
  if (!data.ready) {
    return <main style={{ padding: 16, maxWidth: 1000 }}>{header}<Notice tone="warn">This page needs the new database step <strong>098_personal_money</strong>. Paste it in the phpMyAdmin SQL tab, then reload.</Notice></main>;
  }

  const open = data.accounts.find((a) => String(a.id) === q.account);
  const editing = data.accounts.find((a) => String(a.id) === q.edit);
  const cardsDue = data.accounts
    .map((a) => ({ a, due: a.card?.cycles ? a.card.billDue : a.card && a.card.owed > 0n && a.card.nextDue ? { amount: a.card.owed, dueOn: a.card.nextDue } : null }))
    .filter((x): x is { a: PersonalAccount; due: { amount: bigint; dueOn: string } } => !!x.due)
    .sort((x, y) => x.due.dueOn.localeCompare(y.due.dueOn));
  const payFrom = opts.filter((o) => data.accounts.find((a) => a.id === o.id)?.kind !== "CREDIT_CARD");
  const emisDue = data.loans.filter((l) => l.status === "OPEN" && l.direction === "TAKEN" && l.emi && l.emiDay);
  // Tracker 1.77 (21 Dec 2026): the clean start and the Plans and ideas notebook (migration 146).
  const start = await startOf(db, user.legal_business_id, user.id);
  const startRows = start !== "needs-146" && start !== null && today >= start ? await startCheck(db, user.legal_business_id, user.id, start, today) : [];
  const notes = await loadNotes(db, user.legal_business_id, user.id);
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (22 Dec 2026, tracker 1.76): the "Business and tax" tab, read only when it is open (it runs the profit report).
   * Before: no tab. Now: profit share, money in and out, Form 16 and the owner's tax for the chosen tax year.
   */
  const thisYear = taxYearOf(today);
  const taxYear = Math.min(parseTaxYear(q.year, today), thisYear);
  const taxTab = tab === "tax" ? await (async () => {
    const b = await loadBusinessForOwner(db, user.legal_business_id, user.id, taxYear, today);
    const form16s = await loadForm16s(db, user.legal_business_id, user.id, taxYear);
    const tax = await ownerTax(user.legal_business_id, taxYear, today, b, form16s === "needs-150" ? [] : form16s);
    return { b, form16s, tax };
  })() : null;
  // Change (1 Jan 2027, tracker: My money Year statements), Ravi Shanker Vidapalapati: the "Year statements" tab, read
  // only when open (it runs the profit report and the balance sheet). Before: no tab. Now: the owner's tax package.
  const inBusiness = tab === "overview" && (await loadTaxSettings(user.legal_business_id, thisYear)).legalForm === "PROPRIETORSHIP"
    ? await businessEquity(db, user.legal_business_id, today) : null;
  const yearTab = tab === "year" ? await loadYearPackage(db, user.legal_business_id, user.id, taxYear, today) : null;

  return (
    <main style={{ padding: 16, maxWidth: 1000 }}>
      {header}
      {q.saved && <Notice tone="ok">{q.saved.slice(0, 300)}</Notice>}
      {q.error && <Notice tone="error">{q.error.slice(0, 300)}</Notice>}

      <Tabs base={PAGE} current={tab} tabs={[
        { key: "overview", label: "Overview" },
        { key: "accounts", label: "Accounts and cards", count: data.accounts.length },
        { key: "spending", label: "Money in and spent" },
        { key: "statement", label: "One statement" },
        { key: "analysis", label: "Spending analysis" },
        { key: "loans", label: "Loans and EMIs", count: data.loans.filter((l) => l.status === "OPEN").length },
        { key: "investments", label: "Investments", count: data.investments.filter((i) => i.status === "ACTIVE").length },
        { key: "plans", label: "Plans and ideas", count: notes === "needs-146" ? undefined : openCount(notes) },
        { key: "tax", label: "Business and tax" },
        { key: "year", label: "Year statements" },
      ]} />

      {tab === "overview" && (
        <>
          <div style={tiles}>
            {/* Change (1 Jan 2027, owner 1 Jan 13:40 "whether we need to show our business accounts"), Ravi Shanker
              * Vidapalapati. Before: the business was not in the owner's worth. Now: for a proprietorship its net value to
              * the owner (Year statements' figure) is a tile and part of the worth; its banks are never added one by one. */}
            <StatTile label="What I own, less what I owe" value={inr(data.totals.netWorth + (inBusiness ?? 0n))}
              note={inBusiness === null ? "Accounts + loans given + investments − loans taken" : "Accounts + loans given + investments + Abhiram Group − loans taken"} />
            {inBusiness !== null && <StatTile label="Money in Abhiram Group" value={inr(inBusiness)} note={<Link href={`${PAGE}?tab=year`}>Net value from the books</Link>} />}
            <StatTile label="In my accounts" value={inr(data.totals.accounts + data.totals.cardsOwed)} note={data.totals.cardsOwed > 0n ? `Cards owed ${inr(data.totals.cardsOwed)}` : "Bank, cash and wallets"} />
            <StatTile label="Loans I owe" value={inr(data.totals.loansTaken)} />
            <StatTile label="Lent to others" value={inr(data.totals.loansGiven)} />
            <StatTile label="Investments (today's value)" value={inr(data.totals.investments)} />
          </div>
          <div style={tiles}>
            <StatTile label="Money in this month" value={inr(data.month.income)} />
            <StatTile label="Spent this month" value={inr(data.month.expense)} note={data.month.byCategory.slice(0, 3).map((c) => `${c.category} ${inr(c.amount)}`).join(" · ") || undefined} />
          </div>

          {start === "needs-146"
            ? <Notice tone="warn">To set the start date of My money, run the new database step <strong>146_my_money_start_and_plans</strong> in phpMyAdmin.</Notice>
            : data.accounts.length > 0 && <MyMoneyStart start={start} today={today} rows={startRows} suggested={today < "2027-01-01" ? "2027-01-01" : today} />}

          {(cardsDue.length > 0 || emisDue.length > 0) && (
            <Section title="Coming up">
              <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.8 }}>
                {cardsDue.map(({ a, due }) => <li key={`c${a.id}`}><Link href={`${PAGE}?tab=accounts&account=${a.id}`}>{a.name}</Link>: pay {inr(due.amount)} by {pretty(due.dueOn)}</li>)}
                {emisDue.map((l) => <li key={`l${l.id}`}>EMI {inr(l.emi!)} to {l.party} on day {l.emiDay} of each month</li>)}
              </ul>
            </Section>
          )}

          {data.accounts.length === 0 ? (
            <EmptyState action={<Link className="btn-link btn-link-primary" href={`${PAGE}?tab=accounts`}>Add my first account</Link>}>Start by adding your bank accounts, credit cards and cash.</EmptyState>
          ) : (
            <>
              <Section title="Spent">
                <EntryForm kind="EXPENSE" accounts={opts} today={today} tab="overview" />
              </Section>
              <Section title="Money in">
                <EntryForm kind="INCOME" accounts={opts} today={today} tab="overview" />
              </Section>
            </>
          )}
        </>
      )}

      {tab === "accounts" && editing && (
        <>
          <p><Link className="btn-link" href={`${PAGE}?tab=accounts&account=${editing.id}`}>← Back to {editing.name}</Link></p>
          <Section title={`Edit ${editing.name}`}>
            <PersonalAccountForm key={editing.id} account={formValues(editing)} today={today} />
          </Section>
        </>
      )}

      {tab === "accounts" && !open && !editing && (
        <>
          {data.accounts.length > 0 && (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 520, marginTop: 12 }}>
                <thead><tr><th style={cell}>Account</th><th style={right}>Balance</th><th style={cell}>Card</th><th style={cell}></th></tr></thead>
                <tbody>
                  {data.accounts.map((a) => (
                    <tr key={a.id}>
                      <td style={cell}><Link href={`${PAGE}?tab=accounts&account=${a.id}`}><strong>{a.name}</strong></Link><div style={muted}>{accountLine(a)}</div></td>
                      <td style={right}>{balanceText(a)}</td>
                      <td style={cell}>{a.card ? (
                        <span style={muted}>
                          {a.card.available !== null ? <>Can still spend {inr(a.card.available)}<br /></> : null}
                          {a.card.billDue ? <>Bill {inr(a.card.billDue.amount)} due {pretty(a.card.billDue.dueOn)}</> : a.card.billUnknown ? <>Last bill: see the card&apos;s own bill (due {pretty(a.card.billUnknown.dueOn)})</> : a.card.cycles ? <>Last bill paid</> : a.card.nextDue ? <>Next due {pretty(a.card.nextDue)}</> : null}
                        </span>
                      ) : null}</td>
                      <td style={{ ...cell, whiteSpace: "nowrap" }}>
                        <Link className="btn-link" href={`${PAGE}?tab=accounts&account=${a.id}`}>Statement</Link>{" "}
                        <Link className="btn-link" href={`${PAGE}?tab=accounts&edit=${a.id}`}>Edit</Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Section title="Move money between my accounts, or pay a card bill">
            {opts.length < 2 ? <p style={muted}>Add at least two accounts first.</p> : <EntryForm kind="TRANSFER" accounts={opts} today={today} tab="accounts" />}
          </Section>
          <Section title="Add an account or card">
            <PersonalAccountForm key="new" today={today} />
          </Section>
        </>
      )}

      {tab === "accounts" && open && !editing && (() => {
        const lines = data.statements.get(open.id) ?? [];
        const cyc = open.card?.cycles ?? null;
        return (
          <>
            <p><Link className="btn-link" href={`${PAGE}?tab=accounts`}>← All accounts</Link></p>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <h2 style={{ margin: "0 0 4px" }}>{open.name}</h2>
              <Link className="btn-link btn-link-primary" href={`${PAGE}?tab=accounts&edit=${open.id}`}>Edit {open.kind === "CREDIT_CARD" ? "card" : "account"} details</Link>
            </div>
            <p style={{ ...muted, marginTop: 0 }}>{accountLine(open)}</p>
            {open.kind === "BANK" && (open.holder || open.ifsc || open.hasAccountNo) && (
              <p style={{ margin: "0 0 8px", lineHeight: 1.8 }}>
                {open.holder ? <>Account holder: <strong>{open.holder}</strong><br /></> : null}
                {open.hasAccountNo ? <>Account number: •••• {open.last4} <RevealPassword id={open.id} reveal={revealPersonalAccountNoAction} label="Show number" /><br /></> : null}
                {open.ifsc ? <>IFSC: <strong>{open.ifsc}</strong></> : null}
              </p>
            )}
            <div style={tiles}>
              <StatTile label={open.card ? "Owed on the card now" : "Balance now"} value={open.card ? inr(open.card.owed) : inr(open.balance)} />
              {open.card?.billDue && <StatTile label="Last bill still to pay" value={inr(open.card.billDue.amount)} note={`Due ${pretty(open.card.billDue.dueOn)}`} />}
              {/* Review D28-03 follow-up (21 Dec 2026): a bill from before the start is not worked out by the app. */}
              {open.card?.billUnknown && <StatTile label="Last bill" value="See the card's bill" note={`Bill of ${pretty(open.card.billUnknown.billOn)} is from before your start: take the amount due from the card's own bill`} />}
              {open.card && cyc && !open.card.billDue && !open.card.billUnknown && cyc.past[0] && <StatTile label="Last bill" value="Paid" note={`Bill of ${pretty(cyc.past[0].billOn)}`} />}
              {open.card?.available != null && <StatTile label="Can still spend" value={inr(open.card.available)} note={open.creditLimit != null ? `Limit ${inr(open.creditLimit)}` : undefined} />}
              {cyc && <StatTile label="Next bill" value={pretty(cyc.open.nextBillOn)} note={`Spent so far ${inr(cyc.open.spent)}`} />}
            </div>

            {open.card && payFrom.length > 0 && (
              <Section title="Pay this bill">
                <CardPayForm cardId={open.id} accounts={payFrom} today={today} amount={open.card.billDue?.amount ?? open.card.owed} />
              </Section>
            )}
            <Section title={open.card ? "Spent on this card" : "Spent from this account"}>
              <EntryForm kind="EXPENSE" accounts={opts} today={today} tab="accounts" defaultAccount={open.id} stayOn={open.id} />
            </Section>

            {cyc ? (
              <>
                <Section title={`Now: ${pretty(cyc.open.from)} to ${pretty(cyc.open.nextBillOn)}`}>
                  <p style={{ ...muted, marginTop: 0 }}>Goes into the bill of {pretty(cyc.open.nextBillOn)}. Spent {inr(cyc.open.spent)} · Paid or refunded {inr(cyc.open.credits)}{cyc.open.startSet !== 0n ? ` · Balance set for the start ${inr(cyc.open.startSet < 0n ? -cyc.open.startSet : cyc.open.startSet)} (not spending or a payment)` : ""}</p>
                  {cyc.open.lines.length === 0 ? <p style={muted}>Nothing yet.</p> : <Lines lines={cyc.open.lines} accountId={open.id} />}
                </Section>
                {cyc.past.map((c) => (
                  <Section key={c.billOn} title={c.known ? `Bill of ${pretty(c.billOn)}: ${inr(c.billAmount)}` : `Bill of ${pretty(c.billOn)}: see the card's own bill (from before your start)`}
                    aside={!c.known ? <Badge>Not worked out</Badge> : c.billAmount === 0n ? <Badge>Nothing to pay</Badge> : c.stillDue === 0n ? <Badge tone="ok">Paid</Badge> : <Badge tone="wait">{`${inr(c.stillDue)} due ${pretty(c.dueOn)}`}</Badge>}>
                    <p style={{ ...muted, marginTop: 0 }}>
                      {pretty(c.from)} to {pretty(c.billOn)} · Owed at start {inr(c.openingOwed)} · Spent {inr(c.spent)} · Paid or refunded {inr(c.credits)}{c.startSet !== 0n ? ` · Balance set for the start ${inr(c.startSet < 0n ? -c.startSet : c.startSet)}` : ""} · Paid after the bill {inr(c.paidSince)}
                    </p>
                    {c.lines.length === 0 ? <p style={muted}>Nothing in this cycle.</p> : <Lines lines={c.lines} accountId={open.id} />}
                  </Section>
                ))}
              </>
            ) : (
              <Section title="Statement">
                {open.card ? <Notice tone="warn">Add the card&rsquo;s bill date and due date to see it bill by bill.</Notice> : null}
                {lines.length === 0 ? <p style={muted}>Nothing recorded yet.</p> : <Lines lines={lines} accountId={open.id} />}
              </Section>
            )}
          </>
        );
      })()}

      {tab === "spending" && (
        <>
          {opts.length === 0 ? <Notice>Add an account first on <Link href={`${PAGE}?tab=accounts`}>Accounts and cards</Link>.</Notice> : (
            <>
              <Section title="Spent"><EntryForm kind="EXPENSE" accounts={opts} today={today} tab="spending" /></Section>
              <Section title="Money in"><EntryForm kind="INCOME" accounts={opts} today={today} tab="spending" /></Section>
            </>
          )}
          {data.month.byCategory.length > 0 && (
            <Section title="Spent this month by kind">
              <table style={{ width: "100%", borderCollapse: "collapse", maxWidth: 480 }}>
                <tbody>{data.month.byCategory.map((c) => <tr key={c.category}><td style={cell}>{c.category}</td><td style={right}>{inr(c.amount)}</td></tr>)}</tbody>
              </table>
            </Section>
          )}
          <Section title="Recent entries">
            {data.entries.length === 0 ? <p style={muted}>Nothing recorded yet.</p> : (
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 560 }}>
                  <thead><tr><th style={cell}>Date</th><th style={cell}>What</th><th style={cell}>Account</th><th style={right}>Amount</th><th style={cell}></th></tr></thead>
                  <tbody>
                    {data.entries.slice(0, 100).map((e) => (
                      <tr key={e.id}>
                        <td style={cell}>{pretty(e.date)}</td>
                        <td style={cell}>{ENTRY_WORDS[e.kind]}{e.category ? `: ${e.category}` : ""}{e.note ? <div style={muted}>{e.note}</div> : null}</td>
                        <td style={cell}>{accountNames.get(e.accountId ?? 0) ?? ""}{e.toAccountId ? ` → ${accountNames.get(e.toAccountId) ?? ""}` : ""}</td>
                        <td style={right}>{inr(e.amount)}</td>
                        <td style={cell}>
                          <form action={voidPersonalEntryAction}>
                            <input type="hidden" name="id" value={e.id} /><input type="hidden" name="tab" value="spending" />
                            <ConfirmButton label="Remove" question="Remove this entry? Balances will be recalculated." />
                          </form>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        </>
      )}

      {tab === "statement" && <OneStatement data={data} from={period.from} to={period.to} today={today} />}
      {tab === "analysis" && <SpendingAnalysis data={data} from={period.from} to={period.to} today={today} />}

      {tab === "loans" && (
        <>
          {data.loans.length === 0 && <p style={muted}>No loans yet.</p>}
          {data.loans.map((l) => (
            <Section key={l.id} title={`${l.direction === "TAKEN" ? "Borrowed from" : "Lent to"} ${l.party}`}
              aside={l.status === "CLOSED" ? <Badge>Closed</Badge> : l.outstanding <= 0n ? <Badge tone="ok">Fully repaid</Badge> : <Badge tone="wait">{l.direction === "TAKEN" ? "I owe" : "Owed to me"}</Badge>}>
              <div style={tiles}>
                <StatTile label={l.direction === "TAKEN" ? "Still to pay" : "Still to get back"} value={inr(l.outstanding > 0n ? l.outstanding : 0n)} />
                <StatTile label={l.direction === "TAKEN" ? "Repaid so far" : "Received back"} value={inr(l.principalBack)} note={l.interestPaid > 0n ? `Plus interest ${inr(l.interestPaid)}` : undefined} />
                {l.emi && <StatTile label="EMI" value={inr(l.emi)} note={[l.emiDay ? `Day ${l.emiDay}` : null, l.interestRate ? `${l.interestRate}% a year` : null].filter(Boolean).join(" · ") || undefined} />}
                <StatTile label="Started" value={pretty(l.startDate)} note={l.endDate ? `Ends ${pretty(l.endDate)}` : undefined} />
              </div>
              {l.note && <p style={muted}>{l.note}</p>}
              {l.status === "OPEN" && opts.length > 0 && <LoanPaymentForm loanId={l.id} direction={l.direction} accounts={opts} today={today} emi={l.emi} />}
              {/* Change (1 Jan 2027), Ravi Shanker Vidapalapati: "Lent more" / "Borrowed more" on the same loan. */}
              {l.status === "OPEN" && opts.length > 0 && <LoanAddMoreForm loanId={l.id} direction={l.direction} accounts={opts} today={today} />}
              <form action={setPersonalLoanStatusAction} style={{ marginTop: 8 }}>
                <input type="hidden" name="id" value={l.id} /><input type="hidden" name="status" value={l.status === "OPEN" ? "CLOSED" : "OPEN"} />
                <SubmitButton className="btn-link" label={l.status === "OPEN" ? "Mark closed" : "Open again"} />
              </form>
            </Section>
          ))}
          <Section title="Add a loan"><LoanForm accounts={opts} today={today} /></Section>
        </>
      )}

      {tab === "investments" && (
        <>
          {data.investments.length === 0 && <p style={muted}>No investments yet.</p>}
          {data.investments.map((i) => (
            <Section key={i.id} title={i.name} aside={i.status === "CLOSED" ? <Badge>Closed</Badge> : <Badge tone="info">{INVESTMENT_KIND_WORDS[i.kind] ?? i.kind}</Badge>}>
              <div style={tiles}>
                <StatTile label="Put in" value={inr(i.invested)} />
                <StatTile label="Value today" value={inr(i.value)} note={i.valueOn ? `Updated ${pretty(i.valueOn)}` : "Same as put in, until you update it"} />
                <StatTile label={i.gain < 0n ? "Loss" : "Gain"} value={inr(i.gain < 0n ? -i.gain : i.gain)} />
                {i.maturityDate && <StatTile label="Matures" value={pretty(i.maturityDate)} />}
              </div>
              {i.status === "ACTIVE" && (
                <>
                  <form action={updatePersonalInvestmentAction} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "end", marginBottom: 12 }}>
                    <input type="hidden" name="id" value={i.id} />
                    <label style={{ display: "grid", gap: 4 }}><span style={{ fontWeight: 600 }}>Value today (₹)</span><input name="current_value" inputMode="decimal" required style={{ ...field, width: 180 }} /></label>
                    <SubmitButton label="Update value" />
                  </form>
                  {opts.length > 0 && <InvestmentMoveForm investmentId={i.id} accounts={opts} today={today} />}
                </>
              )}
              <form action={updatePersonalInvestmentAction} style={{ marginTop: 8 }}>
                <input type="hidden" name="id" value={i.id} /><input type="hidden" name="status" value={i.status === "ACTIVE" ? "CLOSED" : "ACTIVE"} />
                <SubmitButton className="btn-link" label={i.status === "ACTIVE" ? "Mark closed" : "Open again"} />
              </form>
            </Section>
          ))}
          <Section title="Add an investment"><InvestmentForm accounts={opts} today={today} /></Section>
        </>
      )}

      {tab === "plans" && (notes === "needs-146"
        ? <Notice tone="warn">Plans and ideas needs the new database step <strong>146_my_money_start_and_plans</strong>. Paste it in the phpMyAdmin SQL tab, then reload.</Notice>
        : <PlansNotebook notes={notes} today={today} words={(q.q ?? "").slice(0, 100)} kind={q.kind ?? ""} stage={q.stage ?? ""} />)}

      {/*
        * Author: Ravi Shanker Vidapalapati
        * Change (1 Jan 2027, owner 1 Jan 13:40 "Remove set balance and start again boxes because we already set the
        * balance from today"). Before: "Start My money again" (added 31 Dec 2026) sat at the end of the Overview. Now:
        * removed from the screen, with its server action. Why: the owner's figures are set from 1 Jan 2027, and a button
        * that clears everything is a risk once real records are kept. The routine (my-money-reset.ts) and its tests stay.
        */}
      {yearTab && <MyMoneyYear y={yearTab} thisYear={thisYear} />}
      {taxTab && <MyMoneyTax year={taxYear} thisYear={thisYear} b={taxTab.b} form16s={taxTab.form16s} tax={taxTab.tax} editId={Number(q.f16edit) || null} message={(q.f16 ?? "").slice(0, 400)} />}
    </main>
  );
}

export default function Page(props: Props) {
  return <Suspense fallback={<p>Loading…</p>}><Content {...props} /></Suspense>;
}
