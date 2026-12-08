import test from "node:test";
import assert from "node:assert/strict";
import {
  chartOrder, mainSeat, makesLoop, managerOfSeat, managersFromSeats, matchPerson, parseStaffing, readRegisterSheet, seatPrefix,
} from "../src/lib/reporting-core.ts";

// Proprietor(1, person 100) > CEO(2, vacant, acting 101) > Retail DM(3, person 102) > Branch manager(4, vacant) > Cashier(5, person 104)
const S = (id, reportsTo, holder = null, acting = null, order = id) => ({ id, code: `X${id}`, title: `T${id}`, reportsTo, holder, acting, staffing: holder ? "CONFIRMED" : "VACANT", order });
const seats = [S(1, null, 100), S(2, 1, null, 101), S(3, 2, 102), S(4, 3), S(5, 4, 104), S(6, 1, 102)];

test("manager: holder of the seat above; acting person for a vacant seat; empty seats are skipped upwards", () => {
  assert.equal(managerOfSeat(seats, 3, 102), 101); // CEO vacant, acting 101
  assert.equal(managerOfSeat(seats, 5, 104), 102); // branch manager vacant, no acting: up to the division manager
  assert.equal(managerOfSeat(seats, 1, 100), null); // the top
});

test("never one's own manager: a person holding both seats goes further up", () => {
  const s = [S(1, null, 100), S(2, 1, 200), S(3, 2, 200)];
  assert.equal(managerOfSeat(s, 3, 200), 100);
});

test("a person's main seat is the highest one; managers for everyone holding a seat", () => {
  assert.equal(mainSeat(seats, 102).id, 6); // 102 holds seat 3 (depth 2) and seat 6 (depth 1)
  assert.equal(mainSeat(seats, 999), null);
  const m = managersFromSeats(seats);
  assert.equal(m.get(102), 100);
  assert.equal(m.get(104), 102);
  assert.equal(m.get(100), null);
  assert.equal(m.has(101), false); // acting only: own seat (none) decides
});

test("loops are refused, including old loops in the data", () => {
  assert.equal(makesLoop(seats, 3, 5), true);
  assert.equal(makesLoop(seats, 3, 3), true);
  assert.equal(makesLoop(seats, 5, 1), false);
  assert.equal(makesLoop(seats, 5, null), false);
  const bad = [S(1, 2), S(2, 1), S(3, null)];
  assert.equal(makesLoop(bad, 3, 1), true);
  assert.equal(managerOfSeat(bad, 1, null), null);
});

test("chart: top first, children under parents, orphans and loops still listed", () => {
  const order = chartOrder([...seats, S(7, 99, null)]);
  assert.deepEqual(order.map((n) => [n.seat.id, n.depth]), [[1, 0], [2, 1], [3, 2], [4, 3], [5, 4], [6, 1], [7, 0]]);
  const loop = chartOrder([S(1, 2), S(2, 1)]);
  assert.equal(loop.length, 2);
  assert.deepEqual(chartOrder([]), []);
});

test("staffing words and seat letters", () => {
  assert.equal(parseStaffing("To confirm"), "TO_CONFIRM");
  assert.equal(parseStaffing(" vacant "), "VACANT");
  assert.equal(parseStaffing(""), "TO_CONFIRM");
  assert.equal(seatPrefix("GROUP", "Group"), "G");
  assert.equal(seatPrefix("DIVISION", "retail"), "R");
  assert.equal(seatPrefix("OTHER", "  "), "P");
});

test("register sheet: columns by heading, blanks skipped, duplicates and missing titles reported", () => {
  const sheet = [
    ["Position ID", "Unit", "Position", "Reports to ID", "Reports to position", "Employee name", "Staffing status", "Acting employee", "Cover approved by / date", "Functional reporting", "Responsibility and authority"],
    ["G01", "Group", "Proprietor", null, null, "Ravi", "Confirmed", null, null, null, "Approve strategy."],
    ["g02", "Group", "CEO", "G01", "Proprietor", null, "To confirm", null, null, null, "Lead operations."],
    [null, null, null, null, null, null, null, null, null, null, null],
    ["G03", "Group", null],
    ["G02", "Group", "Again"],
  ];
  const r = readRegisterSheet(sheet);
  assert.equal(r.rows.length, 2);
  assert.equal(r.rows[1].code, "G02");
  assert.equal(r.rows[1].reportsToCode, "G01");
  assert.equal(r.rows[0].staffing, "CONFIRMED");
  assert.equal(r.problems.length, 2);
  assert.match(readRegisterSheet([["Name"]]).problems[0], /Position/);
  assert.match(readRegisterSheet([]).problems[0], /empty/);
});

test("matching typed names to staff", () => {
  const people = [{ id: 1, name: "Ravi Shanker Vidapalapati" }, { id: 2, name: "Esha K" }, { id: 3, name: "Esha M" }];
  assert.equal(matchPerson("ravi  shanker vidapalapati", people), 1);
  assert.equal(matchPerson("Ravi", people), 1);
  assert.equal(matchPerson("Esha", people), null); // two people called Esha
  assert.equal(matchPerson("", people), null);
});
