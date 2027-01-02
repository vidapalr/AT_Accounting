import { Suspense } from "react";
import Link from "next/link";

import { requireGroupOwner } from "@/lib/auth";
import { getBrand } from "@/lib/brand";
import { inr, isDate, todayInIndia } from "@/lib/reports/money";
import { cell, box, field, muted, bigButton } from "@/lib/ui/styles";
import { EmptyState, Field, Notice, PageHeader, Section, StatTile, Tabs } from "@/components/ui";
import PrintButton from "@/components/PrintButton";
import { byPerson, rollUp, type Movement, type PlaceNode } from "@/lib/capital-by-place";
import { loadInvestorMovements, loadOwnerMovements, loadPlaces } from "@/lib/capital-by-place-data";
import PersonStatement from "@/components/money/PersonStatement";
import { heldRows, NO_HELD, type HeldRow } from "@/lib/held-by-place";
import { loadBankByDivision, loadHeldLines } from "@/lib/held-by-place-data";
import { splitByDivision, type AccountSplit } from "@/lib/bank-by-division";
import { loadStockFundingDetail } from "@/lib/stock-funding-data";
import { db } from "@/lib/db";
import { branchInvestment, NO_STOCK, shareText, type BranchInvestment, type StockFunding } from "@/lib/branch-investment";

type Props = { searchParams: Promise<{ tab?: string; to?: string; place?: string; person?: string; from?: string; saved?: string; error?: string }> };

const right: React.CSSProperties = { ...cell, textAlign: "right", whiteSpace: "nowrap" };
const money = (p: bigint) => (p === 0n ? "—" : inr(p));
const PAGE = "/accounting/money-by-place";

