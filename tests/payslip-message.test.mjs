import test from "node:test";
import assert from "node:assert/strict";
import { monthWords, payslipMessage, rupeesWords } from "../src/lib/payroll/payslip-message.ts";

test("payslip message: own figures only, nothing taken off said plainly", () => {
  const msg = payslipMessage({ name: "Rajeshwari Kudurupaka", month: "2026-11", company: "Abhiram Textiles", paidDays: 14, daysInMonth: 30,
    gross: 7000, pf: 0, esi: 0, pt: 0, tds: 0, advance: 1100, net: 5900, paidOn: "05 Dec 2026", link: "https://x.test/home/payslip/9" });
  assert.match(msg, /^Hello Rajeshwari, your payslip for November 2026 from Abhiram Textiles\./);
  assert.match(msg, /Days paid: 14 of 30/);
  assert.match(msg, /Gross pay: ₹7,000/);
  assert.match(msg, /Advance taken back: −₹1,100/);
  assert.doesNotMatch(msg, /PF:/);
  assert.match(msg, /Paid to you: ₹5,900 on 05 Dec 2026/);
  assert.match(msg, /log in to open\): https:\/\/x.test\/home\/payslip\/9/);
  const none = payslipMessage({ name: "Asha", month: "2026-12", company: "AB", paidDays: null, daysInMonth: null, gross: 12000, pf: 0, esi: 0, pt: 0, tds: 0, advance: 0, net: 12000, paidOn: null, link: null });
  assert.match(none, /Nothing taken off/);
  assert.doesNotMatch(none, /Days paid|log in/);
});

test("month and rupees words", () => {
  assert.equal(monthWords("2026-01"), "January 2026");
  assert.equal(monthWords("bad"), "bad");
  assert.equal(rupeesWords(18382), "₹18,382");
  assert.equal(rupeesWords(4522.5), "₹4,522.50");
  assert.equal(rupeesWords(NaN), "₹0");
});
