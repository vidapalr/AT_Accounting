// Author: Ravi Shanker Vidapalapati
// Created (15 Dec 2026, tracker 1.60, review 09 D9-01): the rule for accepting the record an approval was posted as.
import test from "node:test";
import assert from "node:assert/strict";
import { recordProblem, decimalToPaise } from "../src/lib/approval-record-rules.ts";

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
  assert.match(recordProblem(expect, { ...good, rows: 0 }), /missing from the books/);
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
