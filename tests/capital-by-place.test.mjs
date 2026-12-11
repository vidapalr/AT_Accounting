import test from "node:test";
import assert from "node:assert/strict";
import { byPerson, ownerLine, placed, rollUp } from "../src/lib/capital-by-place.ts";

const places = {
  divisions: [{ id: 1, name: "Clothes" }, { id: 2, name: "Medicals" }],
  branches: [{ id: 10, name: "Narasaraopet", divisionId: 1 }, { id: 11, name: "Guntur", divisionId: 1 }, { id: 20, name: "Pharmacy 1", divisionId: 2 }],
};
const O = { kind: "OWNER" };
const ravi = { kind: "INVESTOR", partyId: 5, name: "Ravi" };
const sita = { kind: "INVESTOR", partyId: 6, name: "Sita" };
const mv = (who, kind, amount, divisionId, branchId, ref = "x") => ({ who, kind, amount, divisionId, branchId, date: "2026-11-01", source: "test", ref });

const list = [
  mv(O, "IN", 10_00_000n, null, null),
  mv(O, "IN", 5_00_000n, 1, null),
  mv(O, "BACK", 1_00_000n, null, 10), // branch with no division: takes Clothes
  mv(ravi, "IN", 3_00_000n, 1, 10),
  mv(ravi, "PROFIT", 20_000n, 1, 10),
  mv(sita, "IN", 2_00_000n, 2, 20),
  mv(sita, "BACK", 50_000n, 2, 20),
  mv(sita, "IN", 0n, 2, 20), // zero ignored
];

test("roll-up: group holds everything, division holds its branches, branch only itself", () => {
  const t = rollUp(list, places, "Owner");
  const g = t.find((n) => n.key === "G");
  assert.equal(g.totals.ownerIn, 15_00_000n);
  assert.equal(g.totals.ownerBack, 1_00_000n);
  assert.equal(g.totals.investorsIn, 5_00_000n);
  assert.equal(g.totals.investorsBack, 50_000n);
  assert.equal(g.totals.profitPaid, 20_000n);
  assert.equal(g.stillIn, 15_00_000n - 1_00_000n + 5_00_000n - 50_000n);
  assert.equal(g.own.length, 1); // only the group-level money
  const clothes = t.find((n) => n.key === "D1");
  assert.equal(clothes.stillIn, 5_00_000n - 1_00_000n + 3_00_000n);
  const nrt = t.find((n) => n.key === "B10");
  assert.equal(nrt.stillIn, -1_00_000n + 3_00_000n);
  assert.equal(nrt.people[0].name, "Owner"); // owner first
  assert.equal(nrt.people[1].profit, 20_000n);
  assert.deepEqual(t.map((n) => n.key), ["G", "D1", "B10", "D2", "B20"]); // Guntur has no money: left out
});

test("by person: each person's money at the exact place, owner first, totals add up", () => {
  const p = byPerson(list, places, "Owner");
  assert.deepEqual(p.map((x) => x.name), ["Owner", "Ravi", "Sita"]);
  assert.deepEqual(p[0].places.map((x) => x.label), ["Group level", "Clothes", "Narasaraopet"]);
  assert.equal(p[0].total.stillIn, 14_00_000n);
  assert.equal(p[2].total.stillIn, 1_50_000n);
});

test("a place that no longer exists keeps its money under a number; branch fills its division", () => {
  const t = rollUp([mv(ravi, "IN", 100n, null, 99)], places, "Owner");
  assert.ok(t.some((n) => n.label === "Branch 99"));
  assert.equal(placed(mv(O, "IN", 1n, null, 20), places).divisionId, 2);
  assert.equal(rollUp([], places, "Owner")[0].stillIn, 0n);
});

test("owner's capital lines: credit is money in, debit is money taken back, zero is skipped", () => {
  const base = { divisionId: null, branchId: null, date: "2026-11-01", ref: "J1" };
  assert.equal(ownerLine({ ...base, credit: 500n, debit: 0n, sourceType: "OWNER_MONEY" }).kind, "IN");
  const back = ownerLine({ ...base, credit: 0n, debit: 300n, sourceType: "CASH_TAKEN" });
  assert.equal(back.kind, "BACK");
  assert.equal(back.amount, 300n);
  assert.match(back.source, /Cash you took/);
  assert.equal(ownerLine({ ...base, credit: 5n, debit: 5n, sourceType: null }), null);
  assert.equal(ownerLine({ ...base, credit: 5n, debit: 0n, sourceType: null }).source, "Other entries in the books");
});
