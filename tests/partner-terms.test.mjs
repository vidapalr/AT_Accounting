import test from "node:test";
import assert from "node:assert/strict";
import { partnerClauses, partnerTermsOf, readPartnerTerms } from "../src/lib/partner-terms.ts";

const form = (o) => (n) => o[n] ?? "";

test("reading the boxes: not a partner branch, bad numbers, and the owner's example", () => {
  assert.equal(readPartnerTerms(form({})), null);
  assert.equal(readPartnerTerms(form({ partner_branch: "1", stock_markup_pct: "25" })), "invalid");
  assert.equal(readPartnerTerms(form({ partner_branch: "1", first_stock_share_pct: "abc" })), "invalid");
  const t = readPartnerTerms(form({ partner_branch: "1", stock_markup_pct: "4", sales_fee_pct: "2", first_stock_share_pct: "25", partner_pays_setup: "1", group_pays_running_costs: "1", money_stays: "1" }));
  assert.deepEqual(t, { stock_markup_pct: "4", sales_fee_pct: "2", first_stock_share_pct: "25", partner_pays_setup: true, group_pays_running_costs: true, money_stays: true });
});

test("saved terms read back; agreements without them have none", () => {
  assert.equal(partnerTermsOf({ profit_share_percentage: "30" }), null);
  const t = partnerTermsOf({ partner_branch: true, stock_markup_pct: "4", sales_fee_pct: "2", first_stock_share_pct: "25", partner_pays_setup: true, group_pays_running_costs: true });
  assert.equal(t.money_stays, true);
  assert.equal(t.stock_markup_pct, "4");
});

test("clauses: only the terms chosen, losses in the same ratio always", () => {
  const ctx = { company: "Abhiram Group", partner: "Suresh", branch: "Narasaraopet", sharePct: "30%", basis: "Operating profit" };
  const all = partnerClauses({ stock_markup_pct: "4", sales_fee_pct: "2", first_stock_share_pct: "25", partner_pays_setup: true, group_pays_running_costs: true, money_stays: true }, ctx).join(" ");
  assert.match(all, /adds 4% to the purchase cost/);
  assert.match(all, /2% of the branch's sales/);
  assert.match(all, /pays 25% of the price of the branch's first stock/);
  assert.match(all, /30% to Suresh/);
  assert.match(all, /same ratio/);
  const none = partnerClauses({ stock_markup_pct: "0", sales_fee_pct: "0", first_stock_share_pct: "0", partner_pays_setup: false, group_pays_running_costs: false, money_stays: false }, ctx).join(" ");
  assert.doesNotMatch(none, /adds|% of the branch's sales|first stock|makeover|take part of it out/);
  assert.match(none, /same ratio/);
});

import { partnerAgreementPack } from "../src/lib/partner-agreement-pack.ts";

test("agreement paper: reference, parties, numbered terms, acceptance", () => {
  const pack = partnerAgreementPack({
    agreementNo: "AGR-0007", versionNo: 1, dateText: "10 Dec 2026", company: "Abhiram Group", businessParty: "R. S., proprietor of Abhiram Group",
    partner: { name: "Suresh", phone: "9876543210", code: "INV-0003" }, branch: { name: "Narasaraopet", address: "Main Road, Narasaraopet" }, division: "Retail",
    sharePct: "30%", basis: "Operating profit", effectiveFrom: "01 Jan 2027", effectiveTo: null, commitment: "INR 5,00,000.00", payout: "Monthly",
    terms: { stock_markup_pct: "4", sales_fee_pct: "2", first_stock_share_pct: "25", partner_pays_setup: true, group_pays_running_costs: true, money_stays: true },
  });
  assert.equal(pack.ref, "AG/AGR-0007/v1");
  assert.equal(pack.needsAcceptance, true);
  const paras = pack.pages[0].blocks.filter((b) => b.kind === "p").map((b) => b.text);
  assert.ok(paras.some((t) => t.startsWith("1. ")));
  assert.ok(paras.some((t) => /adds 4%/.test(t)));
  assert.ok(pack.pages[0].blocks.some((b) => b.kind === "accept"));
  assert.ok(pack.pages[0].blocks.some((b) => b.kind === "sign"));
});
