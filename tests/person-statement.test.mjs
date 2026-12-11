import test from "node:test";
import assert from "node:assert/strict";
import { passbook, transfers, accountLabel } from "../src/lib/person-statement.ts";
import { splitParts, nextAfter } from "../src/lib/pay-person.ts";
import { inPlace, placeLabel } from "../src/lib/capital-by-place.ts";

const who = { kind: "INVESTOR", partyId: 5, name: "Dhana" };
const mv = (date, kind, amount, extra = {}) => ({ who, kind, amount, divisionId: 1, branchId: 10, date, source: kind, ref: `${kind}-${date}`, ...extra });
const list = [
  mv("2026-03-01", "IN", 100000n),
  mv("2026-05-10", "PROFIT", 5000n, { paidTo: "Axis ••1234", transferNo: "TRF-0001" }),
  mv("2026-05-10", "BACK", 20000n, { paidTo: "Axis ••1234", transferNo: "TRF-0001" }),
  mv("2026-05-10", "IN", 30000n),
  mv("2026-08-01", "BACK", 10000n),
];

test("passbook: running balance by date; same day in, back, profit; profit does not reduce balance", () => {
  const b = passbook(list, () => "Branch A");
  assert.deepEqual(b.lines.map((l) => [l.date, l.balance]), [["2026-03-01", 100000n], ["2026-05-10", 130000n], ["2026-05-10", 110000n], ["2026-05-10", 110000n], ["2026-08-01", 100000n]]);
  assert.equal(b.profit, 5000n);
  assert.equal(b.closing, 100000n);
  assert.equal(b.lines[2].paidTo, "Axis ••1234");
});

test("passbook: from-date brings earlier money forward; to-date cuts off later lines", () => {
  const b = passbook(list, () => "x", { from: "2026-05-01", to: "2026-06-30" });
  assert.equal(b.opening, 100000n);
  assert.equal(b.lines.length, 3);
  assert.equal(b.closing, 110000n);
  assert.equal(passbook([], () => "x").closing, 0n);
});

test("transfers group parts of one bank transfer across supplier and investor", () => {
  const t = transfers([
    { transferNo: "TRF-0001", date: "2026-05-10", paidTo: "Axis ••1234", what: "Capital back", ref: "FTX-1", amount: 20000n },
    { transferNo: "TRF-0001", date: "2026-05-10", paidTo: null, what: "Supplier bill", ref: "PP-1", amount: 7000n },
    { transferNo: null, date: "2026-05-11", paidTo: null, what: "x", ref: "y", amount: 1n },
  ]);
  assert.equal(t.length, 1);
  assert.equal(t[0].total, 27000n);
  assert.equal(t[0].parts.length, 2);
  assert.equal(accountLabel("Axis Bank", "1234"), "Axis Bank ••1234");
});

test("pay a person: parts read from the form, empty ignored, bad amount refused", () => {
  const f = new FormData();
  f.set("sup_3_1", "7,000"); f.set("cap_9", "20000"); f.set("pro_9", "5000.50"); f.set("trt_9", "COST"); f.set("cap_10", "");
  const r = splitParts(f);
  assert.equal(r.ok, true);
  assert.equal(r.lines.length, 3);
  assert.equal(r.total, 3200050n);
  assert.deepEqual(r.lines.find((l) => l.kind === "PROFIT"), { kind: "PROFIT", agreementId: 9, amount: 500050n, treatment: "COST" });
  const bad = new FormData(); bad.set("cap_9", "abc");
  assert.equal(splitParts(bad).ok, false);
  assert.equal(splitParts(new FormData()).ok, false);
  const noDiv = new FormData(); noDiv.set("sup_3", "10");
  assert.equal(splitParts(noDiv).ok, false);
  assert.equal(nextAfter([null, "TRF-0009", "TRF-0002", "X-1"]), "TRF-0010");
  assert.equal(nextAfter([]), "TRF-0001");
});

test("place filter keeps a division's branches; labels", () => {
  const places = { divisions: [{ id: 1, name: "Clothes" }], branches: [{ id: 10, name: "Branch A", divisionId: 1 }] };
  const m = mv("2026-01-01", "IN", 1n);
  assert.equal(inPlace(m, "D1"), true);
  assert.equal(inPlace(m, "B11"), false);
  assert.equal(inPlace(m, undefined), true);
  assert.equal(placeLabel(m, places), "Branch A");
  assert.equal(placeLabel({ ...m, branchId: null, divisionId: null }, places), "Group");
});
