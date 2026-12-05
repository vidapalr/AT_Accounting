import test from "node:test";
import assert from "node:assert/strict";
import { cleanCheckCode, makeCheckCode, maskName, signatureDataProblem } from "../src/lib/esign-core.ts";

test("check codes are readable and typed back in any form", () => {
  const code = makeCheckCode("PAYSLIP", new Uint8Array([0, 1, 2, 3, 4, 5, 6, 30]));
  assert.match(code, /^PS-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.doesNotMatch(code.slice(3), /[01OIL]/);
  assert.equal(cleanCheckCode(code.toLowerCase().replaceAll("-", " ")), code);
  assert.equal(cleanCheckCode("nonsense"), null);
  assert.equal(cleanCheckCode(""), null);
});

test("names are mostly hidden on the public check page", () => {
  assert.equal(maskName("Rajeshwari Kudurupaka"), "Ra****** K.");
  assert.equal(maskName("Sirisha"), "Si*****");
  assert.equal(maskName("Al"), "Al");
  assert.equal(maskName(""), "—");
});

test("signature picture checks", () => {
  assert.match(signatureDataProblem("data:image/gif;base64,AAAA"), /PNG or JPG/);
  assert.match(signatureDataProblem("data:image/png;base64,AAAA"), /empty/);
  assert.equal(signatureDataProblem(`data:image/png;base64,${"A".repeat(2000)}`), null);
});