function Entries({ list, ownerName }: { list: Movement[]; ownerName: string }) {
  if (list.length === 0) return <p style={muted}>No entries booked exactly here (the money is in the places under it).</p>;
  const rows = [...list].sort((a, b) => b.date.localeCompare(a.date));
  return (
    <div style={{ overflowX: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 640 }}>
        <thead><tr><th style={cell}>Date</th><th style={cell}>Who</th><th style={cell}>What</th><th style={cell}>Ref</th><th style={right}>Put in</th><th style={right}>Taken back</th><th style={right}>Profit paid</th></tr></thead>
        <tbody>
          {rows.map((m, i) => (
            <tr key={`${m.ref}-${i}`}>
              <td style={cell}>{m.date}</td>
              <td style={cell}>{m.who.kind === "OWNER" ? ownerName : m.who.name}</td>
              <td style={cell}>{m.source}</td>
              <td style={cell}>{m.ref}</td>
              <td style={right}>{m.kind === "IN" ? inr(m.amount) : ""}</td>
              <td style={right}>{m.kind === "BACK" ? inr(m.amount) : ""}</td>
              <td style={right}>{m.kind === "PROFIT" ? inr(m.amount) : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function People({ node }: { node: PlaceNode }) {
  return (
    <table style={{ width: "100%", borderCollapse: "collapse" }}>
      <thead><tr><th style={cell}>Who</th><th style={right}>Put in</th><th style={right}>Taken back</th><th style={right}>Still in</th><th style={right}>Profit paid</th></tr></thead>
      <tbody>
        {node.people.map((p) => (
          <tr key={p.key}>
            <td style={{ ...cell, fontWeight: p.isOwner ? 700 : 400 }}>{p.name}{p.isOwner ? " (owner)" : ""}</td>
            <td style={right}>{money(p.putIn)}</td>
            <td style={right}>{money(p.back)}</td>
            <td style={{ ...right, fontWeight: 700 }}>{inr(p.stillIn)}</td>
            <td style={right}>{money(p.profit)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (2 Jan 2027, owner 2 Jan 13:31 "the same canarabank or sbi bank current accounts will be used ... for all the
 * divisions"): each bank account and cash drawer, split by division. The parts add up to the account's balance in the
 * books; below zero (red) means that division is using another division's money in this account.
 */
function BankSplit({ rows }: { rows: AccountSplit[] }) {
  return (
    <Section title="Each bank and cash account, by division">
      {rows.length === 0 ? <EmptyState>No bank or cash entries in the books up to this date.</EmptyState> : rows.map((a) => (
        <div key={a.accountId} style={{ marginBottom: 16 }}>
          <table style={{ width: "100%", borderCollapse: "collapse", maxWidth: 640 }} data-no-filters>
            <thead><tr><th style={cell}>{a.accountName}</th><th style={right}>Balance</th></tr></thead>
            <tbody>
              {a.parts.map((p) => (
                <tr key={String(p.divisionId)}><td style={{ ...cell, paddingLeft: 22 }}>{p.name}</td>
                  <td style={{ ...right, color: p.held < 0n ? "#b91c1c" : undefined }}>{inr(p.held)}</td></tr>
              ))}
              <tr><td style={{ ...cell, fontWeight: 700 }}>Total (the account&rsquo;s balance in the books)</td><td style={{ ...right, fontWeight: 700 }}>{inr(a.total)}</td></tr>
            </tbody>
          </table>
        </div>
      ))}
      <p style={muted}>
        Each entry is counted under the division of the record that moved the money (a chit payment under the chit division, a sale under its shop).
        Red: that division has taken more out of this account than came in for it, so another division&rsquo;s money is covering it.
        The total should match the bank statement once every entry is in the books (check it on Match with bank statement).
      </p>
    </Section>
  );
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (19 Dec 2026, tracker 1.74, owner 19 Dec 13:13): the "Money held by the group" tab: for each place, the money
 * that came into the group's own bank and cash for it, what the group paid out for it, and what the group still holds.
 */
function HeldTable({ rows, base }: { rows: HeldRow[]; base: string }) {
  return (
    <Section>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 900 }} data-no-filters>
          <thead>
            <tr>
              <th style={cell}>Place</th>
              <th style={right}>Sales and other money in</th><th style={right}>Investor money in</th><th style={right}>Your money in</th>
              <th style={right}>Paid for this place</th><th style={right}>Paid to investors</th><th style={right}>You took out</th>
              <th style={right}>Held by the group</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td style={{ ...cell, paddingLeft: 10 + (r.level === "GROUP" ? 0 : r.level === "DIVISION" ? 22 : 44), fontWeight: r.level === "BRANCH" ? 400 : 700 }}>
                  {r.level === "BRANCH" ? r.label : <Link href={`${base}&tab=places&place=${r.key}#detail`}>{r.label}</Link>}
                </td>
                <td style={right}>{money(r.total.tookIn)}</td>
                <td style={right}>{money(r.total.investorIn)}</td>
                <td style={right}>{money(r.total.ownerIn)}</td>
                <td style={right}>{money(r.total.paidFor)}</td>
                <td style={right}>{money(r.total.paidInvestors)}</td>
                <td style={right}>{money(r.total.ownerOut)}</td>
                <td style={{ ...right, fontWeight: 700, color: r.total.held < 0n ? "#b91c1c" : undefined }}>{inr(r.total.held)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p style={muted}>
        Only the group&rsquo;s own bank accounts and cash drawers are counted (never an investor&rsquo;s own bank), from entries already in the books.
        A division&rsquo;s line includes its branches. Above zero: the group is holding that place&rsquo;s money. Below zero (red): the group has paid more for that place than came in for it.
        A bill booked to a division rather than a branch counts at the division.
      </p>
    </Section>
  );
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (20 Dec 2026, tracker 1.74 part 2): the "Investment in each branch" tab: one block per branch with the
 * investor's money, the group's money (its own money in, plus what it paid beyond the branch's own and investor money),
 * stock sent from the warehouse at cost, the branch's money position, and the shares it gives today. Shows only.
 */
function BranchBlock({ name, b, untraced }: { name: string; b: BranchInvestment; untraced: bigint }) {
  const line = (label: string, value: string, note?: string, strong = false) => (
    <tr>
      <td style={{ ...cell, fontWeight: strong ? 700 : 400 }}>{label}{note && <div style={muted}>{note}</div>}</td>
      <td style={{ ...right, fontWeight: strong ? 700 : 400 }}>{value}</td>
    </tr>
  );
  const head = (t: string) => <tr><td colSpan={2} style={{ ...cell, paddingTop: 16, fontWeight: 700, color: "#17253d" }}>{t}</td></tr>;
  return (
    <Section>
      <h3 style={{ marginTop: 0 }}>{name}</h3>
      <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", marginBottom: 12 }}>
        <StatTile label="Investor's money still in" value={inr(b.investorStillIn < 0n ? 0n : b.investorStillIn)} note={`share today ${shareText(b.investorShareBp)}`} />
        <StatTile label="Group's money still in" value={inr(b.groupStillIn)} note={`share today ${shareText(b.groupShareBp)}`} />
        <StatTile label="Still owed to suppliers" value={inr(b.stock.owed)} note="for stock this branch got; nobody's investment" />
      </div>
      {b.investorOverPaid && (
        <Notice tone="warn">More was paid back to the investor for this branch ({inr(b.investorBack)}) than was put in for it ({inr(b.investorIn)}). Part of their money in may be booked to another place, or part of what was paid back was profit. Check it on the Statement tab; it is not counted in the shares.</Notice>
      )}
      <table style={{ width: "100%", borderCollapse: "collapse" }} data-no-filters>
        <tbody>
          {head("1. The investor")}
          {line("Put in for this branch", money(b.investorIn), "into the group's bank, or paid straight from their own account")}
          {line("Paid back", money(b.investorBack))}
          {/* 24 Dec 2026 (owner: "Investment moves with the stock"): stock moved in from another branch is counted here
              with its share of who paid for it, and stock moved out takes its share away. */}
          {head("2. Stock it got from the warehouse or another branch, and who paid for it")}
          {line("Stock received (at cost)", money(b.stock.cost), "traced to its supplier bills, oldest pieces first; stock moved to or from another branch moves its part")}
          {line("Paid by the group", money(b.stock.group))}
          {line("Paid by an investor", money(b.stock.investor), "can be another branch's investor when the stock came from that branch; shown only, not added to this branch's investor share")}
          {line("Paid by you", money(b.stock.owner))}
          {line("Still owed to the supplier", money(b.stock.owed))}
          {/* Review D38 (25 Dec 2026): a bill settled against what the supplier owed us is shown apart (not group cash). */}
          {(b.stock.setoff ?? 0n) > 0n && line("Settled against what the supplier owed us (set-off)", money(b.stock.setoff ?? 0n), "no money moved: not counted as the group's cash")}
          {/* Review D37 (25 Dec 2026): stock with no supplier bill behind it is shown, never left out silently. */}
          {untraced > 0n && line("Stock with no supplier bill behind it (at cost)", money(untraced), "opening stock, stock found in a count or returned with no invoice: not counted as anyone's investment")}
          {head("3. This branch's money in the group's own bank and cash")}
          {line("Sales and other money in", money(b.salesIn))}
          {line("Investor's money paid into the group for this branch", money(b.investorInViaGroup))}
          {line("Your money paid in for this branch", money(b.ownerInViaGroup))}
          {line("Less: paid to the investor from the group", money(b.paidToInvestorsByGroup))}
          {line("Branch money available in the group", inr(b.available), undefined, true)}
          {/* Review D38 (25 Dec 2026): bills paid from this branch count from the day paid (an advance included); the
              part of its stock they already paid is taken off below, so nothing is counted twice. */}
          {line("Group paid from this branch's money: supplier bills, expenses and deposits", money(b.groupPaidBills),
            b.paidAhead > 0n ? `includes ${inr(b.paidAhead)} of supplier bills for stock not in this branch (paid ahead of the stock, or stock that went elsewhere)` : undefined)}
          {line("Group paid for its stock (from part 2)", money(b.stock.group))}
          {b.paidHere > 0n && line("Less: stock already paid from this branch's money (above)", `− ${money(b.paidHere)}`, "counted once")}
          {line("Total the group paid for this branch", inr(b.groupPaid), undefined, true)}
          {b.groupBeyond > 0n
            ? line("Group paid beyond this branch's own and investor money", inr(b.groupBeyond), "counted as the group's investment in this branch", true)
            : line("Branch money the group is holding", inr(b.groupHolds), b.groupHolds > 0n ? `due first: investor's capital ${inr(b.capitalDueToInvestor)}; after that ${inr(b.leftAfterCapital)}` : undefined, true)}
          {head("4. Shares today")}
          {line("Investor's money still in", inr(b.investorStillIn < 0n ? 0n : b.investorStillIn), shareText(b.investorShareBp))}
          {line("Group's money still in", inr(b.groupStillIn), `your money still in ${inr(b.ownerStillIn < 0n ? 0n : b.ownerStillIn)} + paid beyond ${inr(b.groupBeyond)} = ${shareText(b.groupShareBp)}`)}
        </tbody>
      </table>
    </Section>
  );
}

/**
 * Investors and owner > Money in each place (owner, 11 Dec 2026): what the owner and each investor put into the
 * group, each division and each branch, what they took back and what is still in. Owner only (it shows everyone's
 * money); each investor sees only their own on My investment.
 */
async function Content({ searchParams }: Props) {
  const user = await requireGroupOwner();
  const q = await searchParams;
  const businessId = user.legal_business_id;
  const today = todayInIndia();
  const to = q.to && isDate(q.to) && q.to <= today ? q.to : today;
  const tab = q.tab === "people" || q.tab === "statement" || q.tab === "held" || q.tab === "branches" ? q.tab : "places";
  const from = q.from && isDate(q.from) && q.from <= to ? q.from : undefined;

  // 2 Jan 2027: the per-account split is read only on the "Money held by the group" tab.
  const bankSplit = q.tab === "held" ? await loadBankByDivision(businessId, to).then((r) => splitByDivision(r.lines, r.divisionNames)) : [];
  const [places, ownerData, investors, brand, heldLines, stockFlows] = await Promise.all([
    loadPlaces(businessId), loadOwnerMovements(businessId, to), loadInvestorMovements(businessId, to), getBrand(businessId),
    q.tab === "held" || q.tab === "branches" ? loadHeldLines(businessId, to) : Promise.resolve([]),
    q.tab === "branches" ? loadStockFundingDetail(db, businessId, to) : Promise.resolve({ got: new Map<number, StockFunding>(), untraced: new Map<number, bigint>() }),
  ]);
  const owner = ownerData.movements;
  const ownerName = user.full_name || "Owner";
  const all = [...owner, ...investors];
  const tree = rollUp(all, places, ownerName);
  const group = tree[0];
  const chosen = tree.find((n) => n.key === q.place);
  const persons = byPerson(all, places, ownerName);
  const noAgreement = investors.filter((m) => /no agreement chosen/.test(m.source)).reduce((s, m) => s + m.amount, 0n);
  const base = `${PAGE}?to=${to}`;

  return (
    <main style={{ maxWidth: 1100 }}>
      <PageHeader
        title="Money in each place"
        intro="What you and each investor put into the group, each division and each branch, what was taken back, and what is still in. Profit paid out is shown on its own: it is not money taken back."
        actions={<PrintButton label="Print" />}
      />

      {q.saved && <Notice tone="ok">{q.saved.slice(0, 300)}</Notice>}
      {q.error && <Notice tone="error">Not done: {q.error.slice(0, 300)}</Notice>}
      {tab !== "statement" && <form method="get" action={PAGE} className="no-print" style={{ display: "flex", gap: 12, alignItems: "end", flexWrap: "wrap" }}>
        <input type="hidden" name="tab" value={tab} />
        <Field label="Up to"><input type="date" name="to" defaultValue={to} max={today} style={field} /></Field>
        <button type="submit" className="btn-link btn-link-primary" style={bigButton}>Show</button>
      </form>}

      <h2 style={{ marginTop: 20 }}>{brand.groupName}, up to {to}</h2>
      <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", margin: "12px 0" }}>
        <StatTile label="Total money still in" value={inr(group.stillIn)} note="you plus all investors" />
        <StatTile label="Your money still in" value={inr(group.totals.ownerIn - group.totals.ownerBack)} note={`put in ${inr(group.totals.ownerIn)}, taken back ${inr(group.totals.ownerBack)}`} />
        <StatTile label="Investors' money still in" value={inr(group.totals.investorsIn - group.totals.investorsBack)} note={`put in ${inr(group.totals.investorsIn)}, paid back ${inr(group.totals.investorsBack)}`} />
        <StatTile label="Profit paid to investors" value={inr(group.totals.profitPaid)} />
      </div>
      {ownerData.waiting > 0 && (
        <Notice tone="info">{ownerData.waiting} of your entries are not in the books yet; they are counted here already and go into the books with the next posting.</Notice>
      )}
      {noAgreement > 0n && (
        <Notice tone="warn">{inr(noAgreement)} of supplier bills were paid from investors&rsquo; money with no agreement chosen, so they count at the division, not a branch. Choose their agreement on <Link href="/accounting/investment-accounts#investor-bills">Investor money by account</Link> (Agreement column, or &ldquo;Link all&rdquo;).</Notice>
      )}

      <Tabs base={base} current={tab} tabs={[{ key: "places", label: "By place" }, { key: "people", label: "By person", count: persons.length }, { key: "statement", label: "Statement (dates)" }, { key: "held", label: "Money held by the group" }, { key: "branches", label: "Investment in each branch" }]} />

      {tab === "branches" ? (
        (() => {
          const held = new Map(heldRows(heldLines, places, brand.groupName).map((r) => [r.key, r.total]));
          const blocks = places.branches.map((br) => {
            const node = tree.find((n) => n.key === `B${br.id}`);
            const empty = { key: `B${br.id}`, label: br.name, level: 2 as const, divisionId: br.divisionId, branchId: br.id, totals: { ownerIn: 0n, ownerBack: 0n, investorsIn: 0n, investorsBack: 0n, profitPaid: 0n }, stillIn: 0n, people: [], own: [] };
            return { br, b: branchInvestment(node ?? empty, held.get(`b${br.id}`) ?? NO_HELD, stockFlows.got.get(br.id) ?? NO_STOCK), untraced: stockFlows.untraced.get(br.id) ?? 0n };
          });
          return blocks.length === 0
            ? <Section><p style={muted}>No branches yet.</p></Section>
            : <>{blocks.map(({ br, b, untraced }) => <BranchBlock key={br.id} name={br.name} b={b} untraced={untraced} />)}
                <p style={muted}>Shares today are from money still in. They only show the figures: investor agreements do not change by themselves.</p></>;
        })()
      ) : tab === "held" ? (
        <>
          <HeldTable rows={heldRows(heldLines, places, brand.groupName)} base={base} />
          <BankSplit rows={bankSplit} />
        </>
      ) : tab === "statement" ? (
        <PersonStatement businessId={businessId} all={all} places={places} ownerName={ownerName} q={{ person: q.person, place: q.place, from, to }} />
      ) : all.length === 0 ? (
        <EmptyState>No owner or investor money is in the books yet. Record it on <Link href="/accounting/owner-money">Owner money in and out</Link> or <Link href="/funding/transactions">Money received and returned</Link>.</EmptyState>
      ) : tab === "places" ? (
        <>
          <Section>
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 760 }} data-no-filters>
                <thead>
                  <tr>
                    <th style={cell}>Place</th>
                    <th style={right}>You put in</th><th style={right}>You took back</th>
                    <th style={right}>Investors put in</th><th style={right}>Paid back to them</th>
                    <th style={right}>Money still in</th><th style={right}>Profit paid</th>
                  </tr>
                </thead>
                <tbody>
                  {tree.map((n) => (
                    <tr key={n.key} style={{ background: n.key === chosen?.key ? "#eff6ff" : undefined }}>
                      <td style={{ ...cell, paddingLeft: 10 + n.level * 22, fontWeight: n.level < 2 ? 700 : 400 }}>
                        <Link href={`${base}&place=${n.key}#detail`}>{n.label}</Link>
                      </td>
                      <td style={right}>{money(n.totals.ownerIn)}</td>
                      <td style={right}>{money(n.totals.ownerBack)}</td>
                      <td style={right}>{money(n.totals.investorsIn)}</td>
                      <td style={right}>{money(n.totals.investorsBack)}</td>
                      <td style={{ ...right, fontWeight: 700 }}>{inr(n.stillIn)}</td>
                      <td style={right}>{money(n.totals.profitPaid)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p style={muted}>A division&rsquo;s line includes its branches; the group&rsquo;s line includes everything. Click a place to see who and the entries. A minus means more was taken out there than put in (taken from what that place earned).</p>
          </Section>

          {chosen && (
            <div id="detail">
              <Section title={`${chosen.label}: who has money here`}>
                <People node={chosen} />
              </Section>
              <Section title={`${chosen.label}: entries booked exactly here`}>
                <Entries list={chosen.own} ownerName={ownerName} />
              </Section>
            </div>
          )}
        </>
      ) : (
        persons.map((p) => (
          <Section key={p.key} title={`${p.name}${p.isOwner ? " (owner)" : ""}: still in ${inr(p.total.stillIn)}`}>
            <p className="no-print" style={{ margin: "0 0 8px" }}><Link href={`${PAGE}?tab=statement&person=${p.isOwner ? "owner" : p.key}&to=${to}`}>See every date (statement)</Link></p>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr><th style={cell}>Place</th><th style={right}>Put in</th><th style={right}>Taken back</th><th style={right}>Still in</th><th style={right}>Profit paid</th></tr></thead>
              <tbody>
                {p.places.map((x) => (
                  <tr key={x.key}>
                    <td style={cell}><Link href={`${base}&place=${x.key}#detail`}>{x.label}</Link></td>
                    <td style={right}>{money(x.line.putIn)}</td>
                    <td style={right}>{money(x.line.back)}</td>
                    <td style={{ ...right, fontWeight: 700 }}>{inr(x.line.stillIn)}</td>
                    <td style={right}>{money(x.line.profit)}</td>
                  </tr>
                ))}
                <tr>
                  <td style={{ ...cell, fontWeight: 700 }}>Total</td>
                  <td style={{ ...right, fontWeight: 700 }}>{money(p.total.putIn)}</td>
                  <td style={{ ...right, fontWeight: 700 }}>{money(p.total.back)}</td>
                  <td style={{ ...right, fontWeight: 700 }}>{inr(p.total.stillIn)}</td>
                  <td style={{ ...right, fontWeight: 700 }}>{money(p.total.profit)}</td>
                </tr>
              </tbody>
            </table>
          </Section>
        ))
      )}

      <div style={{ ...box, marginTop: 16 }} className="no-print">
        <p style={{ ...muted, margin: 0 }}>
          Your money comes from the books: money put in or taken out, bills you paid yourself, cash you took at closing and your opening capital. Profit earned is not added here; see <Link href="/reports">Reports</Link>.
          Investors&rsquo; money: money received, paid back, profit paid, bills paid from their money and stock they brought in. Set the place of your older entries on <Link href="/accounting/owner-money#history">Owner money in and out</Link>.
        </p>
      </div>
    </main>
  );
}

export default function MoneyByPlacePage(props: Props) {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <Content {...props} />
    </Suspense>
  );
}
