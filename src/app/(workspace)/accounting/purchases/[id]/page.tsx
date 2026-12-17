
import { Suspense } from "react";
import Link from "next/link";
import { todayInIndia } from "@/lib/format";
import { notFound } from "next/navigation";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireBuyer } from "@/lib/buying-access";
import { shopMoneySources } from "@/lib/shop-money";
import { firstStockShare } from "@/lib/partner-first-stock";
import { billCreditSql } from "@/lib/supplier-ledger";
import { createPurchasePaymentDraftAction } from "@/lib/purchase-payment-actions";
import { matchOrder, MATCH_WORDS, TOLERANCE_PERCENT, type MatchLine, type MatchRow } from "@/lib/order-match";
import {
  postGoodsReceiptAction,
} from "@/lib/goods-receipt-actions";
import { getBrand } from "@/lib/brand";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ result?: string; why?: string }>;
};

interface Header extends RowDataPacket {
  id: number;
  purchase_no: string;
  supplier_name: string;
  supplier_invoice_no: string | null;
  invoice_date: string;
  received_date: string | null;
  location_name: string;
  location_code: string;
  status: string;
  remarks: string | null;
  posted_at: string | null;
}

interface Line extends RowDataPacket {
  id: number;
  line_no: number;
  sku: string;
  product_name: string;
  size_label: string | null;
  color_name: string | null;
  quantity: string;
  unit_cost: string;
  line_amount: string;
  unit_of_measure: string;
}

const card: React.CSSProperties = {
  border: "1px solid #e2e8f0",
  borderRadius: 10,
  padding: 20,
  marginTop: 20,
};

const cell: React.CSSProperties = {
  padding: 11,
  borderBottom: "1px solid #e2e8f0",
  textAlign: "left",
};

const messages: Record<string, string> = {
  "batch-missing": "Not received: a medicine (item with batch and expiry) on this bill has no batch number or expiry. Edit the purchase, type them from the pack, then receive.",
  "pay-created": "Payment saved. It waits for the owner's check before it goes into the books.",
  "pay-source-invalid": "That money source cannot pay for this bill. Choose the shop cash or an investor of this branch.",
  "pay-amount-exceeds-balance": "That is more than is left to pay on this bill.",
  // Review D17 (17 Dec 2026).
  "pay-no-cash": "Not saved: the cash drawer does not hold enough cash for this payment.",
  "pay-invalid": "Check the amount and the date.",
  "pay-purchase-not-posted": "Press Goods received first, then pay.",
  "pay-duplicate-reference": "A payment with this reference is already saved.",
  "pay-failed": "The payment could not be saved. Nothing was changed.",
  "from-order": "Purchase draft made from the order with what is still to come. Change the quantities to what really arrived, then receive the goods below. The order counts them once received.",
  "draft-saved": "Purchase saved. When the goods arrive, press Goods received below. Selling prices typed on the lines are already in use.",
  posted: "Goods received. The stock is updated.",
  edited: "Purchase changed. The old entry was reversed and the new one will be posted.",
  invalid: "Select a valid received date and confirm receipt.",
  "not-found": "Purchase was not found.",
  "not-draft": "Only draft purchases can be posted.",
  "master-invalid": "The supplier or the place for the stock is not active, or this login cannot receive stock there.",
  "date-invalid": "Received date cannot be earlier than invoice date.",
  "already-received": "Stock movements already exist for this purchase.",
  "lines-invalid": "Purchase lines or purchase costs failed validation.",
  "posting-conflict": "Purchase posting could not be completed.",
  failed: "Posting failed. Review server logs.",
};

function amountToPaise(value: string): bigint {
  const [whole, decimals = ""] = String(value).split(".");
  return (
    BigInt(whole) * 100n +
    BigInt(decimals.padEnd(2, "0"))
  );
}

function formatMoney(paise: bigint): string {
  return `₹${paise / 100n}.` +
    String(paise % 100n).padStart(2, "0");
}

