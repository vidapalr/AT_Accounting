import { test } from "node:test";
import assert from "node:assert/strict";
import { checkDraft, draftForm } from "../src/lib/ai/draft-kinds.ts";

const T = "2026-11-28";

test("a bill draft is checked and becomes the bill form (as a draft)", () => {
  const r = checkDraft("SALE", { branchId: 2, customerName: "Lakshmi", lines: [{ variantId: 7, name: "Saree", quantity: 2, price: 1500 }] }, T);
  assert.equal(r.ok, true);
  assert.match(r.summary, /Lakshmi.*2 item|Lakshmi: 1 item/);
  const f = draftForm("SALE", r.payload, "tok");
  assert.equal(f.mode, "DRAFT"); assert.equal(f.branch_id, "2"); assert.equal(f.invoice_date, T);
  assert.deepEqual(JSON.parse(f.lines_json), [{ variantId: 7, quantity: "2", price: "1500.00", discount: "0" }]);
});

test("drafts refuse missing or made-up details", () => {
  assert.equal(checkDraft("SALE", { branchId: 2, lines: [] }, T).ok, false);
  assert.equal(checkDraft("SALE", { branchId: 2, lines: [{ name: "Saree", quantity: 1, price: 10 }] }, T).ok, false);
  assert.equal(checkDraft("SALE", { branchId: 2, lines: [{ variantId: 1, quantity: 1, price: 1 }, { variantId: 1, quantity: 1, price: 1 }] }, T).ok, false);
  assert.equal(checkDraft("ATTENDANCE", { employeeId: 3, date: "2026-12-01", status: "PRESENT" }, T).ok, false);
  assert.equal(checkDraft("PAYROLL", { month: "2026-12" }, T).ok, false);
  assert.equal(checkDraft("SHOP_SPENDING", { amount: "500", drawerId: 1, kind: "PARTY" }, T).ok, false);
  assert.equal(checkDraft("DELETE_ALL", {}, T).ok, false);
});

test("purchase, order, spending, advance, attendance and payroll forms", () => {
  const p = checkDraft("PURCHASE", { supplierId: 4, locationId: 9, invoiceNo: "INV-77", lines: [{ variantId: 5, quantity: 10, cost: 250 }] }, T);
  const pf = draftForm("PURCHASE", p.payload, "t");
  assert.equal(pf.supplier_invoice_no, "INV-77"); assert.equal(pf.line_0_cost, "250.00"); assert.equal(pf.line_0_quantity, "10");
  const o = draftForm("PURCHASE_ORDER", checkDraft("PURCHASE_ORDER", { supplierId: 4, locationId: 9, lines: [{ variantId: 5, quantity: 3, price: 99 }] }, T).payload, "t");
  assert.equal(o.order_date, T); assert.equal(o.line_0_cost, "99.00");
  const s = checkDraft("SHOP_SPENDING", { amount: "₹1,200", drawerId: 1, kind: "transport", note: "Auto" }, T);
  assert.equal(s.payload.amount, "1200.00"); assert.equal(s.payload.kind, "TRANSPORT");
  const a = draftForm("STAFF_ADVANCE", checkDraft("STAFF_ADVANCE", { employeeId: 3, amount: 2000, account: "CASH:1" }, T).payload, "t");
  assert.equal(a.how, "CASH"); assert.equal(a.given_on, T);
  const at = draftForm("ATTENDANCE", checkDraft("ATTENDANCE", { employeeId: 3, date: "2026-11-27", status: "present", inTime: "10:05" }, T).payload, "t");
  assert.equal(at.status, "PRESENT"); assert.equal(at.month, "2026-11"); assert.equal(at.in_time, "10:05");
  assert.deepEqual(draftForm("PAYROLL", checkDraft("PAYROLL", { month: "2026-11" }, T).payload, "t"), { month: "2026-11" });
});

test("dues reminders and tap-to-send links", async () => {
  const { duesReminderText, waLink } = await import("../src/lib/ai/dues.ts");
  const t = duesReminderText("Bandi Lakshmi", 4050, "Abhiram Textiles");
  assert.match(t, /Namaste Bandi/); assert.match(t, /₹4,050\.00/); assert.match(t, /Abhiram Textiles/);
  assert.match(waLink("93939 97434", "hi"), /^https:\/\/wa\.me\/919393997434\?text=hi$/);
  assert.match(waLink("09393997434", "hi"), /wa\.me\/919393997434/);
  assert.equal(waLink("12345", "hi"), null);
});

test("morning briefing flags an unusual day", async () => {
  const { unusualDay } = await import("../src/lib/ai/briefing.ts");
  const usual = Array(28).fill(10000);
  assert.equal(unusualDay(10500, usual), null);
  assert.equal(unusualDay(4000, usual), "Sales were 60% below a usual day.");
  assert.equal(unusualDay(16000, usual), "Sales were 60% above a usual day.");
  assert.equal(unusualDay(1, [5, 5]), null);
});

test("what happened after approving: success links to the record, a refusal keeps the reason (review AI-01)", async () => {
  const { draftOutcome } = await import("../src/lib/ai/draft-kinds.ts");
  assert.deepEqual(draftOutcome("SALE", "/accounting/sales?result=created&id=901"), { ok: true, link: "/accounting/sales/901", message: "Draft bill made" });
  assert.equal(draftOutcome("SALE", "/accounting/sales?result=invalid-branch").ok, false);
  assert.equal(draftOutcome("PURCHASE", "/accounting/purchases/77?result=draft-saved").link, "/accounting/purchases/77");
  assert.equal(draftOutcome("PURCHASE", "/accounting/purchases?result=invalid-line").ok, false);
  assert.equal(draftOutcome("PURCHASE_ORDER", "/accounting/purchase-orders/5?saved=created").ok, true);
  assert.equal(draftOutcome("PURCHASE_ORDER", "/accounting/purchase-orders/new?error=Check%20the%20dates").message, "Check the dates");
  assert.equal(draftOutcome("STAFF_ADVANCE", "/accounting/staff-advances?saved=ADV-1").ok, true);
  assert.equal(draftOutcome("ATTENDANCE", "/accounting/attendance?month=2026-11&error=Choose%20the%20person.").ok, false);
  const f = (await import("../src/lib/ai/draft-kinds.ts")).draftForm("PAYROLL", { month: "2026-11" }, "t", 12);
  assert.deepEqual(f, { month: "2026-11" });
});
