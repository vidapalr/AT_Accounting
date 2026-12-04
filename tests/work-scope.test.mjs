import test from "node:test";
import assert from "node:assert/strict";

const S = await import("../src/lib/scope.ts");
const A = await import("../src/lib/access.ts");

test("work scope: owner and no rows see everything; old manager keeps one division", () => {
  assert.equal(S.scopeOf({ role: "GROUP_OWNER", scope: { all: false, divisions: [], branches: [{ id: 5, divisionId: 1 }] } }).all, true);
  assert.equal(S.scopeOf({ role: "CASHIER" }).all, true);
  assert.deepEqual(S.scopeOf({ role: "DIVISION_MANAGER", scope_division_id: 2 }), { all: false, divisions: [2], branches: [] });
  assert.deepEqual(S.divisionSql({ role: "CASHIER" }, "d"), { sql: "", params: [] });
});

test("branch scope: own branch only, warehouse needs whole division", () => {
  const u = { role: "DIVISION_MANAGER", scope: S.scopeFromRows([{ division_id: 1, branch_id: 11 }]) };
  assert.equal(S.canUseBranch(u, 1, 11), true);
  assert.equal(S.canUseBranch(u, 1, 12), false, "other branch of the same division");
  assert.equal(S.canUseBranch(u, 1, null), false, "a warehouse / division-wide record");
  assert.equal(S.canUseDivision(u, 1), true);
  assert.equal(S.canUseDivision(u, 2), false);
  const q = S.scopeSql(u, "s.division_id", "s.branch_id");
  assert.equal(q.sql, " AND (s.division_id IN (NULL) OR s.branch_id IN (?))");
  assert.deepEqual(q.params, [11]);
  const w = { role: "CASHIER", scope: S.scopeFromRows([{ division_id: 1, branch_id: null }, { division_id: 1, branch_id: 11 }, { division_id: 2, branch_id: 21 }]) };
  assert.deepEqual(w.scope, { all: false, divisions: [1], branches: [{ id: 21, divisionId: 2 }] }, "a branch inside a whole division is folded in");
  assert.equal(S.canUseBranch(w, 1, null), true);
  assert.deepEqual(S.visibleDivisions(w).sort(), [1, 2]);
});

test("form choice and group-wide pages", () => {
  const branches = [{ id: 11, divisionId: 1 }, { id: 12, divisionId: 1 }, { id: 21, divisionId: 2 }];
  assert.deepEqual(S.scopeRowsFromChoice("ALL", ["b:11"], branches, [1, 2]), []);
  assert.deepEqual(S.scopeRowsFromChoice("CHOSEN", ["d:1", "b:11", "b:21", "b:99"], branches, [1, 2]), [{ divisionId: 1, branchId: null }, { divisionId: 2, branchId: 21 }]);
  assert.equal(S.scopeRowsFromChoice("CHOSEN", [], branches, [1, 2]), null);
  const limited = { role: "ACCOUNTANT", access: null, scope: { all: false } };
  assert.equal(A.canAccess(limited, "reports"), false, "reports show every branch");
  assert.equal(A.canAccess({ role: "ACCOUNTANT", access: null }, "reports"), true);
  assert.equal(A.canOpenPath({ role: "INVESTOR", access: null }, "/account/password"), true);
});

test("password rules", async () => {
  const { passwordProblem } = await import("../src/lib/staff-login-rules.ts");
  assert.ok(passwordProblem("short1"));
  assert.ok(passwordProblem("longpassword"));
  assert.equal(passwordProblem("shop2026abc", "old"), null);
  assert.ok(passwordProblem("same1234", "same1234"));
});
