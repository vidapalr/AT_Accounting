import { Suspense } from "react";
import Link from "next/link";

import { requireAccess } from "@/lib/auth";
import { scopeOf } from "@/lib/scope";
import { getBrand } from "@/lib/brand";
import { businessSettings } from "@/lib/business-settings";
import { inr, todayInIndia } from "@/lib/reports/money";
import { cell, box, bigButton, field, formGrid, muted } from "@/lib/ui/styles";
import { Badge, EmptyState, Field, Notice, PageHeader, ResultNotice, Section, StatTile } from "@/components/ui";
import PrintButton from "@/components/PrintButton";
import { defaultMonth, drawingPower, monthRange, packChecks, packText, paiseToText, readTerms, TERM_KEYS, type BankTerms, type DrawingPower, type MonthFigures } from "@/lib/bank-pack-core";
import { loadMonthFigures, loadSavedPacks } from "@/lib/bank-pack-data";
import { monthLabel, openSaved } from "@/lib/bank-pack-copy";
import { emailBankPackAction, saveBankPackAction, saveBankTermsAction } from "@/lib/bank-pack-actions";

type Props = { searchParams: Promise<{ month?: string; pack?: string; result?: string; error?: string }> };

const MESSAGES = {
  saved: { tone: "ok" as const, text: "Saved as a new version. Download the Excel, print it, or send it to the bank below." },
  sent: { tone: "ok" as const, text: "Sent to the bank. The version shows who sent it and when." },
  "terms-saved": { tone: "ok" as const, text: "Bank terms saved. Drawing power below uses them." },
};

const right: React.CSSProperties = { ...cell, textAlign: "right", whiteSpace: "nowrap" };
const bold: React.CSSProperties = { ...right, fontWeight: 700 };

