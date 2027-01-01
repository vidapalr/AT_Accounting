// Author: Ravi Shanker Vidapalapati
// Created (1 Jan 2027, tracker: My money Year statements): the tax package rules (my-money-year.ts): profit and loss
// lines, balance sheet, the check from the start, equity gains tax, the owner's money in the business, and the
// "earlier this year" line check.
import test from "node:test";
import assert from "node:assert/strict";
import { checkYearLine, gainsTax, ownerEquity, yearStatements } from "../src/lib/my-money-year.ts";

const R = (r) => BigInt(Math.round(r * 100));

test("equity gains: 20% short term, 12.5% long term above Rs 1,25,000, 4% cess; a short loss reduces long gains", () => {
  assert.equal(gainsTax(0n, R(125000)).tax, 0n, "long gains up to Rs 1,25,000 are not taxed");
  assert.equal(gainsTax(0n, R(225000)).tax, R(13000), "12.5% of 1,00,000 = 12,500 + 4% = 13,000");
  assert.equal(gainsTax(R(10000), 0n).tax, R(2080), "20% of 10,000 = 2,000 + 4% = 2,080");
  assert.equal(gainsTax(R(-50000), R(225000)).taxable.long, R(50000), "a short loss is set against long gains");
  assert.equal(gainsTax(R(10000), R(-5000)).taxable.short, R(10000), "a long loss is not set against short gains");
  assert.equal(gainsTax(R(-1), R(-1)).tax, 0n);
});

test("the owner's money in the business leaves out investor capital and profit shares (32xx) and their share of the profit", () => {
  const capital = [{ code: "3000", amount: R(500000) }, { code: "3200", amount: R(200000) }, { code: "3250", amount: R(-30000) }];
  assert.equal(ownerEquity(capital, R(120000), R(40000)), R(580000), "5,00,000 + 1,20,000 profit - 40,000 to investors");
  assert.equal(ownerEquity([], 0n, 0n), 0n);
  assert.equal(ownerEquity(capital, R(-50000), 0n), R(450000), "a loss reduces it");
});

test("earlier income lines: only gains may be below zero; the date must be in the year and before the My money start", () => {
  const base = { kind: "INTEREST_SAVINGS", amount: R(329), receivedOn: "2026-12-27", taxYear: 2026, start: "2027-01-01", today: "2027-01-01" };
  assert.equal(checkYearLine(base), null);
  assert.equal(checkYearLine({ ...base, receivedOn: null }), null, "the date is optional");
  assert.match(checkYearLine({ ...base, kind: "SALARY" }), /Choose/);
  assert.match(checkYearLine({ ...base, amount: null }), /number/);
  assert.match(checkYearLine({ ...base, amount: 0n }), /zero/);
  assert.match(checkYearLine({ ...base, amount: R(-5) }), /Only a gain/);
  assert.equal(checkYearLine({ ...base, kind: "GAIN_SHORT", amount: R(-1500) }), null, "a loss on a sale");
  assert.match(checkYearLine({ ...base, receivedOn: "2026-03-31" }), /tax year/, "the day before the year");
  assert.match(checkYearLine({ ...base, receivedOn: "2027-01-01" }), /My money itself/, "from the start on it is entered in My money");
  assert.match(checkYearLine({ ...base, start: null, receivedOn: "2027-01-02" }), /future/);
});

// A small year: start 1 Jan 2027, today 20 Jan 2027.
const base = () => ({
  taxYear: 2026, from: "2026-04-01", to: "2027-03-31", asOn: "2027-01-20", start: "2027-01-01",
  salary: { gross: R(455616.09), taxable: R(380616.09), tds: R(27572), employers: 1 },
  entries: [
    { date: "2027-01-05", kind: "EXPENSE", amount: R(2000), interest: 0n, category: "Groceries" },
    { date: "2027-01-06", kind: "INCOME", amount: R(500), interest: 0n, category: "Interest" },
    { date: "2027-01-07", kind: "INCOME", amount: R(10000), interest: 0n, category: "Gift received" },
    { date: "2027-01-12", kind: "LOAN_PAID", amount: R(17663), interest: R(12022), category: null },
    { date: "2027-01-15", kind: "TRANSFER", amount: R(1000), interest: 0n, category: null },
    { date: "2027-01-16", kind: "INVEST", amount: R(5000), interest: 0n, category: null },
  ],
  yearLines: [{ kind: "INTEREST_SAVINGS", amount: R(329) }, { kind: "GAIN_LONG", amount: R(3000) }],
  business: { proprietor: true, shareYear: R(90000), shareSinceStart: R(8000), equityNow: R(208000), equityAtStart: R(200000) },
  // Bank started at 1,00,000: -2,000 +500 +10,000 -17,663 -5,000 = 85,837. Card owed 1,000 (transfer paid it off, -1,000 + 1,000).
  accounts: [
    { name: "Canara", kind: "BANK", balance: R(84837), startBalance: R(100000) },
    { name: "SBI card", kind: "CREDIT_CARD", balance: 0n, startBalance: R(-1000) },
  ],
  loans: [{ party: "Canara home loan", direction: "TAKEN", outstanding: R(1653558 - 5641), atStart: R(1653558), status: "OPEN" },
    { party: "Brother", direction: "GIVEN", outstanding: R(34842.13), atStart: R(34842.13), status: "OPEN" }],
  investments: [{ name: "SBI Small Cap", kind: "MUTUAL_FUND", invested: R(47500), value: R(52000), valueOn: "2027-01-20", investedAtStart: R(42500), status: "ACTIVE" }],
});

