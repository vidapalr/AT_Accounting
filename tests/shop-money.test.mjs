import test from "node:test";
import assert from "node:assert/strict";
import { parsePaidFrom, paidFromAllowed } from "../src/lib/shop-money-core.ts";

const money = { drawers: [{ id: 4, name: "KP cash" }], investors: [{ partyId: 9, name: "Ravi", agreementId: 3, agreementNo: "AG-1", banks: [{ id: 12, label: "SBI" }] }] };

test("paid-from choices read back and only offered sources pass", () => {
  assert.deepEqual(parsePaidFrom("CASH:4"), { kind: "CASH", drawerId: 4 });
  assert.deepEqual(parsePaidFrom("IBANK:12:9"), { kind: "INVESTOR_BANK", bankId: 12, partyId: 9 });
  assert.deepEqual(parsePaidFrom("IDIRECT:9"), { kind: "INVESTOR_DIRECT", partyId: 9 });
  for (const bad of ["", "CASH:0", "CASH:x", "IBANK:12", "BANK:3", "IDIRECT:-1"]) assert.equal(parsePaidFrom(bad), null, bad);
  assert.equal(paidFromAllowed(money, parsePaidFrom("CASH:4")), true);
  assert.equal(paidFromAllowed(money, parsePaidFrom("CASH:5")), false);          // another branch's drawer
  assert.equal(paidFromAllowed(money, parsePaidFrom("IBANK:12:9")), true);
  assert.equal(paidFromAllowed(money, parsePaidFrom("IBANK:13:9")), false);      // bank not theirs
  assert.equal(paidFromAllowed(money, parsePaidFrom("IDIRECT:8")), false);       // investor not funding this branch
});
