// Author: Ravi Shanker Vidapalapati
// Created (2 Jan 2027, owner 2 Jan 18:02, migration 162): member details, money returned, cancelling, the whole
// chitti's statement, the payout message and the refund's book entry.
import test from "node:test";
import assert from "node:assert/strict";
import { cancelProblem, chitStatement, cleanMemberDetails, netPaid, panHint, payoutMessage, refundProblem } from "../src/lib/chit.ts";
import { chitRefundEntry } from "../src/lib/ledger/posting-rules.ts";

const R = (r) => BigInt(Math.round(r * 100));
const blank = { emergencyPhone: "", address: "", aadhaar: "", pan: "" };

test("member details: optional; Aadhaar keeps the last 4 digits only; PAN shape; phone shape", () => {
  assert.deepEqual(cleanMemberDetails(blank, 1), { emergencyPhone: null, address: null, aadhaarLast4: null, pan: null });
  assert.deepEqual(cleanMemberDetails({ ...blank, aadhaar: "1234 5678 9012", pan: " abcde1234f ", emergencyPhone: "98765-43210", address: "  Kapra  " }, 1),
    { emergencyPhone: "9876543210", address: "Kapra", aadhaarLast4: "9012", pan: "ABCDE1234F" });
  assert.equal(cleanMemberDetails({ ...blank, aadhaar: "XXXX XXXX 9012" }, 1).aadhaarLast4, "9012", "a masked number typed back keeps its last 4");
  assert.match(cleanMemberDetails({ ...blank, aadhaar: "123456" }, 4), /Ticket 4: type the Aadhaar/);
  assert.match(cleanMemberDetails({ ...blank, pan: "ABCD1234F" }, 2), /Ticket 2: a PAN/);
  assert.match(cleanMemberDetails({ ...blank, emergencyPhone: "12345" }, 3), /Ticket 3: the emergency phone/);
  assert.equal(panHint("ABCDE1234F"), "XXXXX1234F");
});

test("money returned: net paid in, the limits, and when a chitti can be cancelled", () => {
  const receipts = [{ memberId: 1, amount: R(50000), status: "RECORDED" }, { memberId: 1, amount: R(9), status: "CANCELLED" }, { memberId: 2, amount: R(20000), status: "RECORDED" }];
  const refunds = [{ memberId: 1, amount: R(30000), status: "RECORDED" }, { memberId: 1, amount: R(20000), status: "CANCELLED" }];
  assert.equal(netPaid(1, receipts, refunds), R(20000));
  assert.equal(netPaid(3, receipts, refunds), 0n);
  assert.equal(refundProblem(R(20000), R(20000), false), null);
  assert.match(refundProblem(R(20000.01), R(20000), false), /more than/);
  assert.match(refundProblem(null, R(1), false), /Type the amount/);
  assert.match(refundProblem(R(1), 0n, false), /nothing paid in/);
  assert.match(refundProblem(R(1), R(5), true), /A lift is recorded/);
  const members = [{ id: 1, name: "A" }, { id: 2, name: "B" }];
  assert.match(cancelProblem({ status: "ACTIVE", lifts: [], members, receipts, refunds }), /Return the money first: A ₹20,000, B ₹20,000/);
  assert.equal(cancelProblem({ status: "ACTIVE", lifts: [{ status: "CANCELLED" }], members, receipts: [], refunds: [] }), null);
  assert.match(cancelProblem({ status: "ACTIVE", lifts: [{ status: "RECORDED" }], members, receipts: [], refunds: [] }), /A lift is recorded/);
  assert.match(cancelProblem({ status: "CANCELLED", lifts: [], members, receipts: [], refunds: [] }), /not running/);
});

test("the chitti's statement: oldest first, balance after each, fees and holder money, cancelled left out, per member", () => {
  const st = chitStatement({
    members: [{ id: 1, name: "A" }, { id: 2, name: "B" }],
    receipts: [{ memberId: 1, month: 1, date: "2026-12-05", amount: R(50000), receiptNo: "CHR-1", status: "RECORDED" },
      { memberId: 2, month: 1, date: "2026-12-03", amount: R(50000), receiptNo: "CHR-2", status: "RECORDED" },
      { memberId: 2, month: 1, date: "2026-12-04", amount: R(1), receiptNo: "CHR-3", status: "CANCELLED" }],
    lifts: [{ memberId: 1, month: 1, date: "2026-12-10", paid: R(50000), setOff: R(50000), payout: R(100000), dues: R(100000), income: 0n, fee: R(1000), holder: -R(1000), liftNo: "L1", status: "RECORDED" }],
    transfers: [{ date: "2026-12-12", amount: R(500), paymentNo: "CHH-1", status: "RECORDED" }],
    refunds: [],
  });
  assert.deepEqual(st.rows.map((r) => [r.date, r.balance]), [["2026-12-03", R(50000)], ["2026-12-05", R(100000)], ["2026-12-10", R(50000)], ["2026-12-12", R(49500)]]);
  assert.deepEqual([st.totals.moneyIn, st.totals.moneyOut, st.totals.balance, st.totals.fees, st.totals.held], [R(100000), R(50500), R(49500), R(1000), -R(1000)]);
  assert.deepEqual(st.perMember.map((m) => [m.name, m.paid, m.liftedMonth, m.received]), [["A", R(50000), 1, R(50000)], ["B", R(50000), null, 0n]]);
  assert.deepEqual(chitStatement({ members: [], receipts: [], lifts: [], transfers: [], refunds: [] }).rows, []);
});

test("payout message and the refund's book entry", () => {
  const msg = payoutMessage({ business: "Abhiram Chits", group: "5L", startMonth: "2026-12-01", member: "Ravi", ticketNo: 3, month: 2, liftNo: "CHIT-001-M02", date: "2027-01-10", payout: R(500000), setOff: R(47500), paid: R(452500), how: "bank" });
  assert.match(msg, /4,52,500/);
  assert.match(msg, /ticket 3 \(Ravi\)/);
  const bank = chitRefundEntry({ id: 1, refundNo: "CHF-0001", groupName: "G", memberName: "A", date: "2026-12-08", amount: "300.00", dims: { divisionId: 7, branchId: null }, settlement: { kind: "ACCOUNT", accountCode: "1010" } });
  assert.deepEqual(bank.lines.map((l) => [l.accountCode, l.debit, l.credit]), [["1140", R(300), 0n], ["1010", 0n, R(300)]]);
  const own = chitRefundEntry({ id: 2, refundNo: "CHF-0002", groupName: "G", memberName: "Textiles", date: "2026-12-08", amount: "300.00", dims: { divisionId: 7, branchId: null }, settlement: null, ownDivisionId: 9 });
  assert.deepEqual(own.lines.map((l) => [l.accountCode, l.divisionId, l.credit]), [["1140", 7, 0n], ["1145", 9, R(300)]]);
  assert.throws(() => chitRefundEntry({ id: 3, refundNo: "X", groupName: "G", memberName: "A", date: "2026-12-08", amount: "1.00", dims: { divisionId: 7, branchId: null }, settlement: null }), /bank or cash only/);
});