async function PurchaseDetailContent({
  params,
  searchParams,
}: Props) {
  const buyer = await requireBuyer();
  const user = buyer.user;
  const shopsOnly = buyer.shopsOnly;
  const brand = await getBrand();
  const { id } = await params;
  const query = await searchParams;

  if (!/^[1-9]\d*$/.test(id) ||
      !Number.isSafeInteger(Number(id))) {
    notFound();
  }

  const purchaseId = Number(id);
  const businessId = user.legal_business_id;

  const [headers] = await db.execute<Header[]>(
    `SELECT
       h.id,
       h.purchase_no,
       s.supplier_name,
       h.supplier_invoice_no,
       DATE_FORMAT(h.invoice_date, '%Y-%m-%d')
         AS invoice_date,
       DATE_FORMAT(h.received_date, '%Y-%m-%d')
         AS received_date,
       w.location_name,
       w.location_code,
       w.location_type,
       h.receiving_location_id,
       h.status,
       h.remarks,
       DATE_FORMAT(h.posted_at, '%Y-%m-%d %H:%i')
         AS posted_at
     FROM acct_purchase_headers h
     JOIN acct_suppliers s
       ON s.id = h.supplier_id
      AND s.legal_business_id = h.legal_business_id
     JOIN acct_inventory_locations w
       ON w.id = h.receiving_location_id
      AND w.legal_business_id = h.legal_business_id
     WHERE h.id = ?
       AND h.legal_business_id = ?
     LIMIT 1`,
    [purchaseId, businessId]
  );

  const purchase = headers[0];
  // A branch login sees only purchases for its own shops.
  if (!purchase || (shopsOnly && !buyer.shopIds.includes(Number(purchase.receiving_location_id)))) notFound();
  const atShop = String(purchase.location_type) === "RETAIL";

  const lotOf = new Map<number, string>();
  try {
    const [lr] = await db.execute<RowDataPacket[]>(
      `SELECT id, lot_no FROM acct_purchase_lines WHERE purchase_id = ? AND lot_no IS NOT NULL AND lot_no <> ''`, [purchaseId]);
    for (const r of lr) lotOf.set(Number(r.id), String(r.lot_no));
  } catch { /* no lot column yet */ }

  const [lines] = await db.execute<Line[]>(
    `SELECT
       l.id,
       l.line_no,
       v.sku,
       p.product_name,
       v.size_label,
       v.color_name,
       CAST(l.quantity AS CHAR) AS quantity,
       CAST(l.unit_cost AS CHAR) AS unit_cost,
       CAST(l.line_amount AS CHAR) AS line_amount,
       v.unit_of_measure
     FROM acct_purchase_lines l
     JOIN acct_product_variants v
       ON v.id = l.variant_id
      AND v.legal_business_id = l.legal_business_id
      AND v.division_id = l.division_id
     JOIN acct_products p
       ON p.id = v.product_id
      AND p.legal_business_id = v.legal_business_id
      AND p.division_id = v.division_id
     WHERE l.purchase_id = ?
       AND l.legal_business_id = ?
     ORDER BY l.line_no`,
    [purchaseId, businessId]
  );

  // Compare with the order this purchase came from (if any). Never breaks the page.
  let orderCheck: { orderNo: string; rows: MatchRow[] } | null = null;
  try {
    const [ords] = await db.execute<RowDataPacket[]>(
      `SELECT o.id, o.order_no FROM acct_purchase_orders o
        WHERE o.legal_business_id = ?
          AND (o.purchase_id = ? OR o.id = (SELECT h.purchase_order_id FROM acct_purchase_headers h WHERE h.id = ? AND h.legal_business_id = o.legal_business_id))
        LIMIT 1`,
      [businessId, purchaseId, purchaseId]
    );
    if (ords[0]) {
      const [ol] = await db.execute<RowDataPacket[]>(
        `SELECT l.variant_id, CAST(l.quantity AS CHAR) AS qty, CAST(l.unit_cost AS CHAR) AS unit_cost,
                CONCAT(p.product_name, COALESCE(CONCAT(' / ', v.size_label), ''), COALESCE(CONCAT(' / ', v.color_name), '')) AS label
           FROM acct_purchase_order_lines l
           JOIN acct_product_variants v ON v.id = l.variant_id AND v.legal_business_id = ?
           JOIN acct_products p ON p.id = v.product_id AND p.legal_business_id = v.legal_business_id AND p.division_id = v.division_id
          WHERE l.order_id = ?`,
        [businessId, ords[0].id]
      );
      const [bl] = await db.execute<RowDataPacket[]>(
        `SELECT l.variant_id, CAST(l.quantity AS CHAR) AS qty, CAST(l.unit_cost AS CHAR) AS unit_cost,
                CONCAT(p.product_name, COALESCE(CONCAT(' / ', v.size_label), ''), COALESCE(CONCAT(' / ', v.color_name), '')) AS label
           FROM acct_purchase_lines l
           JOIN acct_product_variants v ON v.id = l.variant_id AND v.legal_business_id = l.legal_business_id AND v.division_id = l.division_id
           JOIN acct_products p ON p.id = v.product_id AND p.legal_business_id = v.legal_business_id AND p.division_id = v.division_id
          WHERE l.purchase_id = ? AND l.legal_business_id = ?`,
        [purchaseId, businessId]
      );
      const toLine = (r: RowDataPacket): MatchLine => ({ variantId: Number(r.variant_id), label: String(r.label), qty: r.qty, unitCost: r.unit_cost });
      orderCheck = { orderNo: String(ords[0].order_no), rows: matchOrder(ol.map(toLine), bl.map(toLine)) };
    }
  } catch {
    orderCheck = null;
  }

  const total = lines.reduce(
    (sum, line) =>
      sum + amountToPaise(line.line_amount),
    0n
  );

  // Paying from the shop (its cash, or an investor funding the branch): only for stock received at a shop.
  const atShopBranch = atShop && purchase.status === "POSTED" ? await db.execute<RowDataPacket[]>(
    `SELECT branch_id, division_id FROM acct_inventory_locations WHERE id = ? AND legal_business_id = ?`,
    [purchase.receiving_location_id, businessId]
  ).then(([r]) => r[0] ?? null) : null;
  const shopMoney = atShopBranch
    ? await shopMoneySources(businessId, Number(atShopBranch.division_id), atShopBranch.branch_id === null ? null : Number(atShopBranch.branch_id), todayInIndia())
    : null;
  const [payRows] = await db.execute<RowDataPacket[]>(
    `SELECT p.payment_no, DATE_FORMAT(p.payment_date, '%Y-%m-%d') AS d, CAST(p.amount AS CHAR) AS amount, p.payment_source, p.status,
            c.cash_name, f.full_name AS investor
       FROM acct_purchase_payments p
       LEFT JOIN acct_cash_accounts c ON c.id = p.source_cash_account_id AND c.legal_business_id = p.legal_business_id
       LEFT JOIN acct_funding_parties f ON f.id = p.funding_party_id AND f.legal_business_id = p.legal_business_id
      WHERE p.legal_business_id = ? AND p.purchase_id = ? AND p.status IN ('DRAFT','VERIFIED') ORDER BY p.id`,
    [businessId, purchaseId]
  );
  const [credit] = await db.execute<RowDataPacket[]>(
    `SELECT CAST(${billCreditSql("h")} AS CHAR) AS c FROM acct_purchase_headers h WHERE h.id = ? AND h.legal_business_id = ?`,
    [purchaseId, businessId]
  );
  const billDue = total - amountToPaise(String(credit[0]?.c ?? "0"));
  const paidSoFar = payRows.reduce((sum, r) => sum + amountToPaise(String(r.amount)), 0n);
  const leftToPay = billDue > paidSoFar ? billDue - paidSoFar : 0n;
  // A partner branch's first stock: the partner pays the agreed share (owner, 8 Dec 2026).
  const firstShare = atShopBranch && atShopBranch.branch_id !== null
    ? await firstStockShare(businessId, Number(purchase.id), Number(atShopBranch.branch_id), billDue).catch(() => null)
    : null;
  const rupeesOf = (p: bigint) => `₹${(Number(p) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  return (
    <main style={{
      maxWidth: 1150,
      margin: "0 auto",
      padding: 24,
    }}>
      <Link className="btn-link" href="/accounting/purchases">
        ← {shopsOnly ? "Stock bought" : "Purchase List"}
      </Link>

      <h1>{purchase.purchase_no}</h1>

      <p>
        Status: <strong>{purchase.status}</strong>
        {purchase.status === "POSTED" && !shopsOnly && (
          <>
            {" "}
            <Link className="btn-link" href={`/accounting/purchases?edit=${purchase.id}#purchase-entry`}>
              Edit this purchase
            </Link>
          </>
        )}
      </p>

      {query.result && (
        <p role="status" style={card}>
          {query.result === "pay-no-cash" && query.why ? `Not saved: ${query.why.slice(0, 400)}` : messages[query.result] ??
            "Request completed."}
        </p>
      )}

      <section style={card}>
        <h2>Purchase Details</h2>

        <table>
          <tbody>
            <tr>
              <td style={cell}>Supplier</td>
              <td style={cell}>{purchase.supplier_name}</td>
            </tr>
            <tr>
              <td style={cell}>Supplier Invoice</td>
              <td style={cell}>
                {purchase.supplier_invoice_no ?? "—"}
              </td>
            </tr>
            <tr>
              <td style={cell}>Invoice Date</td>
              <td style={cell}>{purchase.invoice_date}</td>
            </tr>
            <tr>
              <td style={cell}>Stock goes to</td>
              <td style={cell}>
                {purchase.location_code}
                {" — "}
                {purchase.location_name}
              </td>
            </tr>
            <tr>
              <td style={cell}>Received Date</td>
              <td style={cell}>
                {purchase.received_date ?? "Not received"}
              </td>
            </tr>
            <tr>
              <td style={cell}>Remarks</td>
              <td style={cell}>
                {purchase.remarks ?? "—"}
              </td>
            </tr>
          </tbody>
        </table>
      </section>

      <section style={card}>
        <h2>Purchase Items</h2>

        <div style={{ overflowX: "auto" }}>
          <table style={{
            width: "100%",
            borderCollapse: "collapse",
          }}>
            <thead>
              <tr>
                {[
                  "SKU",
                  "Product",
                  "Quantity",
                  "Unit Cost",
                  "Amount",
                ].map((heading) => (
                  <th key={heading} style={cell}>
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>

            <tbody>
              {lines.map((line) => (
                <tr key={line.id}>
                  <td style={cell}>{line.sku}</td>
                  <td style={cell}>
                    {line.product_name}
                    {line.size_label
                      ? ` / ${line.size_label}`
                      : ""}
                    {line.color_name
                      ? ` / ${line.color_name}`
                      : ""}
                    {lotOf.get(Number(line.id)) && <><br /><small style={{ color: "#64748b" }}>Lot: {lotOf.get(Number(line.id))}</small></>}
                  </td>
                  <td style={cell}>
                    {line.quantity}{" "}
                    {line.unit_of_measure}
                  </td>
                  <td style={cell}>
                    ₹{line.unit_cost}
                  </td>
                  <td style={cell}>
                    ₹{line.line_amount}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <p>
          <strong>
            Total Purchase Cost: {formatMoney(total)}
          </strong>
        </p>
      </section>

      {orderCheck && (
        <section style={card}>
          <h2>Does this match order {orderCheck.orderNo}?</h2>
          {orderCheck.rows.every(r => r.status === "OK") ? (
            <p style={{ color: "#166534" }}>Yes. Every item matches the order (small differences up to {TOLERANCE_PERCENT}% are allowed).</p>
          ) : (
            <p style={{ color: "#92400e" }}>Some items differ from the order by more than {TOLERANCE_PERCENT}%. Check them with the supplier before you pay.</p>
          )}
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>{["Item", "Ordered", "On this bill", "Result"].map(h => <th key={h} style={cell}>{h}</th>)}</tr>
              </thead>
              <tbody>
                {orderCheck.rows.map((r, i) => (
                  <tr key={i}>
                    <td style={cell}>{r.label}</td>
                    <td style={cell}>{r.orderedQty} × ₹{r.orderedCost}</td>
                    <td style={cell}>{r.boughtQty} × ₹{r.boughtCost}</td>
                    <td style={{ ...cell, color: r.status === "OK" ? "#166534" : "#b91c1c", fontWeight: 600 }}>{MATCH_WORDS[r.status]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section style={card} id="receive">
        <h2>Receive goods</h2>

        {purchase.status === "POSTED" ? (
          <>
            <p>
              Goods received on {purchase.posted_at ?? "—"}. The stock is in {atShop ? `the shop (${purchase.location_name}), ready to sell` : "the warehouse"}.
            </p>
            {shopsOnly ? (
              <p style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <Link className="btn-link btn-link-primary" href="/accounting/sales">Start selling</Link>
                <Link className="btn-link" href="/accounting/purchases">Enter another bill</Link>
                <span style={{ color: "#64748b" }}>A mistake on this bill? Ask the head office to correct it. Pay the supplier below.</span>
              </p>
            ) : (
              <p style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {!atShop && <Link className="btn-link btn-link-primary" href="/accounting/stock-transfers">Move to the shop</Link>}
                <Link className="btn-link" href="/accounting/purchase-management">Pay the supplier</Link>
                <Link className="btn-link" href="/accounting/catalogue">Add photos / put on website</Link>
                <Link className="btn-link" href="/accounting/catalogue/new-stock">Tell customers</Link>
                <Link className="btn-link" href={`/accounting/products/stickers?purchase=${purchase.id}`}>Print price stickers</Link>
              </p>
            )}
          </>
        ) : purchase.status !== "DRAFT" ? (
          <p>
            This purchase cannot be received because
            its status is {purchase.status}.
          </p>
        ) : (
          <>
            <p>
              Confirm the goods have arrived at {purchase.location_name}.
              This adds them to its stock and cannot be repeated.
            </p>

            <form action={postGoodsReceiptAction}>
              <input
                type="hidden"
                name="purchase_id"
                value={purchase.id}
              />

              <label>
                Actual Goods Received Date
                <input
                  type="date"
                  name="received_date"
                  min={purchase.invoice_date}
                  defaultValue={todayInIndia()}
                  required
                  style={{
                    display: "block",
                    padding: 10,
                    marginTop: 8,
                    marginBottom: 16,
                  }}
                />
              </label>

              <label>
                <input
                  type="checkbox"
                  name="confirm"
                  value="RECEIVE"
                  required
                />
                {" "}
                I confirm that all listed quantities
                were received.
              </label>

              <div style={{ marginTop: 20 }}>
                <button
                  type="submit"
                  style={{ padding: "12px 20px" }}
                >
                  Goods received
                </button>
              </div>
            </form>
          </>
        )}
      </section>

      {shopMoney && (
        <section style={card} id="pay">
          <h2>Pay the supplier</h2>
          <p>
            Bill {rupeesOf(billDue)} · paid {rupeesOf(paidSoFar)} · <strong>left to pay {rupeesOf(leftToPay)}</strong>
          </p>
          {payRows.length > 0 && (
            <ul style={{ paddingLeft: 18 }}>
              {payRows.map((r) => (
                <li key={String(r.payment_no)}>
                  {String(r.d)}: {rupeesOf(amountToPaise(String(r.amount)))} from {r.cash_name ? `shop cash (${r.cash_name})` : r.investor ? `${r.investor}'s money` : String(r.payment_source).toLowerCase().replace("_", " ")}
                  {" — "}{r.status === "VERIFIED" ? "checked" : "waiting for the owner's check"}
                </li>
              ))}
            </ul>
          )}
          {firstShare && (
            <div style={{ border: "1px solid #bfdbfe", background: "#eff6ff", borderRadius: 10, padding: 12, margin: "8px 0 14px", maxWidth: 620 }}>
              <strong>First stock of this branch.</strong> Under the partner agreement, {firstShare.name} pays {firstShare.pct}% of it
              {firstShare.paidByPartner > 0n ? ` (${rupeesOf(firstShare.paidByPartner)} already paid)` : ""}.
              {firstShare.amount > 0n && leftToPay > 0n ? (
                <form action={createPurchasePaymentDraftAction} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 8 }}>
                  <input type="hidden" name="purchase_id" value={purchase.id} />
                  <input type="hidden" name="return_to" value="purchase" />
                  <input type="hidden" name="amount" value={(Number(firstShare.amount < leftToPay ? firstShare.amount : leftToPay) / 100).toFixed(2)} />
                  <input type="hidden" name="paid_from" value={`IDIRECT:${firstShare.partyId}`} />
                  <input type="hidden" name="payment_date" value={todayInIndia()} />
                  <select name="payment_method" defaultValue="UPI" aria-label="How the partner paid" style={{ padding: 8 }}>
                    <option value="UPI">UPI</option><option value="BANK_TRANSFER">Bank transfer</option><option value="CASH">Cash</option><option value="CHEQUE">Cheque</option>
                  </select>
                  <button type="submit" className="btn-link btn-link-primary">Record {rupeesOf(firstShare.amount < leftToPay ? firstShare.amount : leftToPay)} paid by {firstShare.name}</button>
                  <span style={{ color: "#64748b", fontSize: 14 }}>The rest is paid by the group. It counts as {firstShare.name}&apos;s money brought into the branch.</span>
                </form>
              ) : <div style={{ marginTop: 6, color: "#166534" }}>{firstShare.name}&apos;s share is paid.</div>}
            </div>
          )}
          {leftToPay > 0n && (shopMoney.drawers.length > 0 || shopMoney.investors.length > 0) ? (
            <form action={createPurchasePaymentDraftAction} style={{ display: "grid", gap: 12, maxWidth: 520 }}>
              <input type="hidden" name="purchase_id" value={purchase.id} />
              <input type="hidden" name="return_to" value="purchase" />
              <label>Amount paid (₹)
                <input name="amount" inputMode="decimal" required defaultValue={(Number(leftToPay) / 100).toFixed(2)} style={{ display: "block", width: "100%", padding: 10, fontSize: 16 }} />
              </label>
              <label>Paid on
                <input type="date" name="payment_date" required min={purchase.invoice_date} max={todayInIndia()} defaultValue={todayInIndia()} style={{ display: "block", width: "100%", padding: 10, fontSize: 16 }} />
              </label>
              <label>Paid from
                <select name="paid_from" required defaultValue={shopMoney.drawers.length === 1 && shopMoney.investors.length === 0 ? `CASH:${shopMoney.drawers[0].id}` : ""} style={{ display: "block", width: "100%", padding: 10, fontSize: 16 }}>
                  <option value="" disabled>Choose…</option>
                  {shopMoney.drawers.map((d) => <option key={`c${d.id}`} value={`CASH:${d.id}`}>Shop cash: {d.name}</option>)}
                  {shopMoney.investors.flatMap((i) => [
                    ...i.banks.map((b) => <option key={`b${b.id}`} value={`IBANK:${b.id}:${i.partyId}`}>{i.name}&apos;s bank: {b.label}</option>),
                    <option key={`d${i.partyId}`} value={`IDIRECT:${i.partyId}`}>{i.name} paid the supplier directly</option>,
                  ])}
                </select>
              </label>
              <label>How (for investor money)
                <select name="payment_method" defaultValue="UPI" style={{ display: "block", width: "100%", padding: 10, fontSize: 16 }}>
                  <option value="UPI">UPI</option>
                  <option value="BANK_TRANSFER">Bank transfer</option>
                  <option value="CASH">Cash</option>
                  <option value="CHEQUE">Cheque</option>
                </select>
              </label>
              <label>UTR or receipt number (optional)
                <input name="payment_reference" maxLength={120} style={{ display: "block", width: "100%", padding: 10, fontSize: 16 }} />
              </label>
              <button type="submit" className="btn-link btn-link-primary" style={{ padding: "12px 20px", fontSize: 16 }}>Save payment</button>
              <span style={{ color: "#64748b", fontSize: 14 }}>Shop cash is taken out of today&apos;s cash count. Investor money counts as money that investor put into this branch. The owner checks each payment before it goes into the books.</span>
            </form>
          ) : leftToPay > 0n ? (
            <p>This shop has no cash drawer and no investor linked to it yet. Ask the owner.</p>
          ) : (
            <p>Fully paid.</p>
          )}
        </section>
      )}

      {!shopsOnly && <section style={card}>
        <h2>Supplier Payments</h2>

        <p>
          Record payments made by {brand.groupName},
          investors or the owner against this purchase.
        </p>

        <Link
          className="btn-link btn-link-primary"
          href={`/accounting/purchases/${purchase.id}/payments`}
        >
          View / Record Purchase Payments →
        </Link>
      </section>}
    </main>
  );
}

export default function PurchaseDetailPage(
  props: Props
) {
  return (
    <Suspense
      fallback={
        <main style={{ padding: 24 }}>
          Loading purchase details…
        </main>
      }
    >
      <PurchaseDetailContent {...props} />
    </Suspense>
  );
}
