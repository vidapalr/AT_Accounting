import test from "node:test";
import assert from "node:assert/strict";
import { brandFrom } from "../src/lib/brand-core.ts";
import { PRODUCT_NAME } from "../src/lib/product.ts";

test("the product is called AbhiCore", () => {
  assert.equal(PRODUCT_NAME, "AbhiCore");
});

test("the app name defaults to the product name when the company has not set one", () => {
  assert.equal(brandFrom({ legal_name: "Test Co" }, {}).appName, "AbhiCore");
});

test("a company's own app name still wins (white-label)", () => {
  assert.equal(brandFrom({ legal_name: "Test Co" }, { brand_app_name: "Test Books" }).appName, "Test Books");
});
