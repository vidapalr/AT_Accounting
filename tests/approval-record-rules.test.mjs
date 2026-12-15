// Author: Ravi Shanker Vidapalapati
// Created (15 Dec 2026, tracker 1.60, review 09 D9-01): the rule for accepting the record an approval was posted as.
import test from "node:test";
import assert from "node:assert/strict";
import { recordProblem, decimalToPaise, identityProblem } from "../src/lib/approval-record-rules.ts";

const expect = { kind: "EXPENSE", businessId: 7, amountPaise: 1_000_000n };
const good = { type: "EXPENSE", id: 42, no: "EXP-42", businessId: 7, amountPaise: 1_000_000n, rows: 1, voidRows: 0 };

test("money text to paise is exact", () => {
  assert.equal(decimalToPaise("10000.00"), 1_000_000n);
  assert.equal(decimalToPaise("0.5"), 50n);
  assert.equal(decimalToPaise("700"), 70_000n);
  assert.equal(decimalToPaise("1.234"), null);
  assert.equal(decimalToPaise("abc"), null);
});

test("a matching record is accepted", () => {
  assert.equal(recordProblem(expect, good), null);
  assert.equal(recordProblem({ ...expect, kind: "SHOP_SPENDING" }, good), null, "shop spending is saved as an expense");
});

