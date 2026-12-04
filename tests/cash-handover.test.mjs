import test from "node:test";
import assert from "node:assert/strict";

const H = await import("../src/lib/cash-handover.ts");
const j = (o) => JSON.stringify(o);

test("we pay Rs 70 with a Rs 100 note and get Rs 30 back by UPI", () => {
  const h = H.parseHandover(j({ given: { 100: 1 }, onlineRs: 30, onlineBankId: 4 }));
  const r = H.checkHandover(h, "OUT", 7000n);
  assert.equal(r.kind, "OK");
  assert.deepEqual(r.online, { paise: 3000n, bankId: 4, direction: "CASH_TO_BANK" });
  assert.deepEqual(r.outOfDrawer, { 100: 1 });
  assert.equal(H.drawerChangePaise(r), -10000n, "the drawer gave a full Rs 100");
});

test("customer pays Rs 500 for Rs 470 and we send Rs 30 change by UPI", () => {
  const r = H.checkHandover(H.parseHandover(j({ given: { 500: 1 }, onlineRs: 30, onlineBankId: 2 })), "IN", 47000n);
  assert.equal(r.kind, "OK");
  assert.equal(r.online.direction, "BANK_TO_CASH");
  assert.equal(H.drawerChangePaise(r), 50000n);
});

test("notes and coins, mixed change, and the mistakes", () => {
  assert.equal(H.checkHandover(H.parseHandover(j({ given: { 500: 1 }, back: { 20: 1, 10: 1 } })), "IN", 47000n).kind, "OK");
  assert.equal(H.checkHandover(H.parseHandover(j({ given: { 100: 1 }, givenCoins: 5 })), "IN", 10500n).kind, "OK");
  assert.equal(H.checkHandover(H.parseHandover(j({ given: { 100: 1 }, back: { 20: 1 }, onlineRs: 10, onlineBankId: 1 })), "OUT", 7000n).kind, "OK");
  const short = H.checkHandover(H.parseHandover(j({ given: { 50: 1 } })), "IN", 7000n);
  assert.equal(short.kind, "ERROR");
  assert.match(short.reason, /less/);
  const more = H.checkHandover(H.parseHandover(j({ given: { 100: 1 } })), "OUT", 7000n);
  assert.match(more.reason, /change/);
  assert.equal(H.checkHandover(H.parseHandover(j({ given: { 100: 1 }, onlineRs: 30 })), "OUT", 7000n).kind, "ERROR", "online needs a bank");
  assert.equal(H.checkHandover(H.parseHandover(j({ onlineRs: 30, onlineBankId: 1 })), "OUT", 7000n).kind, "ERROR", "online needs notes");
  assert.equal(H.checkHandover(H.parseHandover(""), "IN", 100n).kind, "NONE");
  assert.equal(H.checkHandover(H.parseHandover("{bad"), "IN", 100n).kind, "NONE");
  assert.equal(H.checkHandover(H.parseHandover(j({ given: {} })), "IN", 100n).kind, "NONE");
});

import { changeSettlementEntry } from "../src/lib/ledger/posting-rules.ts";

test("change paid by UPI moves money between the drawer and the bank in the books", () => {
  const cash = { kind: "ACCOUNT", accountCode: "1000" };
  const bank = { kind: "ACCOUNT", accountCode: "1010" };
  const dims = { divisionId: 1, branchId: 1 };
  // Refund ₹70 with a ₹100 note, customer sends ₹30 back by UPI: drawer -30, bank +30.
  const out = changeSettlementEntry({ id: 1, date: "2026-12-04", amount: "30.00", direction: "CASH_TO_BANK", dims, cash, bank, ref: "refund" });
  const line = (d, code) => d.lines.find((l) => l.accountCode === code);
  assert.equal(line(out, "1010").debit, 3000n);
  assert.equal(line(out, "1000").credit, 3000n);
  // Bill ₹470 paid with ₹500, ₹30 change paid by UPI: drawer +30, bank -30.
  const back = changeSettlementEntry({ id: 2, date: "2026-12-04", amount: "30.00", direction: "BANK_TO_CASH", dims, cash, bank, ref: "bill" });
  assert.equal(line(back, "1000").debit, 3000n);
  assert.equal(line(back, "1010").credit, 3000n);
});
