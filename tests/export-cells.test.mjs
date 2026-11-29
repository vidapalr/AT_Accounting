import { test } from "node:test";
import assert from "node:assert/strict";
import { exportCell, exportFileName } from "../src/lib/export-cells.ts";

test("money and numbers become numbers; codes, phones and dates stay text", () => {
  assert.deepEqual(exportCell("₹1,234.50"), { value: 1234.5, money: true });
  assert.deepEqual(exportCell("−₹50.00"), { value: -50, money: true });
  assert.deepEqual(exportCell("Rs. 6,800.00"), { value: 6800, money: true });
  assert.deepEqual(exportCell(" 12 "), { value: 12, money: undefined });
  assert.deepEqual(exportCell("CUS-0013"), { value: "CUS-0013" });
  assert.deepEqual(exportCell("93939 97434"), { value: "93939 97434" });
  assert.deepEqual(exportCell("9393997434"), { value: "9393997434" });
  assert.deepEqual(exportCell("2026-11-02"), { value: "2026-11-02" });
  assert.deepEqual(exportCell("007"), { value: "007" });
  assert.deepEqual(exportCell(""), { value: "" });
});

test("file name from the page title", () => {
  assert.equal(exportFileName("Invoices / Bills", "2026-11-28"), "Invoices-Bills-2026-11-28");
  assert.equal(exportFileName("", "2026-11-28"), "Page-2026-11-28");
});
