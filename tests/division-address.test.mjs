// Author: Ravi Shanker Vidapalapati
// Created (1 Jan 2027, owner 1 Jan 19:45 "seperate urls for each division to the employees", migration 160): a login at
// a division's own address works only in that division and sees only its screens; the owner is unchanged; the chit
// division's staff take payments but do not set up groups or lift; chit WhatsApp messages carry only the member's own
// figures.
import test from "node:test";
import assert from "node:assert/strict";
import { cleanHost, lockToDivision } from "../src/lib/scope.ts";
import { canAccess, canManageChits, canOpenPath, DIVISION_FEATURES, homePath } from "../src/lib/access.ts";
import { receiptMessage, scheduleMessage, statementMessage } from "../src/lib/chit.ts";

test("lock to the address's division: whole group or division -> that division; some branches -> those; else refused", () => {
  assert.deepEqual(lockToDivision({ all: true }, 7), { all: false, divisions: [7], branches: [] });
  assert.deepEqual(lockToDivision({ all: false, divisions: [3, 7], branches: [] }, 7), { all: false, divisions: [7], branches: [] });
  assert.deepEqual(lockToDivision({ all: false, divisions: [], branches: [{ id: 11, divisionId: 7 }, { id: 12, divisionId: 3 }] }, 7), { all: false, divisions: [], branches: [{ id: 11, divisionId: 7 }] });
  assert.equal(lockToDivision({ all: false, divisions: [3], branches: [{ id: 12, divisionId: 3 }] }, 7), null, "does not work in that division");
});

test("a staff web address as typed", () => {
  assert.equal(cleanHost(" https://Chits.AbhiramInc.com/login "), "chits.abhiraminc.com");
  assert.equal(cleanHost("construction.abhiraminc.com:443"), "construction.abhiraminc.com");
  assert.equal(cleanHost(""), "");
  assert.equal(cleanHost("chits"), null, "needs a dot");
  assert.equal(cleanHost("chits..abhiraminc.com"), null);
  assert.equal(cleanHost("-chits.abhiraminc.com"), null);
});

test("at the Chits address a cashier sees only Chits (and cash closing); the owner sees everything", () => {
  const cashier = { role: "CASHIER", scope: { all: false }, onlyFeatures: DIVISION_FEATURES.CHITS };
  assert.equal(canAccess(cashier, "chits", "EDIT"), true);
  assert.equal(canAccess(cashier, "cash_closing"), true);
  assert.equal(canAccess(cashier, "sales"), false, "no billing at the Chits address");
  assert.equal(canAccess(cashier, "customers"), false);
  assert.equal(canOpenPath(cashier, "/chits/5"), true);
  assert.equal(canOpenPath(cashier, "/accounting/sales"), false);
  assert.equal(homePath(cashier), "/chits");
  assert.equal(canAccess({ role: "CASHIER", scope: { all: false } }, "sales"), true, "the same cashier at the company address");
  assert.equal(canAccess({ role: "GROUP_OWNER", onlyFeatures: DIVISION_FEATURES.CHITS }, "sales"), true, "the owner is never narrowed");
  assert.equal(canManageChits("CASHIER"), false);
  assert.equal(canManageChits("DIVISION_MANAGER"), false);
  assert.equal(canManageChits("ACCOUNTANT"), true);
  assert.equal(canAccess({ role: "DIVISION_MANAGER", scope: { all: false } }, "chits", "EDIT"), true, "a division's manager takes payments (their divisions only)");
});

const SHEET = [50000, 47500, 46000].map((n, i) => ({ month: i + 1, notLifted: BigInt(n * 100), lifted: 5000000n, payout: 50000000n }));

test("WhatsApp: receipt, statement and schedule carry only this member's figures", () => {
  const r = receiptMessage({ business: "Abhiram Chits", group: "5L Jan", startMonth: "2027-01-01", member: "Ravi", ticketNo: 3, month: 2, receiptNo: "CHR-0007", date: "2027-02-05", amount: 2000000n, stillDue: 2750000n });
  assert.match(r, /Abhiram Chits: chit payment received/);
  assert.match(r, /Month 2 \(Feb 2027\): ₹20,000 received on 2027-02-05, receipt CHR-0007/);
  assert.match(r, /Still due for this month: ₹27,500/);
  const member = { id: 3, ticketNo: 3, name: "Ravi", liftedMonth: 2 };
  const s = statementMessage({ business: "Abhiram Chits", group: "5L Jan", value: 50000000n, startMonth: "2027-01-01", dueDay: 10, member, schedule: SHEET,
    paidBy: new Map([[1, 5000000n]]), uptoMonth: 3, liftPaid: 45250000n });
  assert.match(s, /Month 1 \(Jan 2027\): due ₹50,000, paid ₹50,000 ✓/);
  assert.match(s, /Month 2 \(Feb 2027\): due ₹47,500, paid ₹47,500 \(kept back at lift\) ✓/);
  assert.match(s, /Month 3 \(Mar 2027\): due ₹50,000, paid ₹0, balance ₹50,000/, "after lifting: the Lift amount");
  assert.match(s, /Lifted in month 2: ₹4,52,500 paid to you/);
  const p = scheduleMessage({ business: "Abhiram Chits", group: "5L Jan", value: 50000000n, startMonth: "2027-01-01", schedule: SHEET, ticketNo: 3 });
  assert.match(p, /1 \(Jan 2027\): ₹50,000 \/ ₹50,000/);
  assert.match(p, /Month 3: pay ₹1,43,500, get ₹5,00,000 \(₹4,54,000 in hand that month\)/);
});
