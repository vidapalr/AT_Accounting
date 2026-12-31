import test from "node:test";
import assert from "node:assert/strict";
import { compareCashFlow } from "../src/lib/reports/cash-compare.ts";

test("compareCashFlow pairs records with books and shows the difference", () => {
  const rows = compareCashFlow(
    [{ key: "BANK:1", name: "SBI", net: 10000n }, { key: "CASH:2", name: "Shop cash", net: -500n }],
    new Map([["BANK:1", 10000n], ["CASH:2", 0n]])
  );
  assert.equal(rows[0].difference, 0n);
  assert.equal(rows[1].difference, -500n);
});

test("an account the books do not know shows its whole movement as the difference", () => {
  const rows = compareCashFlow([{ key: "BANK:9", name: "New", net: 700n }], new Map());
  assert.equal(rows[0].booksNet, 0n);
  assert.equal(rows[0].difference, 700n);
});

// Author: Ravi Shanker Vidapalapati
// Created (31 Dec 2026, phase 1): record-by-record matching of one account (traceCashDocs).
test("traceCashDocs: equal amounts match, differences and one-sided records are listed, other kinds set aside", async () => {
  const { traceCashDocs } = await import("../src/lib/reports/cash-compare.ts");
  const listed = { SALES_RECEIPT: "SALE", PURCHASE_PAYMENT: "PURCHASE" };
  const labels = { OWNER_MONEY: "Owner money put in or taken out" };
  const r = traceCashDocs(
    [{ key: "SALE:1", label: "Sales collection INV-1", paise: 1000n }, { key: "SALE:2", label: "Sales collection INV-2", paise: 500n },
     { key: "PURCHASE:7", label: "Supplier payment B-7", paise: -300n }, { key: "SALE:9", label: "Sales collection INV-9", paise: 40n }],
    [{ type: "SALES_RECEIPT", id: 1, paise: 1000n }, { type: "SALES_RECEIPT", id: 2, paise: 450n }, { type: "PURCHASE_PAYMENT", id: 8, paise: -200n },
     { type: "OWNER_MONEY", id: 3, paise: 5000n }, { type: "CASH_DEPOSIT", id: 4, paise: -100n }, { type: "OWNER_MONEY", id: 5, paise: 0n }],
    listed, labels);
  assert.deepEqual(r.docs.map((d) => [d.key, d.records, d.books]), [["PURCHASE:7", -300n, 0n], ["PURCHASE:8", 0n, -200n], ["SALE:2", 500n, 450n], ["SALE:9", 40n, 0n]]);
  assert.deepEqual(r.why, [{ label: "Owner money put in or taken out", amount: 5000n }, { label: "cash deposit", amount: -100n }]);
  assert.equal(r.matchedBooks, 1000n);
  // Records with nothing to compare: all match, nothing listed.
  assert.deepEqual(traceCashDocs([], [], listed, labels), { docs: [], why: [], matchedBooks: 0n });
});
