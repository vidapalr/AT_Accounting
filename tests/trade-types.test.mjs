import { test } from "node:test";
import assert from "node:assert/strict";
import { asTrade, tradeParts } from "../src/lib/trade-types.ts";

test("clothing stays as today; other trades switch their own parts", () => {
  assert.equal(asTrade(undefined), "CLOTHING");
  assert.equal(asTrade("NONSENSE"), "CLOTHING");
  const c = tradeParts("CLOTHING");
  assert.equal(c.sizeWord, "Size"); assert.equal(c.colourWord, "Colour");
  assert.equal(c.batchExpiry || c.imeiWarranty || c.sizeColourGrid || c.medicine, false);
  assert.equal(tradeParts("MEDICINE").colourWord, null);
  assert.equal(tradeParts("MEDICINE").batchExpiry, true);
  assert.equal(tradeParts("FOOTWEAR").sizeColourGrid, true);
  assert.equal(tradeParts("ELECTRONICS").imeiWarranty, true);
});