function Lines({ rows }: { rows: Array<[string, bigint | null, boolean?]> }) {
  return (
    <table style={{ width: "100%", borderCollapse: "collapse", maxWidth: 640 }}>
      <tbody>
        {rows.map(([label, v, strong]) => (
          <tr key={label}>
            <td style={{ ...cell, fontWeight: strong ? 700 : 400 }}>{label}</td>
            <td style={strong ? bold : right}>{v === null ? "—" : inr(v)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The pack itself: the same layout for today's figures and for a saved version. */
function PackView({ f, dp, terms }: { f: MonthFigures; dp: DrawingPower; terms: BankTerms }) {
  return (
    <>
      <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", margin: "16px 0" }}>
        <StatTile label="Sales" value={inr(f.sales)} note="after discounts and returns" />
        <StatTile label="Goods bought" value={inr(f.purchases)} note={`at cost, ${f.purchaseBills} supplier bill${f.purchaseBills === 1 ? "" : "s"}`} />
        <StatTile label="Closing stock" value={inr(f.closingStock)} note="at cost" />
        <StatTile label="Net profit" value={inr(f.net)} />
        <StatTile label="Drawing power" value={inr(dp.drawingPower)} note={dp.canDraw === null ? "OD limit not filled in" : `can draw ${inr(dp.canDraw)}`} />
      </div>

      <Section title="1. Profit for the month">
        <Lines rows={[
          ["Sales (after discounts and returns)", f.sales],
          ["  of which returns taken off", f.returns],
          ["Cost of goods sold", f.costOfGoods],
          ["Gross profit", f.gross, true],
          ["Running expenses", f.runningExpenses],
          ["Operating profit", f.operating, true],
          ["Set-up costs", f.setupCosts],
          ["Net profit", f.net, true],
        ]} />
      </Section>

      <Section title="2. Stock at cost (whole company)">
        <Lines rows={[
          ["Opening stock (end of the month before)", f.openingStock],
          ["Goods bought in the month", f.purchases],
          ["Cost of goods sold", f.costOfGoods],
          ["Other changes (opening stock entered, stock counts, returns to suppliers)", f.closingStock - f.openingStock - f.purchases + f.costOfGoods],
          ["Closing stock", f.closingStock, true],
        ]} />
        <p style={muted}>Every shop and the warehouse added together; stock moving between places counts once. Cost is the average buying cost in the books. A marked-up figure is never used for the bank.</p>
      </Section>

      <Section title="3. Drawing power for the overdraft">
        <Lines rows={[
          ["Closing stock (at cost)", f.closingStock],
          ["Less: money owed to suppliers", f.creditors],
          ["Paid stock", dp.paidStock],
          [`Counts after stock margin of ${terms.stockMarginPct}%`, dp.fromStock, true],
          ["Money customers owe", f.debtors],
          [terms.debtorDays > 0 ? `Less: older than ${terms.debtorDays} days` : "Debts do not count (days set to 0)", terms.debtorDays > 0 ? f.debtorsOld : f.debtors],
          ["Debts that count", dp.goodDebts],
          [`Counts after debtors margin of ${terms.debtorMarginPct}%`, dp.fromDebts, true],
          ["Drawing power", dp.drawingPower, true],
          ["OD limit", terms.limitPaise],
          ["Can draw (the smaller of the two)", dp.canDraw, true],
          ["OD used at month end (from the bank statement)", dp.used],
          [dp.headroom !== null && dp.headroom < 0n ? "Over by" : "Still available", dp.headroom === null ? null : dp.headroom < 0n ? -dp.headroom : dp.headroom, true],
        ]} />
      </Section>

      <Section title={`4. Balance sheet on ${f.to}`}>
        <div style={{ display: "grid", gap: 24, gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))" }}>
          <div>
            <h3 style={{ fontSize: 15 }}>What the business has</h3>
            <Lines rows={[...f.assets.map((a) => [a.name, a.amount] as [string, bigint]), ["Total", f.totalAssets, true]]} />
          </div>
          <div>
            <h3 style={{ fontSize: 15 }}>What the business owes, and capital</h3>
            <Lines rows={[
              ...f.liabilities.map((a) => [a.name, a.amount] as [string, bigint]),
              ...f.capital.map((a) => [a.name, a.amount] as [string, bigint]),
              ["Profit to date (not yet moved to capital)", f.profitToDate],
              ["Total", f.totalLiabilitiesAndCapital, true],
            ]} />
          </div>
        </div>
      </Section>
    </>
  );
}

/**
 * Reports > Monthly bank pack (tracker 1.45, owner 9 Dec 2026): what the bank asks for every month once the OD
 * runs. Shows the month from the books; "Save for the bank" keeps it as a numbered version, and copies (Excel,
 * print, email, WhatsApp) are made from a saved version, so what the bank got can always be shown again.
 */
async function Content({ searchParams }: Props) {
  const user = await requireAccess("reports");
  const q = await searchParams;
  const businessId = user.legal_business_id;
  const today = todayInIndia();
  const month = q.month && monthRange(q.month) ? q.month : defaultMonth(today);
  const canEdit = (user.role === "GROUP_OWNER" || user.role === "ACCOUNTANT") && scopeOf(user).all;

  if (!scopeOf(user).all) {
    return (
      <main style={{ maxWidth: 1000 }}>
        <PageHeader title="Monthly bank pack" />
        <Notice tone="warn">The bank pack is for the whole company. Your login sees only some places, so it cannot be shown here.</Notice>
      </main>
    );
  }

  const settings = await businessSettings(businessId, [...TERM_KEYS, "bank_manager_email"]);
  const terms = readTerms(settings);
  const future = monthRange(month)!.from > today;
  const live = future ? null : await loadMonthFigures(businessId, month, today, terms.debtorDays);
  const { ready, packs } = await loadSavedPacks(businessId, month);
  const lastUsed = packs[0] ? openSaved(packs[0].figuresJson)?.used ?? null : null;
  const liveDp = live ? drawingPower(live, terms, lastUsed) : null;
  const flags = live && liveDp ? packChecks(live, liveDp, terms, today, inr) : [];
  const hasError = future || flags.some((x) => x.level === "error");

  const chosen = q.pack ? packs.find((p) => String(p.id) === q.pack) : undefined;
  const saved = chosen ? openSaved(chosen.figuresJson) : null;
  const brand = await getBrand(businessId);
  const label = monthLabel(month);

  // A saved version compared with the books today: anything posted or corrected since shows here.
  const changed: string[] = [];
  if (saved && live) {
    const cmp: Array<[string, bigint, bigint]> = [
      ["Sales", saved.f.sales, live.sales], ["Closing stock", saved.f.closingStock, live.closingStock],
      ["Net profit", saved.f.net, live.net], ["Money customers owe", saved.f.debtors, live.debtors], ["Money owed to suppliers", saved.f.creditors, live.creditors],
    ];
    for (const [k, a, b] of cmp) if (a !== b) changed.push(`${k}: saved ${inr(a)}, books now ${inr(b)}`);
  }

  return (
    <main style={{ maxWidth: 1100 }}>
      <PageHeader
        title="Monthly bank pack"
        intro="What the bank asks for every month for the overdraft: sales, purchases, stock at cost, profit, balance sheet and drawing power, for the whole company. Save it as a version, then print, download, email or WhatsApp that version."
        actions={<PrintButton label="Print" />}
      />
      <ResultNotice result={q.result} messages={MESSAGES} />
      {q.error && <Notice tone="error">Not done: {q.error.slice(0, 400)}</Notice>}
      {!ready && <Notice tone="warn">Run database file <strong>128_bank_packs.sql</strong> in phpMyAdmin to save versions and send them. You can still see the month below.</Notice>}

      <form method="get" action="/accounting/bank-pack" className="no-print" style={{ display: "flex", gap: 12, alignItems: "end", flexWrap: "wrap" }}>
        <Field label="Month">
          <input type="month" name="month" defaultValue={month} max={today.slice(0, 7)} style={field} />
        </Field>
        <button type="submit" className="btn-link btn-link-primary" style={bigButton}>Show</button>
      </form>

      <h2 style={{ marginTop: 24 }}>{brand.groupName}: {label}{saved && chosen ? ` (version ${chosen.version})` : ""}</h2>

      {future && <Notice tone="error">This month has not started yet. Choose a month that is over.</Notice>}

      {saved && chosen ? (
        <>
          <Notice tone="info">
            You are looking at <strong>version {chosen.version}</strong>, saved {chosen.createdAt}{chosen.createdBy ? ` by ${chosen.createdBy}` : ""}
            {chosen.sentTo ? `, sent to ${chosen.sentTo} on ${chosen.sentAt}` : ", not sent yet"}. <Link href={`/accounting/bank-pack?month=${month}`} className="no-print">See today&rsquo;s figures</Link>
          </Notice>
          {changed.length > 0 && (
            <Notice tone="warn">The books have changed since this version was saved: {changed.join("; ")}. If the bank has not had it yet, save a new version.</Notice>
          )}
          <PackView f={saved.f} dp={saved.dp} terms={saved.terms} />
        </>
      ) : live && liveDp ? (
        <>
          {flags.map((x) => <Notice key={x.text} tone={x.level === "error" ? "error" : x.level === "warn" ? "warn" : "info"}>{x.text}</Notice>)}
          <PackView f={live} dp={liveDp} terms={terms} />
        </>
      ) : null}

      {canEdit && live && (
        <div className="no-print">
          <Section title="5. Save for the bank">
            <form action={saveBankPackAction} style={box}>
              <input type="hidden" name="month" value={month} />
              <div style={formGrid}>
                <Field label="OD used at month end (₹)" hint="From the bank statement on the last day. Leave empty if not known.">
                  <input name="od_used" inputMode="decimal" defaultValue={lastUsed === null ? "" : paiseToText(lastUsed)} style={field} placeholder="e.g. 12,40,000" />
                </Field>
                <Field label="Note (optional)" hint="Why a new version, e.g. 'stock count corrected'">
                  <input name="note" maxLength={500} style={field} />
                </Field>
              </div>
              <p style={muted}>Saves today&rsquo;s figures as version {(packs[0]?.version ?? 0) + 1} of {label}. Saved versions never change; a correction is a new version.</p>
              <button type="submit" className="btn-link btn-link-primary" style={bigButton} disabled={!ready || hasError}>
                Save for the bank (version {(packs[0]?.version ?? 0) + 1})
              </button>
              {hasError && <p style={{ color: "#b91c1c" }}>Fix the red message above first.</p>}
            </form>
          </Section>
        </div>
      )}

      <div className="no-print">
        <Section title={`Saved versions of ${label}`}>
          {packs.length === 0 ? (
            <EmptyState>No version saved for this month yet.</EmptyState>
          ) : (
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr><th style={cell}>Version</th><th style={cell}>Saved</th><th style={cell}>Sent</th><th style={cell}>Copies</th></tr>
              </thead>
              <tbody>
                {packs.map((p) => {
                  const s = openSaved(p.figuresJson);
                  const text = s ? packText({ brandName: brand.groupName, monthLabel: label, version: p.version, f: s.f, dp: s.dp }, inr) : "";
                  return (
                    <tr key={p.id}>
                      <td style={cell}>
                        <Link href={`/accounting/bank-pack?month=${month}&pack=${p.id}`}>Version {p.version}</Link>
                        {p.id === chosen?.id && <> <Badge tone="info">shown</Badge></>}
                        {p.note && <div style={muted}>{p.note}</div>}
                      </td>
                      <td style={cell}>{p.createdAt}{p.createdBy ? <div style={muted}>{p.createdBy}</div> : null}</td>
                      <td style={cell}>{p.sentTo ? <>{p.sentTo}<div style={muted}>{p.sentAt}</div></> : <span style={muted}>Not sent</span>}</td>
                      <td style={cell}>
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                          <a className="btn-link" href={`/api/bank-pack/${p.id}`}>Excel</a>
                          <Link className="btn-link" href={`/accounting/bank-pack?month=${month}&pack=${p.id}`}>Open to print</Link>
                          {text && <a className="btn-link" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">WhatsApp</a>}
                        </div>
                        {canEdit && (
                          <form action={emailBankPackAction} style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
                            <input type="hidden" name="month" value={month} />
                            <input type="hidden" name="pack" value={p.id} />
                            <input type="email" name="to" required defaultValue={settings.bank_manager_email ?? ""} placeholder="Bank manager's email" style={{ ...field, flex: "1 1 200px" }} />
                            <button type="submit" className="btn-link">Email with Excel</button>
                          </form>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Section>

        <Section title="Bank terms">
          <p style={muted}>From the sanction letter. Usual figures are filled in until you change them.</p>
          {canEdit ? (
            <form action={saveBankTermsAction} style={box}>
              <input type="hidden" name="month" value={month} />
              <div style={formGrid}>
                <Field label="OD limit (₹)"><input name="bank_od_limit" inputMode="decimal" defaultValue={settings.bank_od_limit ?? ""} placeholder="e.g. 25,00,000" style={field} /></Field>
                <Field label="Stock margin (%)" hint="Part of paid stock the bank does not lend on"><input name="bank_stock_margin_pct" inputMode="decimal" defaultValue={String(terms.stockMarginPct)} style={field} /></Field>
                <Field label="Debtors margin (%)"><input name="bank_debtor_margin_pct" inputMode="decimal" defaultValue={String(terms.debtorMarginPct)} style={field} /></Field>
                <Field label="Debts count up to (days)" hint="0 if the bank does not count debts"><input name="bank_debtor_days" inputMode="numeric" defaultValue={String(terms.debtorDays)} style={field} /></Field>
              </div>
              <button type="submit" className="btn-link btn-link-primary" style={bigButton}>Save bank terms</button>
            </form>
          ) : (
            <p>OD limit {terms.limitPaise === null ? "—" : inr(terms.limitPaise)}, stock margin {terms.stockMarginPct}%, debtors margin {terms.debtorMarginPct}%, debts up to {terms.debtorDays} days.</p>
          )}
        </Section>
      </div>
    </main>
  );
}

export default function BankPackPage(props: Props) {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <Content {...props} />
    </Suspense>
  );
}
