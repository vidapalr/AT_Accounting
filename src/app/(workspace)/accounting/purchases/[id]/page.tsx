
import { Suspense } from "react";
import Link from "next/link";
import { todayInIndia } from "@/lib/format";
import { notFound } from "next/navigation";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireBuyer } from "@/lib/buying-access";
import { matchOrder, MATCH_WORDS, TOLERANCE_PERCENT, type MatchLine, type MatchRow } from "@/lib/order-match";
import {
  postGoodsReceiptAction,
} from "@/lib/goods-receipt-actions";
import { getBrand } from "@/lib/brand";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ result?: string }>;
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
          {messages[query.result] ??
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
                <span style={{ color: "#64748b" }}>A mistake on this bill? Ask the head office to correct it. Paying the supplier is done by the head office.</span>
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
