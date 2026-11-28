import { test } from "node:test";
import assert from "node:assert/strict";
import { inPersonalSpace, sectionsForSpace } from "../src/lib/navigation.ts";

test("My money is its own space", () => {
  const sections = [{ id: "home", label: "Home", items: [] }, { id: "personal", label: "My money", items: [] }, { id: "sell", label: "Selling", items: [] }];
  assert.equal(inPersonalSpace("/accounting/my-money"), true);
  assert.equal(inPersonalSpace("/accounting/my-moneyx"), false);
  assert.deepEqual(sectionsForSpace(sections, "/accounting/my-money").map((s) => s.id), ["personal"]);
  assert.deepEqual(sectionsForSpace(sections, "/accounting/invoices").map((s) => s.id), ["home", "sell"]);
});
