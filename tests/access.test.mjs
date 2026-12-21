import test from "node:test";
import assert from "node:assert/strict";
import { canAccess, canOpenPath, featureForPath, homePath, ASSIGNABLE_ROLES } from "../src/lib/access.ts";

test("owner can open everything, including unlisted pages", () => {
  for (const p of ["/dashboard", "/users", "/accounting/opening-balances", "/funding/agreements/3"]) {
    assert.equal(canOpenPath("GROUP_OWNER", p), true, p);
  }
});

test("cashier gets sales and returns only", () => {
  assert.equal(canOpenPath("CASHIER", "/accounting/sales"), true);
  assert.equal(canOpenPath("CASHIER", "/accounting/sales/12"), true);
  assert.equal(canOpenPath("CASHIER", "/accounting/returns"), true);
  for (const p of ["/dashboard", "/accounting/reports", "/accounting/purchases", "/accounting/expenses", "/users", "/accounting/journals"]) {
    assert.equal(canOpenPath("CASHIER", p), false, p);
  }
  assert.equal(homePath("CASHIER"), "/home"); // staff start on their own home page
});

test("accountant gets operations and reports but nothing that posts or sets up", () => {
  for (const p of ["/dashboard", "/accounting/reports", "/accounting/sales", "/accounting/purchases/4/payments", "/accounting/expenses/2", "/accounting/products"]) {
    assert.equal(canOpenPath("ACCOUNTANT", p), true, p);
  }
  for (const p of ["/users", "/accounting/opening-balances", "/accounting/periods", "/accounting/journals", "/funding", "/group", "/accounting/bank-accounts", "/accounting/chart-of-accounts"]) {
    assert.equal(canOpenPath("ACCOUNTANT", p), false, p);
  }
  assert.equal(homePath("ACCOUNTANT"), "/dashboard");
});

test("unlisted paths and look-alike prefixes are not opened to staff", () => {
  assert.equal(featureForPath("/accounting/salesx"), null);
  assert.equal(canOpenPath("ACCOUNTANT", "/accounting/sales-evil"), false);
  assert.equal(canOpenPath("CASHIER", "/accounting/sales-purchase-report"), false);
});

test("lender cannot open anything yet; investor sees only their own page; manager runs the floor", () => {
  assert.equal(canAccess("LENDER", "dashboard"), false);
  assert.equal(canAccess("LENDER", "sales"), false);
  assert.equal(canOpenPath("INVESTOR", "/accounting/my-investment"), true);
  for (const p of ["/dashboard", "/accounting/sales", "/accounting/reports", "/accounting/investor-shares", "/accounting/journals", "/users", "/accounting/customers", "/accounting/audit/ledger"]) {
    assert.equal(canOpenPath("INVESTOR", p), false, p);
  }
  assert.equal(homePath("INVESTOR"), "/accounting/my-investment");
  assert.equal(canOpenPath("CASHIER", "/accounting/my-investment"), false);
  assert.equal(canOpenPath("ACCOUNTANT", "/accounting/my-investment"), false);
  for (const p of ["/accounting/sales", "/accounting/returns", "/accounting/customers", "/accounting/stock-count", "/accounting/cash-closing", "/accounting/shop-spending", "/accounting/free-stock", "/accounting/purchases", "/accounting/purchases/12"]) {
    assert.equal(canOpenPath("DIVISION_MANAGER", p), true, p);
  }
  // A branch enters stock it bought (owner, 5 Dec 2026) but does not pay suppliers or order.
  for (const p of ["/accounting/purchases/12/payments", "/accounting/purchase-management", "/accounting/purchase-orders", "/accounting/suppliers", "/accounting/pay-supplier"]) {
    assert.equal(canOpenPath("DIVISION_MANAGER", p), false, p);
  }
  assert.equal(canOpenPath("CASHIER", "/accounting/purchases"), false);
  // 21 Dec 2026: All purchases opens for a branch that buys (its own shops only, checked in purchase-list), never a cashier.
  assert.equal(canOpenPath("DIVISION_MANAGER", "/accounting/purchase-bills"), true);
  assert.equal(canOpenPath("CASHIER", "/accounting/purchase-bills"), false);
  assert.equal(canOpenPath("ACCOUNTANT", "/accounting/purchase-bills"), canOpenPath("ACCOUNTANT", "/accounting/purchases"));
  for (const p of ["/dashboard", "/accounting/reports", "/accounting/journals", "/accounting/investor-shares", "/accounting/bank-accounts", "/users", "/accounting/both-sides", "/accounting/backup"]) {
    assert.equal(canOpenPath("DIVISION_MANAGER", p), false, p);
  }
  assert.equal(homePath("DIVISION_MANAGER"), "/home");
  assert.equal(canOpenPath("DIVISION_MANAGER", "/home"), true);
  assert.equal(canOpenPath("INVESTOR", "/home"), false);
  assert.deepEqual(ASSIGNABLE_ROLES, ["ACCOUNTANT", "CASHIER", "DIVISION_MANAGER", "AUDITOR", "INVESTOR"]);
});