test("profit and loss: salary, business share, interest with earlier lines, gains; gifts not taxed; spending with loan interest", () => {
  const y = yearStatements(base());
  const inc = Object.fromEntries(y.pnl.income.map((l) => [l.label, l.amount]));
  assert.equal(inc["Salary (after the standard deduction)"], R(380616.09));
  assert.equal(inc["Abhiram Group: your share of the profit so far"], R(90000));
  assert.equal(inc.Interest, R(829), "500 in My money + 329 earlier this year");
  assert.equal(inc["Gains on equity sold, long term"], R(3000));
  assert.deepEqual(y.pnl.notTaxed, [{ label: "Gift received", amount: R(10000) }]);
  assert.deepEqual(y.pnl.spending.map((l) => [l.label, l.amount]), [["Groceries", R(2000)], ["Loan interest paid", R(12022)]], "spending by size, then loan interest");
  assert.equal(y.itr.otherSources, R(829));
  assert.equal(y.pnl.surplus, R(380616.09 + 90000 + 829 + 3000 - 14022));
});

test("balance sheet and the check from the start agree to the rupee; money taken from the business as income is flagged", () => {
  // Bank: 1,00,000 - 2,000 + 500 + 10,000 - 17,663 - 1,000 (card paid) - 5,000 = 84,837.
  const y = yearStatements(base());
  assert.equal(y.balance.totalLiabilities, R(1653558 - 5641), "the card is paid off; the loan after 5,641 principal");
  assert.ok(y.balance.assets.some((a) => a.label.startsWith("Money in Abhiram Group") && a.amount === R(208000)));
  // Start: 1,00,000 - 1,000 - 16,53,558 + 34,842.13 + 42,500 + 2,00,000. Since: +10,500 income -14,022 spent +8,000 share.
  assert.equal(y.check.opening, R(100000 - 1000 - 1653558 + 34842.13 + 42500 + 200000));
  assert.equal(y.check.gap, 0n, JSON.stringify(y.check, (k, v) => (typeof v === "bigint" ? v.toString() : v)));
  assert.equal(y.check.valueAbovePutIn, R(4500));
  assert.equal(y.balance.netWorth, y.check.closing + y.check.valueAbovePutIn, "the balance sheet is the check's closing plus value above cost");

  // "Drawings from business" typed as income in My money, but the business books do not show it: the bank is 5,000
  // more than the books explain, and the check says so.
  const i = base();
  i.entries.push({ date: "2027-01-18", kind: "INCOME", amount: R(5000), interest: 0n, category: "Drawings from business" });
  i.accounts[0].balance += R(5000);
  const z = yearStatements(i);
  assert.equal(z.pnl.takenFromBusiness, R(5000));
  assert.ok(!z.pnl.income.some((l) => l.label === "Drawings from business"), "not income");
  assert.equal(z.check.gap, R(5000));
});

test("income tax paid out of the business since the start is the owner's drawings: the check counts it", () => {
  const i = base();
  i.business = { ...i.business, equityNow: R(208000 - 7000), taxPaidSinceStart: R(7000) };
  const y = yearStatements(i);
  assert.equal(y.check.taxFromBusiness, R(7000));
  assert.equal(y.check.gap, 0n);
  i.business.taxPaidSinceStart = 0n;
  assert.equal(yearStatements(i).check.gap, R(-7000), "without it the check would be 7,000 out");
});

test("no start date: no check; a firm's profit is not the owner's; an overdrawn bank is owed", () => {
  const i = base();
  i.start = null;
  i.business = { proprietor: false, shareYear: R(90000), shareSinceStart: 0n, equityNow: R(1), equityAtStart: null };
  i.accounts[0].balance = R(-300);
  const y = yearStatements(i);
  assert.equal(y.check, null);
  assert.equal(y.itr.business, 0n);
  assert.ok(!y.balance.assets.some((a) => a.label.startsWith("Money in Abhiram Group")));
  assert.ok(y.balance.liabilities.some((l) => l.label === "Canara (overdrawn)" && l.amount === R(300)));
});
