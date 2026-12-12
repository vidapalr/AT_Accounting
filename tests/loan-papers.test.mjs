import test from "node:test";
import assert from "node:assert/strict";
import { checklist, summary, paperKeyOf, daysBetween, PAPERS } from "../src/lib/loan-papers.ts";

const line = (o) => ({ id: 1, paperKey: "GST_CERT", customName: null, documentId: 5, documentName: "gst.pdf", periodLabel: null, expiresOn: null, notNeeded: false, note: null, ...o });
const row = (rows, key) => rows.find((r) => r.key === key);

test("ready, part, missing, expiring, expired, not needed, made here", () => {
  const rows = checklist([
    line({ paperKey: "GST_CERT" }),
    line({ paperKey: "ITR", periodLabel: "FY 2025-26" }), line({ paperKey: "ITR", periodLabel: "FY 2024-25" }),
    line({ paperKey: "SHOP_LICENCE", expiresOn: "2026-12-30" }),
    line({ paperKey: "TRADE_LICENCE", expiresOn: "2026-11-30" }),
    line({ paperKey: "PARTNER_DEED", documentId: null, notNeeded: true }),
    line({ paperKey: "UDYAM", documentId: null }), // a line with no document does not count
  ], "2026-12-12");
  assert.equal(row(rows, "GST_CERT").state, "READY");
  assert.equal(row(rows, "ITR").state, "PART");
  assert.equal(row(rows, "ITR").have, 2);
  assert.equal(row(rows, "SHOP_LICENCE").state, "EXPIRING");
  assert.equal(row(rows, "SHOP_LICENCE").lines[0].daysLeft, 18);
  assert.equal(row(rows, "TRADE_LICENCE").state, "EXPIRED");
  assert.equal(row(rows, "PARTNER_DEED").state, "NOT_NEEDED");
  assert.equal(row(rows, "UDYAM").state, "MISSING");
  assert.equal(row(rows, "DPR").state, "MADE_HERE");
  assert.equal(row(rows, "KYC_PAN").state, "MISSING");
  const s = summary(rows);
  assert.equal(s.total, PAPERS.length - 1);
  assert.equal(s.expired, 1);
  assert.equal(s.expiring, 1);
});

test("a paper the bank added shows as its own line; keys are checked", () => {
  const rows = checklist([line({ paperKey: "CUSTOM", customName: "Sanction letter of old loan" })], "2026-12-12");
  assert.equal(row(rows, "CUSTOM:Sanction letter of old loan").state, "READY");
  assert.deepEqual(paperKeyOf("CUSTOM", "  Old loan letter "), { key: "CUSTOM", customName: "Old loan letter" });
  assert.equal(paperKeyOf("CUSTOM", "ab"), null);
  assert.equal(paperKeyOf("NOPE", ""), null);
  assert.deepEqual(paperKeyOf("ITR", "x"), { key: "ITR", customName: null });
  assert.equal(daysBetween("2026-12-12", "2026-12-12"), 0);
  assert.equal(checklist([], "2026-12-12").every((r) => r.state === "MISSING" || r.state === "MADE_HERE"), true);
});