test("supplier returns are for owner and accountant; free stock can be asked by cashier but approved only by owner and accountant", async () => {
  const { canApproveFreeStock } = await import("../src/lib/access.ts");
  for (const p of ["/accounting/supplier-returns", "/accounting/supplier-returns/4", "/accounting/supplier-statement"]) {
    assert.equal(canOpenPath("ACCOUNTANT", p), true, p);
    assert.equal(canOpenPath("CASHIER", p), false, p);
  }
  assert.equal(canOpenPath("CASHIER", "/accounting/free-stock"), true);
  assert.equal(canOpenPath("ACCOUNTANT", "/accounting/free-stock"), true);
  assert.equal(canApproveFreeStock("CASHIER"), false);
  assert.equal(canApproveFreeStock("ACCOUNTANT"), true);
  assert.equal(canApproveFreeStock("GROUP_OWNER"), true);
  assert.equal(canApproveFreeStock("INVESTOR"), false);
});

test("items on approval are open to staff; only owner and accountant can join customers", async () => {
  const { canMergeCustomers } = await import("../src/lib/access.ts");
  for (const role of ["GROUP_OWNER", "ACCOUNTANT", "CASHIER"]) {
    assert.equal(canOpenPath(role, "/accounting/approval-items"), true, role);
  }
  assert.equal(canOpenPath("INVESTOR", "/accounting/approval-items"), false);
  assert.equal(canMergeCustomers("CASHIER"), false);
  assert.equal(canMergeCustomers("ACCOUNTANT"), true);
  assert.equal(canMergeCustomers("GROUP_OWNER"), true);
});

test("auditor can only look: reports, ledger lines, change history and account balances", () => {
  for (const p of ["/accounting/reports", "/accounting/account-balances", "/accounting/audit/ledger", "/accounting/audit/changes"]) {
    assert.equal(canOpenPath("AUDITOR", p), true, p);
  }
  for (const p of ["/dashboard", "/accounting/sales", "/accounting/sales/12", "/accounting/invoices", "/accounting/purchases", "/accounting/expenses",
    "/accounting/journals", "/accounting/journals/3", "/accounting/chart-of-accounts", "/accounting/opening-balances", "/accounting/stock-count",
    "/accounting/cash-closing", "/accounting/customers", "/users", "/funding", "/group"]) {
    assert.equal(canOpenPath("AUDITOR", p), false, p);
  }
  assert.equal(homePath("AUDITOR"), "/accounting/reports");
  assert.equal(canOpenPath("ACCOUNTANT", "/accounting/audit/ledger"), false);
});

test("own access part by part: hidden, see only, see and change (tracker 1.22)", async () => {
  const { canAccess, canOpenPath, homePath, roleDefaults, cleanAccess } = await import("../src/lib/access.ts");
  const who = { role: "CASHIER", access: { sales: "VIEW", customers: "EDIT" } };
  assert.equal(canAccess(who, "sales"), true);
  assert.equal(canAccess(who, "sales", "EDIT"), false);
  assert.equal(canAccess(who, "customers", "EDIT"), true);
  assert.equal(canAccess(who, "returns"), false); // the cashier's role has returns, but own access says hidden
  assert.equal(canOpenPath(who, "/accounting/stock"), false);
  assert.equal(canOpenPath(who, "/accounting/customers/4"), true);
  assert.equal(homePath(who), "/home");
  assert.equal(homePath({ role: "CASHIER", access: { customers: "VIEW" } }), "/home");
  // no own access: the role's usual access, and the role string still works as before
  assert.equal(canAccess({ role: "CASHIER", access: null }, "returns", "EDIT"), true);
  assert.equal(canAccess("CASHIER", "returns", "EDIT"), true);
  // the auditor only looks; the owner always may
  assert.equal(canAccess("AUDITOR", "reports", "EDIT"), false);
  assert.equal(canAccess("AUDITOR", "reports"), true);
  assert.equal(canAccess({ role: "GROUP_OWNER", access: {} }, "purchases", "EDIT"), true);
  assert.equal(roleDefaults("CASHIER").sales, "EDIT");
  assert.deepEqual(cleanAccess({ sales: "VIEW", stock: "EDIT", junk: "EDIT", returns: "ALL" }), { sales: "VIEW", stock: "EDIT" });
});

test("Requests page: every staff login (their own requests), never investors", async () => {
  const { canOpenPath } = await import("../src/lib/access.ts");
  assert.equal(canOpenPath({ role: "CASHIER", access: null }, "/accounting/requests"), true);
  assert.equal(canOpenPath({ role: "CASHIER", access: { sales: "EDIT" } }, "/accounting/requests?tab=team"), true);
  assert.equal(canOpenPath({ role: "INVESTOR", access: null }, "/accounting/requests"), false);
  assert.equal(canOpenPath({ role: "CASHIER", access: null }, "/accounting/requestsx"), false);
});
