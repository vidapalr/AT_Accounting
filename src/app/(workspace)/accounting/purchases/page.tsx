import TableSearch from "@/components/TableSearch";

import { Suspense } from "react";
import Link from "next/link";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { buyingPlaces, requireBuyer } from "@/lib/buying-access";
import { loadGstConfig } from "@/lib/gst/data";
import PurchaseDraftForm, {
  type PurchaseDraft,
  type Prefill,
} from "./PurchaseDraftForm";
import styles from "./purchases.module.css";
import { divisionTrade } from "@/lib/division-context";
import { asTrade, tradeParts } from "@/lib/trade-types";
import { loadPriceOverrides } from "@/lib/selling-price-data";

type Props = {
  searchParams: Promise<{
    result?: string;
    purchase?: string;
    edit?: string;
    from_reports?: string;
  }>;
};

interface Supplier extends RowDataPacket {
  id: number;
  supplier_code: string;
  supplier_name: string;
}

interface SKU extends RowDataPacket {
  id: number;
  sku: string;
  product_name: string;
  size_label: string | null;
  color_name: string | null;
  unit_of_measure: string;
}

interface Purchase extends RowDataPacket {
  id: number;
  purchase_no: string;
  supplier_name: string;
  supplier_invoice_no: string | null;
  invoice_date: string;
  location_name: string;
  status: string;
  line_count: number;
  total_amount: string;
}

interface EditHeader extends RowDataPacket {
  supplier_id: number;
  supplier_invoice_no: string | null;
  invoice_date: string;
  location_id: number;
  remarks: string | null;
  status: string;
}

interface EditLine extends RowDataPacket {
  variant_id: number;
  quantity: string;
  unit_cost: string;
}


const messages: Record<string, string> = {
  created: "Purchase draft saved successfully.",
  updated: "Purchase draft updated successfully.",
  invalid: "Check the invoice details and purchase lines.",
  "business-not-found": "Legal business was not found.",
  "master-invalid": "Choose an active supplier and a place to keep the stock (main store, or your shop).",
  "see-only": "You can look at purchases but not enter them. Ask the owner for access.",
  "batch-missing": "Not saved: medicines (items with batch and expiry) need the batch number and expiry date from the pack on every line.",
  "variant-invalid":
    "One or more SKUs are inactive or have invalid quantities.",
  "duplicate-invoice":
    "This supplier invoice number is already recorded.",
  "not-editable": "This purchase cannot be edited.",
  "supplier-locked": "The receiving place cannot be changed on a purchase whose goods are already received.",
  "supplier-has-payments": "A payment has already been recorded on this bill, so its supplier cannot be changed. The payment belongs to the supplier it was made to.",
  "date-after-receipt": "The bill date cannot be after the date the goods were received.",
  "has-return": "Goods from this purchase were already returned to the supplier, so it cannot be edited. Cancel that return first.",
  "payments-exceed": "The new total is less than what has already been paid to the supplier for this purchase.",
  "stock-sold": "Some of these goods are already sold or moved, so the quantity cannot go down that far.",
  "period-closed": "That month is already closed, so this purchase cannot be edited.",
  edited: "Purchase changed. The old entry was reversed and the new one will be posted.",
  failed: "Unable to save purchase. Check the server logs.",
};

