// Author: Ravi Shanker Vidapalapati
// Created (20 Dec 2026, tracker 1.78): who gets which quick-access icon (quick-actions.ts), through the real menu
// and access rules.
import test from "node:test";
import assert from "node:assert/strict";
import { quickActionsFor } from "../src/lib/quick-actions.ts";
import { menuFor } from "../src/lib/navigation.ts";
import { canOpenPath } from "../src/lib/access.ts";

const hrefs = (who, off = new Set()) => new Set(menuFor((h) => canOpenPath(who, h), off).flatMap((s) => s.items.map((i) => i.href.split("?")[0])));
const keys = (who, off) => quickActionsFor(who, hrefs(who, off)).map((a) => a.key);

test("the owner gets all five, in order", () => {
  assert.deepEqual(keys("GROUP_OWNER"), ["invoice", "supplier-bill", "supplier-pay", "expense", "order"]);
});

test("a cashier gets only the invoice; an investor and a see-only auditor get none", () => {
  assert.deepEqual(keys("CASHIER"), ["invoice"]);
  assert.deepEqual(keys("INVESTOR"), []);
  assert.deepEqual(keys("AUDITOR"), []);
});

test("a person whose owner set billing to see-only gets no invoice icon; buying switched off removes the buying icons", () => {
  const viewer = { role: "CASHIER", access: { sales: "VIEW" } };
  assert.deepEqual(keys(viewer), []);
  assert.deepEqual(keys("GROUP_OWNER", new Set(["purchases"])), ["invoice", "expense"]);
});

test("a branch allowed to enter its own stock bills gets the supplier invoice icon only", () => {
  const branch = { role: "CASHIER", access: { sales: "EDIT", shop_buying: "EDIT" } };
  assert.deepEqual(keys(branch), ["invoice", "supplier-bill"]);
});
