// Author: Ravi Shanker Vidapalapati
// Created (17 Dec 2026, tracker 1.70, review D17): code checks for the screen actions in this review (the routines
// themselves are tested on a real database in cash-drawer, money-form-references and pay-person-transfer).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { paidDateProblem, isCalendarDate } from "../src/lib/money-date.ts";
import { cashLeavingDrawerPaise } from "../src/lib/cash-handover.ts";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("the date rule: real dates up to today only", () => {
  assert.equal(paidDateProblem("2026-12-17", "2026-12-17"), null);
  assert.equal(paidDateProblem("2026-01-01", "2026-12-17"), null);
  assert.match(paidDateProblem("2026-12-18", "2026-12-17"), /cannot be dated after today/);
  assert.match(paidDateProblem("2026-02-30", "2026-12-17"), /valid date/);
  assert.match(paidDateProblem("", "2026-12-17"), /valid date/);
  assert.equal(isCalendarDate("2028-02-29"), true); assert.equal(isCalendarDate("2027-02-29"), false);
});

test("cash leaving the drawer = notes handed over - notes given back (UPI change goes to the bank)", () => {
  const n = (given, back = {}, onlineRs = 0) => JSON.stringify({ given, back, onlineRs, onlineBankId: onlineRs ? 1 : null });
  assert.deepEqual(cashLeavingDrawerPaise(n({ 500: 1 }, {}, 100), 40_000n), { totalPaise: 50_000n, onlineChangePaise: 10_000n });
  assert.deepEqual(cashLeavingDrawerPaise(n({ 500: 1 }, { 100: 1 }), 40_000n), { totalPaise: 40_000n, onlineChangePaise: 0n });
  assert.deepEqual(cashLeavingDrawerPaise(n({ 500: 1 }, { 50: 1 }, 50), 40_000n), { totalPaise: 45_000n, onlineChangePaise: 5_000n });
  assert.deepEqual(cashLeavingDrawerPaise("", 40_000n), { totalPaise: 40_000n, onlineChangePaise: 0n }, "no notes counted: the amount");
  assert.deepEqual(cashLeavingDrawerPaise(n({ 100: 1 }), 40_000n), { totalPaise: 40_000n, onlineChangePaise: 0n }, "notes that do not add up are refused by the save");
});

test("every screen that pays from a drawer with counted notes checks the cash that physically leaves it", () => {
  for (const f of ["expense-create", "expense-payment-save", "shop-spending-core", "supplier-pay-create", "staff-advance-actions", "returns-actions"]) {
    assert.match(read(`src/lib/${f}.ts`), /drawerCashOutProblem\(conn/, f);
  }
});

test("every money save refuses a date after today", () => {
  for (const f of ["expense-create", "expense-payment-save", "supplier-pay-create", "sale-payment-actions", "customer-credit-actions", "funding-receipt-actions",
    "investor-payment-core", "gst-actions", "payroll-actions", "purchase-payment-actions", "advance-actions", "party-actions", "sales-actions", "pay-person-actions",
    "owner-money-save", "cash-deposit-save"]) {
    assert.match(read(`src/lib/${f}.ts`), /paidDateProblem\(/, f);
  }
});

test("a refund's method is never filled in for the person", () => {
  assert.doesNotMatch(read("src/lib/returns-actions.ts"), /: cashId \? "CASH" : "BANK_TRANSFER"/);
});

test("Mark as checked asks what was found and never chooses for the owner", () => {
  const page = read("src/app/(workspace)/accounting/pay-person/page.tsx");
  assert.match(page, /name="found" required defaultValue=""/);
  assert.match(page, /value="PAID">Payment was made/); assert.match(page, /value="NOT_PAID">No money went out/);
});