test("missing, wrong kind, other company, void, part void or other amount are each refused with a reason", () => {
  assert.match(recordProblem(expect, null), /could not be found/);
  assert.match(recordProblem(expect, { ...good, rows: 0 }), /not in this company's books/);
  assert.match(recordProblem(expect, { ...good, type: "PURCHASE" }), /purchase instead of expense/);
  assert.match(recordProblem(expect, { ...good, businessId: 8 }), /another company/);
  assert.match(recordProblem(expect, { ...good, voidRows: 1 }), /cancelled \(void\)/);
  assert.match(recordProblem({ ...expect, kind: "SUPPLIER_PAYMENT" }, { ...good, type: "SUPPLIER_PAYMENT", rows: 3, voidRows: 1 }), /Part of the saved record/);
  assert.match(recordProblem(expect, { ...good, amountPaise: 999_999n }), /different amount/);
  assert.match(recordProblem({ ...expect, kind: "STAFF_ADVANCE" }, good), /cannot be matched/);
});

test("a zero-rupee record is not accepted for a non-zero approval", () => {
  assert.match(recordProblem(expect, { ...good, amountPaise: 0n }), /different amount/);
});

// Tracker 1.60 (review D10-03): the same amount is not enough; it must be the approved payment or expense.
test("identity: supplier, date and hand-chosen bills must be the approved ones", () => {
  const found = { type: "SUPPLIER_PAYMENT", id: null, no: "PB-1", businessId: 7, amountPaise: 5_000_000n, rows: 1, voidRows: 0, supplierIds: [2], parts: { 90: 5_000_000n }, dates: ["2026-12-15"] };
  assert.match(identityProblem("SUPPLIER_PAYMENT", { supplier_id: "1" }, found), /different supplier/);
  assert.equal(identityProblem("SUPPLIER_PAYMENT", { supplier_id: "2", payment_date: "2026-12-15" }, found), null);
  assert.match(identityProblem("SUPPLIER_PAYMENT", { supplier_id: "2", payment_date: "2026-12-16" }, found), /different date/);
  assert.match(identityProblem("SUPPLIER_PAYMENT", { supplier_id: "2", part_91: "50000" }, found), /different bills/);
  assert.match(identityProblem("SUPPLIER_PAYMENT", { supplier_id: "2", part_90: "40000", part_91: "10000" }, found), /different bills/);
  assert.match(identityProblem("SUPPLIER_PAYMENT", { supplier_id: "2" }, { ...found, supplierIds: [2, -1] }), /different supplier/, "a bill with no supplier never matches");
  assert.match(identityProblem("SUPPLIER_PAYMENT", { supplier_id: "2" }, { ...found, supplierIds: [] }), /different supplier/);
});

test("identity: an expense must have the approved kind of cost, payee and description", () => {
  const found = { type: "EXPENSE", id: 1, no: "E-1", businessId: 7, amountPaise: 1n, rows: 1, voidRows: 0, category: "RENT", description: "Shop rent Dec", payee: "Ravi" };
  assert.equal(identityProblem("EXPENSE", { category: "RENT", description: " Shop rent Dec ", payee_name: "Ravi" }, found), null);
  assert.match(identityProblem("EXPENSE", { category: "TRANSPORT", description: "Shop rent Dec", payee_name: "Ravi" }, found), /different kind of cost/);
  assert.match(identityProblem("EXPENSE", { category: "RENT", description: "Shop rent Dec", payee_name: "Someone" }, found), /different payee/);
  assert.match(identityProblem("EXPENSE", { category: "RENT", description: "Godown rent", payee_name: "Ravi" }, found), /different description/);
  assert.equal(identityProblem("EXPENSE", { category: "RENT", description: "Shop rent Dec", payee_name: "" }, { ...found, payee: null }), null, "no payee on both sides");
});

test("identity: shop spending matches its kind's category and its note", () => {
  const found = { type: "EXPENSE", id: 1, no: "E-1", businessId: 7, amountPaise: 1n, rows: 1, voidRows: 0, category: "TRANSPORT", description: "Auto, transport or delivery: Auto to the bank · Approved by Owner", payee: null };
  assert.equal(identityProblem("SHOP_SPENDING", { kind: "TRANSPORT", note: "Auto to the bank", payee: "" }, found), null);
  assert.match(identityProblem("SHOP_SPENDING", { kind: "TRANSPORT", note: "Courier", payee: "" }, found), /different description/);
  assert.match(identityProblem("SHOP_SPENDING", { kind: "NOT_A_KIND", note: "Auto to the bank" }, found), /different kind of cost/);
});

// Tracker 1.60 (review D10 follow-up), Ravi Shanker Vidapalapati: the whole note, the drawer, dates, method and source.
test("identity: shop spending compares the WHOLE note (shortened only as the save shortens it) and the cash drawer", () => {
  const label = "Auto, transport or delivery";
  const base = { type: "EXPENSE", id: 1, no: "E-1", businessId: 7, amountPaise: 1n, rows: 1, voidRows: 0, category: "TRANSPORT", payee: null, cashAccountIds: [5] };
  const pay = { kind: "TRANSPORT", note: "Auto to the bank and back", payee: "", drawer: "5" };
  const tag = " · Approved by Owner";
  assert.equal(identityProblem("SHOP_SPENDING", pay, { ...base, description: `${label}: Auto to the bank and back${tag}` }), null);
  assert.equal(identityProblem("SHOP_SPENDING", pay, { ...base, description: `${label}: Auto to the bank and back · Approved by Another Owner` }), null, "another owner may post it");
  assert.match(identityProblem("SHOP_SPENDING", pay, { ...base, description: `${label}: Auto to the bank${tag}` }), /different description/, "same start, shorter note");
  assert.match(identityProblem("SHOP_SPENDING", { ...pay, note: "Auto to the bank" }, { ...base, description: `${label}: Auto to the bank and back${tag}` }), /different description/, "same start, longer note");
  assert.match(identityProblem("SHOP_SPENDING", pay, { ...base, description: `${label}: Auto to the bank and back` }), /different description/, "no approval tag");
  const long = "x".repeat(250);
  const kept = long.slice(0, 200 - tag.length);
  assert.equal(identityProblem("SHOP_SPENDING", { ...pay, note: long }, { ...base, description: `${label}: ${kept}${tag}` }), null, "a long note shortened as the save does");
  assert.match(identityProblem("SHOP_SPENDING", { ...pay, note: long }, { ...base, description: `${label}: ${kept.slice(1)}${tag}` }), /different description/);
  const ok = `${label}: Auto to the bank and back${tag}`;
  assert.match(identityProblem("SHOP_SPENDING", pay, { ...base, description: ok, cashAccountIds: [6] }), /approved cash drawer/);
  assert.match(identityProblem("SHOP_SPENDING", pay, { ...base, description: ok, cashAccountIds: [] }), /approved cash drawer/, "no payment at all");
  assert.match(identityProblem("SHOP_SPENDING", pay, { ...base, description: ok, cashAccountIds: [5, 6] }), /approved cash drawer/);
});

test("identity: an expense's date, and a supplier payment's method and source of money, must be the approved ones", () => {
  const ex = { type: "EXPENSE", id: 1, no: "E-1", businessId: 7, amountPaise: 1n, rows: 1, voidRows: 0, category: "RENT", description: "Rent", payee: "Ravi", date: "2026-12-01" };
  const p = { category: "RENT", description: "Rent", payee_name: "Ravi" };
  assert.equal(identityProblem("EXPENSE", { ...p, expense_date: "2026-12-01" }, ex), null);
  assert.match(identityProblem("EXPENSE", { ...p, expense_date: "2026-12-02" }, ex), /different date/);
  const sp = { type: "SUPPLIER_PAYMENT", id: null, no: "PB", businessId: 7, amountPaise: 1n, rows: 1, voidRows: 0, supplierIds: [2], parts: {}, dates: ["2026-12-15"], methods: ["UPI"], sources: ["BUSINESS_BANK"] };
  assert.equal(identityProblem("SUPPLIER_PAYMENT", { supplier_id: "2", payment_method: "UPI", payment_source: "BUSINESS_BANK" }, sp), null);
  assert.match(identityProblem("SUPPLIER_PAYMENT", { supplier_id: "2", payment_method: "CASH" }, sp), /different way/);
  assert.match(identityProblem("SUPPLIER_PAYMENT", { supplier_id: "2", payment_source: "OWNER_PERSONAL" }, sp), /different source of money/);
});
