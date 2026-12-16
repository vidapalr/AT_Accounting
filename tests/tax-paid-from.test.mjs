// Author: Ravi Shanker Vidapalapati
// Created (16 Dec 2026, tracker 1.61 part C): "Paid from" on income tax payments, and its posting rule.
import test from "node:test";
import assert from "node:assert/strict";
import { parsePaidFrom, paidFromWords, isBusinessMoney } from "../src/lib/tax/paid-from.ts";
import { taxChallanEntry } from "../src/lib/ledger/posting-rules.ts";

test("paid from: business bank, business cash, own money, already in Owner money; anything else refused", () => {
  assert.deepEqual(parsePaidFrom("BANK:3"), { paidFrom: "BUSINESS_BANK", bankAccountId: 3, cashAccountId: null });
  assert.deepEqual(parsePaidFrom("CASH:12"), { paidFrom: "BUSINESS_CASH", bankAccountId: null, cashAccountId: 12 });
  assert.equal(parsePaidFrom("OWN").paidFrom, "OWNER_OWN");
  assert.equal(parsePaidFrom("OWNER_MONEY").paidFrom, "OWNER_MONEY_ENTRY");
  for (const bad of ["", "BANK:", "BANK:0", "BANK:-1", "BANK:1.5", "INVESTOR:4", "CASH:abc", "own"]) assert.equal(parsePaidFrom(bad), null, bad);
  assert.equal(isBusinessMoney(parsePaidFrom("BANK:3")), true);
  assert.equal(isBusinessMoney(parsePaidFrom("OWN")), false);
  assert.equal(isBusinessMoney(parsePaidFrom("OWNER_MONEY")), false, "already booked in Owner money: never twice");
  assert.equal(paidFromWords(null, null), "Not recorded");
  assert.match(paidFromWords("BUSINESS_BANK", "Bank: HDFC ••1234"), /HDFC.*drawings/);
});

test("posting: tax paid from the business is the owner's drawings (capital down, bank or cash down), balanced, to the paisa", () => {
  const d = taxChallanEntry({ id: 7, date: "2026-12-15", amount: "12500.50", kind: "ADVANCE", serial: "00042", settlement: { kind: "ACCOUNT", accountCode: "1010" } });
  assert.equal(d.sourceType, "TAX_CHALLAN");
  assert.equal(d.sourceId, 7);
  assert.equal(d.entryDate, "2026-12-15");
  const dr = d.lines.filter((l) => l.debit > 0n), cr = d.lines.filter((l) => l.credit > 0n);
  assert.deepEqual(dr.map((l) => [l.accountCode, l.debit]), [["3000", 1_250_050n]]);
  assert.deepEqual(cr.map((l) => [l.accountCode, l.credit]), [["1010", 1_250_050n]]);
  assert.match(d.description, /drawings/);
});
