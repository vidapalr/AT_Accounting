import test from "node:test";
import assert from "node:assert/strict";
import { afterCharges, chargeBp, chargesOn, NO_CHARGES } from "../src/lib/investor-shares/charges.ts";

const L = (r) => BigInt(r) * 100n;
const f = { sales: L(1000000), discounts: L(50000), costOfGoods: L(600000), gross: L(350000), operating: L(150000), net: L(120000) };

test("4% markup on stock cost lowers gross; 2% of sales lowers operating and net too", () => {
  const a = afterCharges(f, { markupBp: 400, feeBp: 200 });
  assert.equal(a.markup, L(24000));
  assert.equal(a.fee, L(19000)); // 2% of 9.5 lakh (bills less returns and discounts)
  assert.equal(a.gross, L(326000));
  assert.equal(a.operating, L(107000));
  assert.equal(a.net, L(77000));
});

test("no charges, losses and empty months", () => {
  assert.deepEqual(afterCharges(f, NO_CHARGES), { gross: f.gross, operating: f.operating, net: f.net, markup: 0n, fee: 0n });
  const loss = { ...f, operating: -L(10000), net: -L(20000) };
  assert.equal(afterCharges(loss, { markupBp: 300, feeBp: 200 }).net, -L(20000) - L(18000) - L(19000)); // charges deepen the loss the partner shares
  assert.deepEqual(chargesOn({ sales: 0n, discounts: 0n, costOfGoods: 0n, gross: 0n, operating: 0n, net: 0n }, { markupBp: 500, feeBp: 200 }), { markup: 0n, fee: 0n });
});

test("reading the percentages from saved terms", () => {
  assert.equal(chargeBp("4"), 400);
  assert.equal(chargeBp("3.5"), 350);
  assert.equal(chargeBp(""), 0);
  assert.equal(chargeBp("25"), 0);
  assert.equal(chargeBp(null), 0);
});
