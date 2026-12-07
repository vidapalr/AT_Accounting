import test from "node:test";
import assert from "node:assert/strict";
import { showsAllBranches, tabBranch, safeBack } from "../src/lib/branch-tabs-core.ts";

const B = [{ id: 7, divisionId: 2, name: "ECIL" }, { id: 9, divisionId: 2, name: "Kukatpally" }];

test("one branch at a time, the chosen one if still theirs", () => {
  assert.equal(tabBranch(B, "9").id, 9);
  assert.equal(tabBranch(B, "44").id, 7);   // moved branch: back to the first
  assert.equal(tabBranch(B, undefined).id, 7);
  assert.equal(tabBranch([B[0]], "7"), null); // one branch: no tabs
  assert.equal(tabBranch([], undefined), null);
});

test("home shows all branches; other pages one", () => {
  assert.equal(showsAllBranches("/home"), true);
  assert.equal(showsAllBranches("/home/branch/9"), true);
  assert.equal(showsAllBranches("/api/staff-photo/3"), true);
  assert.equal(showsAllBranches("/accounting/sales"), false);
  assert.equal(showsAllBranches("/homework"), false);
});

test("switching only goes back to a page of this app", () => {
  assert.equal(safeBack("/accounting/stock?x=1"), "/accounting/stock?x=1");
  for (const bad of ["https://evil.example", "//evil.example", "/\\evil", "", null, "/api/view-branch"]) assert.equal(safeBack(bad), "/dashboard");
});
