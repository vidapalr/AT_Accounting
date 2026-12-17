import test from "node:test";
import assert from "node:assert/strict";
import { compareStockToBooks, booksKind } from "../src/lib/ledger/stock-tieout.ts";

const move = (sourceType, sourceId, paise, divisionId = 1) => ({ sourceType, sourceId, divisionId, paise: BigInt(paise) });
const book = (sourceType, sourceId, paise, divisionId = 1) => ({ sourceType, sourceId, divisionId, paise: BigInt(paise) });

test("matching stock and books give no differences", () => {
  const r = compareStockToBooks(
    [move("PURCHASE", 7, 100000), move("SALES_INVOICE", 3, -40000)],
    [book("PURCHASE_RECEIPT", 7, 100000), book("SALES_INVOICE", 3, -40000)]
  );
  assert.equal(r.differences.length, 0);
  assert.equal(r.differencePaise, 0n);
  assert.equal(r.stockPaise, 60000n);
});

test("an edited bill and a cancelled damage net out under their own record", () => {
  assert.equal(booksKind("SALES_INVOICE_EDIT"), "SALES_INVOICE");
  assert.equal(booksKind("STOCK_DAMAGE_CANCEL"), "STOCK_DAMAGE");
  const r = compareStockToBooks(
    [move("SALES_INVOICE", 5, -10840), move("SALES_INVOICE_EDIT", 5, 5420), move("STOCK_DAMAGE", 4, -184), move("STOCK_DAMAGE_CANCEL", 4, 184)],
    [book("SALES_INVOICE", 5, -5420)]
  );
  assert.equal(r.differences.length, 0);
});

test("stock that moved but is not in the books is NOT_POSTED, with the amount", () => {
  const r = compareStockToBooks([move("PURCHASE", 9, 50000)], []);
  assert.deepEqual(r.differences.map((d) => [d.kind, d.id, d.reason, d.stockPaise, d.booksPaise]), [["PURCHASE_RECEIPT", 9, "NOT_POSTED", 50000n, 0n]]);
  assert.equal(r.differencePaise, -50000n);
});

test("opening stock in the books with no stock record is BOOKS_ONLY", () => {
  const r = compareStockToBooks([], [book("OPENING_BALANCE", 1, 250000)]);
  assert.equal(r.differences[0].reason, "BOOKS_ONLY");
  assert.equal(r.differencePaise, 250000n);
});

test("both sides exist but differ is AMOUNT_DIFFERS, and divisions are totalled", () => {
  const r = compareStockToBooks(
    [move("PURCHASE", 1, 100000, 1), move("PURCHASE", 2, 30000, 2)],
    [book("PURCHASE_RECEIPT", 1, 90000, 1), book("PURCHASE_RECEIPT", 2, 30000, 2)]
  );
  assert.equal(r.differences.length, 1);
  assert.equal(r.differences[0].reason, "AMOUNT_DIFFERS");
  assert.deepEqual(r.byDivision.map((d) => [d.divisionId, d.stockPaise, d.booksPaise]), [[1, 100000n, 90000n], [2, 30000n, 30000n]]);
});

// ---- Review D16c (16 Dec 2026), Author: Ravi Shanker Vidapalapati: value in the wrong division ----
test("same total, different division: listed; same division: not listed; split the same way: not listed", () => {
  const r = compareStockToBooks(
    [{ sourceType: "PURCHASE", sourceId: 1, divisionId: 10, paise: 5000n }, { sourceType: "SALES_INVOICE", sourceId: 2, divisionId: 10, paise: -3000n },
     { sourceType: "PURCHASE", sourceId: 3, divisionId: 10, paise: 1000n }, { sourceType: "PURCHASE", sourceId: 3, divisionId: 20, paise: 1000n }],
    [{ sourceType: "PURCHASE_RECEIPT", sourceId: 1, divisionId: 20, paise: 5000n }, { sourceType: "SALES_INVOICE", sourceId: 2, divisionId: 10, paise: -3000n },
     { sourceType: "PURCHASE_RECEIPT", sourceId: 3, divisionId: 20, paise: 1000n }, { sourceType: "PURCHASE_RECEIPT", sourceId: 3, divisionId: 10, paise: 1000n }]);
  assert.deepEqual(r.divisionDiffers.map((d) => `${d.kind}#${d.id}`), ["PURCHASE_RECEIPT#1"]);
  assert.equal(r.differences.length, 0, "totals agree, so no amount difference");
  const none = compareStockToBooks([{ sourceType: "PURCHASE", sourceId: 1, divisionId: 10, paise: 5000n }], [{ sourceType: "PURCHASE_RECEIPT", sourceId: 1, divisionId: null, paise: 5000n }]);
  assert.equal(none.divisionDiffers.length, 1, "books with no division count as a different division");
});

test("review D16d: a record with BOTH a wrong amount and a wrong division is reported under both", () => {
  const r = compareStockToBooks([{ sourceType: "PURCHASE", sourceId: 8, divisionId: 10, paise: 10000n }], [{ sourceType: "PURCHASE_RECEIPT", sourceId: 8, divisionId: 20, paise: 9900n }]);
  assert.deepEqual(r.differences.map((d) => [d.kind, d.id, d.reason]), [["PURCHASE_RECEIPT", 8, "AMOUNT_DIFFERS"]], "the ₹1 difference");
  assert.deepEqual(r.divisionDiffers.map((d) => `${d.kind}#${d.id}`), ["PURCHASE_RECEIPT#8"], "and the division");
  const same = compareStockToBooks([{ sourceType: "PURCHASE", sourceId: 9, divisionId: 10, paise: 10000n }], [{ sourceType: "PURCHASE_RECEIPT", sourceId: 9, divisionId: 10, paise: 9900n }]);
  assert.equal(same.divisionDiffers.length, 0, "a wrong amount in the right division is only an amount problem");
});

// Review D16e (16 Dec 2026), Author: Ravi Shanker Vidapalapati: totals differ AND the value sits in the wrong divisions.
test("review D16e: different totals with both divisions present but split differently: reported with the difference by division", () => {
  const r = compareStockToBooks(
    [{ sourceType: "PURCHASE", sourceId: 5, divisionId: 10, paise: 60000n }, { sourceType: "PURCHASE", sourceId: 5, divisionId: 20, paise: 10000n }],
    [{ sourceType: "PURCHASE_RECEIPT", sourceId: 5, divisionId: 10, paise: 10000n }, { sourceType: "PURCHASE_RECEIPT", sourceId: 5, divisionId: 20, paise: 50000n }]);
  assert.deepEqual(r.differences.map((d) => d.reason), ["AMOUNT_DIFFERS"], "₹700 against ₹600");
  assert.deepEqual(r.divisionDiffers.map((d) => [`${d.kind}#${d.id}`, d.diff]), [["PURCHASE_RECEIPT#5", [[10, -50000n], [20, 40000n]]]]);
  // Less in both divisions (one direction only): an amount problem, not a division problem.
  const lower = compareStockToBooks(
    [{ sourceType: "PURCHASE", sourceId: 6, divisionId: 10, paise: 40000n }, { sourceType: "PURCHASE", sourceId: 6, divisionId: 20, paise: 30000n }],
    [{ sourceType: "PURCHASE_RECEIPT", sourceId: 6, divisionId: 10, paise: 35000n }, { sourceType: "PURCHASE_RECEIPT", sourceId: 6, divisionId: 20, paise: 25000n }]);
  assert.equal(lower.divisionDiffers.length, 0);
  assert.equal(lower.differences.length, 1);
});
