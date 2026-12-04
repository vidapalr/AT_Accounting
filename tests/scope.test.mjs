import test from "node:test";
import assert from "node:assert/strict";
import { scopeDivision, divisionSql, canUseDivision } from "../src/lib/scope.ts";

test("owner, accountant and cashier have no division limit", () => {
  for (const user of [{ scope_division_id: null }, {}, { scope_division_id: 0 }]) {
    assert.equal(scopeDivision(user), null);
    assert.deepEqual(divisionSql(user, "s.division_id"), { sql: "", params: [] });
    assert.equal(canUseDivision(user, 2), true);
  }
});

test("a manager is limited to their own division", () => {
  const mgr = { scope_division_id: 1 };
  assert.deepEqual(divisionSql(mgr, "s.division_id"), { sql: " AND s.division_id IN (?)", params: [1] });
  assert.equal(canUseDivision(mgr, 1), true);
  assert.equal(canUseDivision(mgr, 2), false);
  assert.equal(canUseDivision(mgr, null), false);
  assert.equal(canUseDivision(mgr, undefined), false);
});

test("records with no branch: own or a customer who bought at my branch; requests: mine or my branch's people", async () => {
  const { customerScopeSql, requesterScopeSql } = await import("../src/lib/scope.ts");
  const owner = { id: 1, legal_business_id: 1, role: "GROUP_OWNER" };
  assert.deepEqual(customerScopeSql(owner, "customer_id", "created_by"), { sql: "", params: [] });
  assert.deepEqual(requesterScopeSql(owner, "r.requested_by"), { sql: "", params: [] });
  const esha = { id: 4, legal_business_id: 1, role: "DIVISION_MANAGER", scope: { all: false, divisions: [], branches: [{ id: 31, divisionId: 1 }] } };
  const c = customerScopeSql(esha, "customer_id", "created_by");
  assert.match(c.sql, /created_by = \? OR EXISTS/);
  assert.deepEqual(c.params, [4, 1, 31]);
  const r = requesterScopeSql(esha, "r.requested_by");
  assert.match(r.sql, /r.requested_by = \? OR EXISTS \(SELECT 1 FROM acct_user_scopes/);
  assert.deepEqual(r.params, [4, 31]);
});

test("a branch sees its own items; narrowing only to a branch the login works in", async () => {
  const { narrowToBranch, variantAtPlacesSql } = await import("../src/lib/scope.ts");
  const owner = { role: "GROUP_OWNER" };
  assert.deepEqual(variantAtPlacesSql(owner, "v.id"), { sql: "", params: [] });
  const ownerAtEcil = narrowToBranch(owner, { id: 31, divisionId: 1 });
  assert.match(variantAtPlacesSql(ownerAtEcil, "v.id").sql, /EXISTS \(SELECT 1 FROM acct_stock_movements xm/);
  assert.deepEqual(variantAtPlacesSql(ownerAtEcil, "v.id").params, [31]);
  const esha = { role: "DIVISION_MANAGER", scope: { all: false, divisions: [], branches: [{ id: 31, divisionId: 1 }] } };
  // Not her branch: stays limited to her own.
  assert.deepEqual(narrowToBranch(esha, { id: 1, divisionId: 1 }).scope.branches, [{ id: 31, divisionId: 1 }]);
});
