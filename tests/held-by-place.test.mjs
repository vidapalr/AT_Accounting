// Author: Ravi Shanker Vidapalapati
// Created (19 Dec 2026, tracker 1.74): the rules of "Money held by the group" (held-by-place.ts), pure.
import test from "node:test";
import assert from "node:assert/strict";
import { addLine, heldRows, NO_HELD } from "../src/lib/held-by-place.ts";

const places = { divisions: [{ id: 1, name: "Sarees" }], branches: [{ id: 10, name: "Branch 1", divisionId: 1 }, { id: 20, name: "Branch 2", divisionId: 1 }] };
const L = (branchId, sourceType, debit, credit, divisionId = 1) => ({ divisionId, branchId, sourceType, debit: BigInt(debit), credit: BigInt(credit) });

test("each kind of money goes to its own column; held = all in minus all out", () => {
  let h = NO_HELD;
  for (const l of [L(20, "SALES_RECEIPT", 200000, 0), L(20, "FUNDING_RECEIPT", 99000, 0), L(20, "FUNDING_RECEIPT", 0, 10000),
    L(20, "PURCHASE_PAYMENT", 0, 150000), L(20, "OWNER_MONEY", 1000, 0), L(20, "CASH_TAKEN", 0, 500), L(20, "CASH_DEPOSIT", 5000, 5000)]) h = addLine(h, l);
  assert.deepEqual(h, { tookIn: 200000n, investorIn: 99000n, ownerIn: 1000n, paidFor: 150000n, paidInvestors: 10000n, ownerOut: 500n, moved: 0n, held: 139500n, paidBills: 150000n });
});

test("rows: group total includes divisions and branches; a branch line counts under its own division; below zero stays negative", () => {
  const rows = heldRows([L(20, "SALES_RECEIPT", 1000, 0), L(10, "EXPENSE", 0, 3000), L(null, "EXPENSE", 0, 200, 1), L(null, "OWNER_MONEY", 500, 0, null),
    L(20, "SALES_RECEIPT", 50, 0, null)], places, "Abhiram Group");
  const by = Object.fromEntries(rows.map((r) => [r.key, r]));
  assert.deepEqual(rows.map((r) => r.key), ["g", "d1", "b10", "b20"]);
  assert.equal(by.b20.total.held, 1050n, "a branch line without its division still counts at that branch");
  assert.equal(by.b10.total.held, -3000n);
  assert.equal(by.d1.own.held, -200n); assert.equal(by.d1.total.held, -2150n);
  assert.equal(by.g.total.held, -1650n, "group = own 500 + division -2150");
});

test("places only in the books (not in the lists) still show; an empty list gives one group row of nothing", () => {
  const rows = heldRows([L(99, "SALES_RECEIPT", 700, 0, 7)], places, "G");
  assert.ok(rows.some((r) => r.key === "b99" && r.total.held === 700n));
  assert.equal(rows[0].total.held, 700n);
  const empty = heldRows([], { divisions: [], branches: [] }, "G");
  assert.equal(empty.length, 1); assert.equal(empty[0].total.held, 0n);
});
