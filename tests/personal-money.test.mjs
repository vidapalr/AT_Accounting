import { test } from "node:test";
import assert from "node:assert/strict";
import { entryEffect, linkEffect, cardStatus, nextDayOfMonth, netWorth, dueOnFor, loanMoveProblem } from "../src/lib/personal-money.ts";

test("each entry moves the right balances", () => {
  assert.deepEqual(entryEffect("EXPENSE", 50000n), { account: -50000n, toAccount: 0n, loan: 0n, invested: 0n, income: 0n, expense: 50000n });
  assert.equal(entryEffect("TRANSFER", 1000n).toAccount, 1000n);
  // EMI of 12,000 with 2,000 interest: loan goes down by 10,000, interest counts as spending
  const emi = entryEffect("LOAN_PAID", 1200000n, 200000n);
  assert.equal(emi.account, -1200000n); assert.equal(emi.loan, -1000000n); assert.equal(emi.expense, 200000n);
  const back = entryEffect("LOAN_RECEIVED", 550000n, 50000n);
  assert.equal(back.loan, -500000n); assert.equal(back.income, 50000n);
  assert.equal(entryEffect("INVEST", 100000n).invested, 100000n);
});

test("business-linked movements", () => {
  assert.equal(linkEffect("PUT_INTO_BUSINESS", 100n), -100n);
  assert.equal(linkEffect("BUSINESS_EXPENSE_PAID", 100n), -100n);
  assert.equal(linkEffect("TAKEN_FROM_BUSINESS", 100n), 100n);
  assert.equal(linkEffect("SHOP_CASH_TAKEN_HOME", 100n), 100n);
});

test("credit card: owed, available and next due date", () => {
  // Changed 1 Jan 2027: the due rule is { day, afterDays } (was a day number).
  assert.deepEqual(cardStatus(-3500000n, 10000000n, { day: 5, afterDays: null }, "2026-11-26"), { owed: 3500000n, available: 6500000n, nextDue: "2026-12-05" });
  assert.equal(nextDayOfMonth(31, "2026-02-10"), "2026-02-28");
  assert.equal(nextDayOfMonth(26, "2026-11-26"), "2026-11-26");
  assert.equal(nextDayOfMonth(5, "2026-12-20"), "2027-01-05");
  assert.equal(cardStatus(500n, null, { day: null, afterDays: null }, "2026-11-26").owed, 0n);
});

test("net worth", () => {
  assert.equal(netWorth({ accounts: 1000n, loansGiven: 500n, loansTaken: 300n, investments: 200n }), 1400n);
});

import { billCycles } from "../src/lib/personal-money.ts";
import { bankFromIfsc } from "../src/lib/ifsc.ts";

test("credit card grouped by bill cycle", () => {
  // Bill on the 15th, due on the 5th. Owed 2,000 at start (1 Oct).
  const lines = [
    { date: "2026-10-10", amount: -500000n },   // spent 5,000
    { date: "2026-10-20", amount: -300000n },   // spent 3,000 (next bill)
    { date: "2026-11-02", amount: 700000n },    // paid 7,000 from bank
    { date: "2026-11-20", amount: -100000n },   // spent 1,000 (open cycle)
  ];
  const r = billCycles({ lines, opening: -200000n, openingDate: "2026-10-01", billDay: 15, dueDay: 5, today: "2026-11-26" });
  assert.equal(r.past.length, 2);
  const [nov, oct] = r.past;
  assert.equal(oct.billOn, "2026-10-15"); assert.equal(oct.dueOn, "2026-11-05");
  assert.equal(oct.billAmount, 700000n); assert.equal(oct.paidSince, 700000n); assert.equal(oct.stillDue, 0n);
  assert.equal(nov.billOn, "2026-11-15"); assert.equal(nov.dueOn, "2026-12-05");
  assert.equal(nov.spent, 300000n); assert.equal(nov.billAmount, 300000n); assert.equal(nov.stillDue, 300000n);
  assert.equal(r.open.nextBillOn, "2026-12-15"); assert.equal(r.open.spent, 100000n); assert.equal(r.open.owedNow, 400000n);
});

test("IFSC gives the bank name", () => {
  assert.equal(bankFromIfsc("sbin0001234"), "State Bank of India");
  assert.equal(bankFromIfsc("HDFC0000001"), "HDFC Bank");
  assert.equal(bankFromIfsc("HDFC000001"), null);
});

// Author: Ravi Shanker Vidapalapati
// Created (1 Jan 2027, owner 1 Jan 13:01): a card due a number of days after each bill (ICICI and RBL: 20 days after
// the 18th), and which money moves fit which loan.
test("card due N days after the bill: each bill's own date; the next due is the last bill's while still ahead", () => {
  const rule = { day: null, afterDays: 20 };
  assert.equal(dueOnFor("2027-01-18", rule), "2027-02-07");
  assert.equal(dueOnFor("2027-02-18", rule), "2027-03-10", "February is short: 10 March, not the 7th");
  assert.equal(dueOnFor("2027-12-18", rule), "2028-01-07", "across the year end");
  assert.equal(dueOnFor("2027-01-18", { day: 7, afterDays: null }), "2027-02-07", "a day of the month, as before");
  const card = (today) => cardStatus(-100n, null, { ...rule, billDay: 18 }, today).nextDue;
  assert.equal(card("2027-01-01"), "2027-01-07", "the 18 Dec bill is due 7 Jan");
  assert.equal(card("2027-01-07"), "2027-01-07", "due today is still due");
  assert.equal(card("2027-01-08"), "2027-02-07", "then the 18 Jan bill");
  assert.equal(card("2027-01-18"), "2027-02-07", "on the bill day itself, that bill");
  assert.equal(card("2027-02-20"), "2027-03-10");
  const c = billCycles({ lines: [{ date: "2027-01-10", amount: -5000n }], opening: 0n, openingDate: "2026-12-31", billDay: 18, dueDay: null, dueAfterDays: 20, today: "2027-02-20" });
  assert.deepEqual(c.past.map((b) => [b.billOn, b.dueOn]).sort(), [["2027-01-18", "2027-02-07"], ["2027-02-18", "2027-03-10"]], "each bill is due 20 days after it");
  assert.ok(c.past.some((b) => b.billOn === "2027-02-18" && b.dueOn === "2027-03-10"));
});

test("loan moves: lent more and received fit money lent; borrowed more and paid fit a loan taken; closed loans refuse", () => {
  const given = { direction: "GIVEN", status: "OPEN" }, taken = { direction: "TAKEN", status: "OPEN" };
  assert.equal(loanMoveProblem("LOAN_GIVEN", given), null);
  assert.equal(loanMoveProblem("LOAN_RECEIVED", given), null);
  assert.equal(loanMoveProblem("LOAN_TAKEN", taken), null);
  assert.equal(loanMoveProblem("LOAN_PAID", taken), null);
  assert.match(loanMoveProblem("LOAN_PAID", given), /money you lent/, "an EMI cannot go against money lent");
  assert.match(loanMoveProblem("LOAN_GIVEN", taken), /loan you took/);
  assert.match(loanMoveProblem("LOAN_GIVEN", { ...given, status: "CLOSED" }), /closed/);
  assert.match(loanMoveProblem("LOAN_PAID", null), /Choose the loan/);
  assert.equal(loanMoveProblem("EXPENSE", null), null, "not a loan move");
});