async function PurchaseContent({ searchParams }: Props) {
  const buyer = await requireBuyer();
  const user = buyer.user;
  const DIVISION_ID = buyer.divisionId;
  const shopsOnly = buyer.shopsOnly;
  const tradeType = asTrade(await divisionTrade(user.legal_business_id, DIVISION_ID));
  const trade = tradeParts(tradeType);
  const query = await searchParams;
  const businessId = user.legal_business_id;

  const [suppliers] = await db.execute<Supplier[]>(
    `SELECT id, supplier_code, supplier_name
     FROM acct_suppliers
     WHERE legal_business_id = ?
       AND status = 'ACTIVE'
     ORDER BY supplier_name`,
    [businessId]
  );

  // Main store first, then the shops: a branch that bought stock itself takes it straight into its shop.
  const locations = (await buyingPlaces(user, DIVISION_ID, shopsOnly)).map((l) => ({
    ...l,
    location_name: l.location_type === "RETAIL" ? `${l.location_name} (shop)` : l.location_name,
  }));

  const [skus] = await db.execute<SKU[]>(
    `SELECT
       v.id,
       v.sku,
       p.product_name,
       v.size_label,
       v.color_name,
       v.unit_of_measure
     FROM acct_product_variants v
     JOIN acct_products p
       ON p.id = v.product_id
      AND p.legal_business_id = v.legal_business_id
      AND p.division_id = v.division_id
     WHERE v.legal_business_id = ?
       AND v.division_id = ?
       AND v.status = 'ACTIVE'
       AND p.status = 'ACTIVE'
     ORDER BY p.product_name, v.sku`,
    [businessId, DIVISION_ID]
  );

  // Lines staff reported as "received" on WhatsApp, to start a purchase from.
  let prefill: Prefill | undefined;
  const reportIds = String(query.from_reports ?? "")
    .split(",")
    .map((v) => Number(v))
    .filter((v) => Number.isSafeInteger(v) && v > 0)
    .slice(0, 50);
  if (reportIds.length > 0) {
    const [reports] = await db.execute<RowDataPacket[]>(
      `SELECT id, variant_id, quantity, location_id FROM acct_stock_drafts
        WHERE legal_business_id = ? AND division_id = ? AND action = 'RECEIVED'
          AND status IN ('PENDING', 'DONE') AND variant_id IS NOT NULL
          AND id IN (${reportIds.map(() => "?").join(",")})`,
      [businessId, DIVISION_ID, ...reportIds]
    );
    if (reports.length > 0) {
      const totals = new Map<number, number>();
      for (const r of reports) {
        totals.set(Number(r.variant_id), (totals.get(Number(r.variant_id)) ?? 0) + Number(r.quantity));
      }
      const wanted = Number(reports[0].location_id);
      prefill = {
        locationId: locations.some((l) => Number(l.id) === wanted) ? wanted : null,
        reportIds: reports.map((r) => Number(r.id)),
        lines: [...totals].map(([variant_id, quantity]) => ({ variant_id, quantity: String(quantity) })),
      };
    }
  }

  const [purchases] = await db.execute<Purchase[]>(
    `SELECT
       h.id,
       h.purchase_no,
       s.supplier_name,
       h.supplier_invoice_no,
       DATE_FORMAT(h.invoice_date, '%Y-%m-%d')
         AS invoice_date,
       w.location_name,
       h.status,
       COUNT(l.id) AS line_count,
       CAST(COALESCE(SUM(l.line_amount), 0) AS CHAR)
         AS total_amount
     FROM acct_purchase_headers h
     JOIN acct_suppliers s
       ON s.id = h.supplier_id
      AND s.legal_business_id = h.legal_business_id
     JOIN acct_inventory_locations w
       ON w.id = h.receiving_location_id
      AND w.legal_business_id = h.legal_business_id
     LEFT JOIN acct_purchase_lines l
       ON l.purchase_id = h.id
      AND l.legal_business_id = h.legal_business_id
      AND l.division_id = h.division_id
     WHERE h.legal_business_id = ?
       AND h.division_id = ?
       ${shopsOnly ? `AND h.receiving_location_id IN (${buyer.shopIds.map(() => "?").join(",") || "NULL"})` : ""}
     GROUP BY
       h.id,
       h.purchase_no,
       s.supplier_name,
       h.supplier_invoice_no,
       h.invoice_date,
       w.location_name,
       h.status
     ORDER BY h.id DESC
     LIMIT 100`,
    [businessId, DIVISION_ID, ...(shopsOnly ? buyer.shopIds : [])]
  );

  const selectedPurchaseId = Number(query.purchase);
  const selectedPurchase = purchases.find(
    (p) => Number(p.id) === selectedPurchaseId
  );

  let editDraft: PurchaseDraft | undefined;
  let editUnavailable = false;

  if (query.edit !== undefined) {
    const editId = /^[1-9]\d*$/.test(query.edit) &&
      Number.isSafeInteger(Number(query.edit))
      ? Number(query.edit)
      : null;

    if (editId === null) {
      editUnavailable = true;
    } else {
      const [editHeaders] = await db.execute<EditHeader[]>(
        `SELECT
           supplier_id,
           supplier_invoice_no,
           DATE_FORMAT(invoice_date, '%Y-%m-%d')
             AS invoice_date,
           receiving_location_id AS location_id,
           remarks,
           status
         FROM acct_purchase_headers
         WHERE id = ?
           AND legal_business_id = ?
           AND division_id = ?
           AND status IN ('DRAFT', 'POSTED')
         LIMIT 1`,
        [editId, businessId, DIVISION_ID]
      );

      const editHeader = editHeaders[0];

      if (!editHeader) {
        editUnavailable = true;
      } else {
        const [editLines] = await db.execute<EditLine[]>(
          `SELECT
             variant_id,
             CAST(quantity AS CHAR) AS quantity,
             CAST(unit_cost AS CHAR) AS unit_cost
           FROM acct_purchase_lines
           WHERE purchase_id = ?
             AND legal_business_id = ?
             AND division_id = ?
           ORDER BY line_no`,
          [editId, businessId, DIVISION_ID]
        );

        // Lot names (migration 070 may not be run yet).
        const lotByLine = new Map<number, string>();
        const packByLine = new Map<number, { expiry: string | null; mrp: string | null }>();
        try {
          const [packRows] = await db.execute<RowDataPacket[]>(
            `SELECT line_no, DATE_FORMAT(expiry_date, '%Y-%m-%d') AS expiry, CAST(mrp AS CHAR) AS mrp FROM acct_purchase_lines WHERE purchase_id = ? AND legal_business_id = ?`,
            [editId, businessId]
          );
          for (const r of packRows) packByLine.set(Number(r.line_no), { expiry: r.expiry ? String(r.expiry) : null, mrp: r.mrp ? String(r.mrp) : null });
        } catch { /* file 124 not run */ }
        try {
          const [lotRows] = await db.execute<RowDataPacket[]>(
            `SELECT line_no, lot_no FROM acct_purchase_lines WHERE purchase_id = ? AND legal_business_id = ? AND division_id = ?`,
            [editId, businessId, DIVISION_ID]
          );
          for (const r of lotRows) if (r.lot_no) lotByLine.set(Number(r.line_no), String(r.lot_no));
        } catch { /* no lot column yet */ }

        editDraft = {
          id: editId,
          purchase_no:
            purchases.find((p) => Number(p.id) === editId)
              ?.purchase_no ?? `Purchase #${editId}`,
          supplier_id: Number(editHeader.supplier_id),
          supplier_invoice_no:
            editHeader.supplier_invoice_no,
          invoice_date: editHeader.invoice_date,
          location_id: Number(editHeader.location_id),
          remarks: editHeader.remarks,
          received: editHeader.status === "POSTED",
          billTax: await db
            .execute<RowDataPacket[]>(`SELECT bill_tax_total FROM acct_purchase_headers WHERE id = ? AND legal_business_id = ?`, [editId, businessId])
            .then(([r]) => (r[0]?.bill_tax_total == null ? "" : String(r[0].bill_tax_total)))
            .catch(() => ""),
          lines: editLines.map((line, i) => ({
            variant_id: Number(line.variant_id),
            quantity: line.quantity,
            unit_cost: line.unit_cost,
            lot_no: lotByLine.get(i + 1) ?? "",
            expiry: packByLine.get(i + 1)?.expiry ?? null,
            mrp: packByLine.get(i + 1)?.mrp ?? null,
          })),
        };
      }
    }
  }

  const gstCfg = await loadGstConfig(db, businessId);
  // Product groups (for New item on a purchase line) and each item's current usual selling price.
  const [categoryRows] = await db.execute<RowDataPacket[]>(
    `SELECT id, category_name FROM acct_product_categories WHERE legal_business_id = ? AND division_id = ? AND status = 'ACTIVE' ORDER BY category_name`,
    [businessId, DIVISION_ID]
  );
  const priceOverrides = await loadPriceOverrides(businessId);
  const linePrices: Record<number, string> = {};
  for (const [variantId, p] of priceOverrides) if (p.suggested != null) linePrices[variantId] = p.suggested.toFixed(2);

  // Items can be added on the purchase itself, so only a supplier and a warehouse are needed first.
  const ready =
    suppliers.length > 0 &&
    locations.length > 0 &&
    (skus.length > 0 || categoryRows.length > 0);

  return (
    <main className={styles.page}>
      {!shopsOnly && (
        <Link
          href="/accounting/suppliers"
          className={`${styles.backLink} btn-link`}
        >
          ← Supplier Master
        </Link>
      )}

      <header className={styles.pageHeader}>
        <p>Buy stock · Step 1 of 2</p>
        <h1>Buy Stock (Purchases)</h1>
        <p>
          Record supplier invoices and product quantities.
          Saved drafts do not increase stock; stock changes
          only after goods receipt is posted.
        </p>
      </header>

      {shopsOnly ? (
        <p>
          Stock your shop bought: choose the supplier (or add a new one), type the bill number, date and items, and save.
          Then press <strong>Goods received</strong> and the items are in your shop&apos;s stock, ready to sell.
          Then pay the supplier on the same page, from the shop cash or an investor&apos;s money.
        </p>
      ) : (
        <p>
          After saving, go to{" "}
          <Link className="btn-link btn-link-primary" href="/accounting/purchase-management">
            Supplier Bills and Payments
          </Link>{" "}
          to receive the goods and pay the supplier. Stock a branch bought itself can go straight into its shop: choose the shop as the place.
        </p>
      )}

      {query.result && (
        <p role="status" className={styles.status}>
          {messages[query.result] ?? "Request processed."}
        </p>
      )}

      {selectedPurchase && (
        <p>
          Saved purchase:{" "}
          <strong>{selectedPurchase.purchase_no}</strong>
          {" — "}
          {selectedPurchase.status}
        </p>
      )}

      {editUnavailable && (
        <p role="alert" className={styles.status}>
          This purchase cannot be edited.
        </p>
      )}

      {!ready && (
        <section className={`${styles.card} ${styles.setupCard}`}>
          <h2>Setup Required</h2>
          <p>
            Before entering a purchase, register at least
            one supplier, active item and a place to keep the stock.
          </p>
          <p>
            Suppliers: {suppliers.length}
            {" · "}
            SKUs: {skus.length}
            {" · "}
            {shopsOnly ? "Your shops" : "Stock places"}: {locations.length}
          </p>
          <p style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            {suppliers.length === 0 && (shopsOnly ? <span>Add the supplier with &quot;New supplier&quot; in the form below.</span> : <Link href="/accounting/suppliers">Add a supplier</Link>)}
            {skus.length === 0 && !shopsOnly && <Link href="/accounting/products">Add an item</Link>}
            {locations.length === 0 && (shopsOnly
              ? <span>Your branch has no shop yet. Ask the owner to open Branches and press Finish set-up.</span>
              : <Link href="/branches">No main store for this division: open Branches and press Finish set-up</Link>)}
          </p>
        </section>
      )}

      <section id="purchase-entry" className={styles.card}>
        <h2>
          {editDraft
            ? `${editDraft.received ? "Edit Purchase" : "Edit Purchase Draft"} — ${editDraft.purchase_no}`
            : "Create Purchase Draft"}
        </h2>
        <PurchaseDraftForm
          key={editDraft?.id ?? "new-purchase"}
          words={tradeType === "CLOTHING" ? undefined : { sizeWord: trade.sizeWord, sizeHint: trade.sizeHint, colourWord: trade.colourWord, colourHint: trade.colourHint }}
          grid={trade.sizeColourGrid}
          batches={trade.batchExpiry}
          suppliers={suppliers.map((supplier) => ({
            id: Number(supplier.id),
            supplier_code: supplier.supplier_code,
            supplier_name: supplier.supplier_name,
          }))}
          locations={locations.map((location) => ({
            id: Number(location.id),
            location_code: location.location_code,
            location_name: location.location_name,
          }))}
          skus={skus.map((sku) => ({
            id: Number(sku.id),
            sku: sku.sku,
            product_name: sku.product_name,
            size_label: sku.size_label,
            color_name: sku.color_name,
            unit_of_measure: sku.unit_of_measure,
          }))}
          categories={categoryRows.map((c) => ({ id: Number(c.id), name: String(c.category_name) }))}
          prices={linePrices}
          draft={editDraft}
          prefill={editDraft ? undefined : prefill}
          gstOn={gstCfg.scheme === "REGULAR"}
        />
      </section>

      <section className={styles.card}>
        {/* Author: Ravi Shanker Vidapalapati. 21 Dec 2026: the last 100 here; the full list is "All purchases". */}
        <h2>Recent Purchases</h2>
        <p><Link href="/accounting/purchase-bills">See all purchases and every item bought →</Link></p>
        <TableSearch />

        <div className={styles.tableWrap}>
          <table className={styles.recentTable}>
            <thead>
              <tr>
                {[
                  "Purchase Number",
                  "Supplier",
                  "Supplier Invoice",
                  "Invoice Date",
                  "Place",
                  "SKUs",
                  "Total",
                  "Status",
                  "Actions",
                ].map((heading) => (
                  <th key={heading}>
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>

            <tbody>
              {purchases.map((purchase) => (
                <tr key={purchase.id}>
                  <td>
                    <Link
                      href={`/accounting/purchases/${purchase.id}`}
                    >
                      {purchase.purchase_no}
                    </Link>
                  </td>
                  <td>
                    {purchase.supplier_name}
                  </td>
                  <td>
                    {purchase.supplier_invoice_no ?? "—"}
                  </td>
                  <td>
                    {purchase.invoice_date}
                  </td>
                  <td>
                    {purchase.location_name}
                  </td>
                  <td>
                    {purchase.line_count}
                  </td>
                  <td>
                    ₹{purchase.total_amount}
                  </td>
                  <td>
                    <span className={styles.statusBadge}>
                      {purchase.status === "DRAFT" ? "Waiting for goods" : purchase.status === "POSTED" ? "Received" : purchase.status}
                    </span>
                  </td>
                  <td>
                    {purchase.status === "DRAFT" && (
                      <Link href={`/accounting/purchases/${purchase.id}#receive`} className="btn-link btn-link-primary">
                        Receive goods
                      </Link>
                    )}
                    {purchase.status === "POSTED" && (
                      <>
                        <Link
                          href={`/accounting/purchases?edit=${purchase.id}#purchase-entry`}
                          className={styles.actionLink}
                        >
                          Edit
                        </Link>
                        {" "}
                      </>
                    )}
                    {purchase.status === "DRAFT" ? (
                      <Link
                        href={`/accounting/purchases?edit=${purchase.id}#purchase-entry`}
                        className={styles.actionLink}
                      >
                        Edit Draft
                      </Link>
                    ) : (
                      <Link
                        href={`/accounting/purchases/${purchase.id}`}
                        className={styles.actionLink}
                      >
                        View
                      </Link>
                    )}
                  </td>
                </tr>
              ))}

              {purchases.length === 0 && (
                <tr>
                  <td colSpan={9} className={styles.emptyState}>
                    No purchases recorded yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}

export default function PurchasesPage(props: Props) {
  return (
    <Suspense
      fallback={
        <main style={{ padding: 24 }}>
          Loading purchases…
        </main>
      }
    >
      <PurchaseContent {...props} />
    </Suspense>
  );
}
