
"use server";

import { branchOfLocation, nextPaperNumber } from "@/lib/doc-numbers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import type { PoolConnection } from "mysql2/promise";

import { db } from "@/lib/db";
import { refreshOrderForPurchase } from "@/lib/purchase-order-progress";
import { requireAccess } from "@/lib/auth";
import { mayBuyInto, requireBuyer } from "@/lib/buying-access";
import { getActiveDivisionId } from "@/lib/division-context";
import { autoReverseForEdit } from "@/lib/ledger/reverse-in-tx";
import { applyPurchaseGst, netCost, purchaseLineCredits } from "@/lib/gst/data";
import { unitCost4 } from "@/lib/gst/engine";
import { isMissingColumn } from "@/lib/db-errors";
import { parseRupees, toPaise } from "@/lib/reports/money";
import { saveBuyingPrices } from "@/lib/buying-prices";

const PAGE = "/accounting/purchases";
const MAX_LINE_COUNT = 100;

function field(form: FormData, key: string): string {
  const value = form.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function positiveId(value: string): number | null {
  if (!/^[1-9]\d*$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));

  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() + 1 === month &&
    date.getUTCDate() === day
  );
}

// Strict decimal parser. Never use floating point
// for inventory cost or quantity calculations.
function decimalScaled(
  value: string,
  scale: number,
  maxWholeDigits: number
): bigint | null {
  const pattern = new RegExp(
    `^\\d{1,${maxWholeDigits}}(?:\\.\\d{1,${scale}})?$`
  );

  if (!pattern.test(value)) return null;

  const [whole, fraction = ""] = value.split(".");
  return (
    BigInt(whole) * 10n ** BigInt(scale) +
    BigInt(fraction.padEnd(scale, "0"))
  );
}

function scaledString(value: bigint, scale: number): string {
  const unit = 10n ** BigInt(scale);

  return (
    `${value / unit}.` +
    String(value % unit).padStart(scale, "0")
  );
}

type PurchaseLine = {
  variantId: number;
  quantity: string;
  unitCost: string;
  lineAmount: string;
  lot: string;
  /** Selling price typed on the line (paise), or null to leave the item's price as it is. */
  pricePaise: bigint | null;
};

/** Keep the lot name on a purchase line. Before migration 070 the column is missing; the purchase still saves. */
async function saveLot(conn: PoolConnection, lineId: number, lot: string) {
  if (!lot) return;
  try { await conn.execute(`UPDATE acct_purchase_lines SET lot_no = ? WHERE id = ?`, [lot, lineId]); } catch { /* no lot column yet */ }
}

function parseLines(form: FormData): PurchaseLine[] | null {
  const lines: PurchaseLine[] = [];
  const seen = new Set<number>();

  for (let i = 0; i < MAX_LINE_COUNT; i++) {
    const variantText = field(form, `line_${i}_variant`);
    const qtyText = field(form, `line_${i}_quantity`);
    const costText = field(form, `line_${i}_cost`);
    const lot = field(form, `line_${i}_lot`).slice(0, 60);
    const priceText = field(form, `line_${i}_price`).replaceAll(",", "");

    if (!variantText && !qtyText && !costText) {
      continue;
    }

    const variantId = positiveId(variantText);
    const quantity = decimalScaled(qtyText, 3, 11);
    const cost = decimalScaled(costText, 4, 14);

    if (
      variantId === null ||
      quantity === null ||
      quantity <= 0n ||
      cost === null ||
      seen.has(variantId) ||
      (priceText !== "" && decimalScaled(priceText, 2, 12) === null)
    ) {
      return null;
    }

    seen.add(variantId);

    // Quantity scale = 3; unit-cost scale = 4.
    // Product scale = 7. Convert to paise by
    // dividing by 100000, rounding half up.
    const linePaise =
      (quantity * cost + 50000n) / 100000n;

    if (linePaise > 999999999999999999n) {
      return null;
    }

    lines.push({
      variantId,
      quantity: scaledString(quantity, 3),
      unitCost: scaledString(cost, 4),
      lineAmount: scaledString(linePaise, 2),
      lot,
      pricePaise: priceText === "" ? null : decimalScaled(priceText, 2, 12),
    });
  }

  return lines.length > 0 ? lines : null;
}

function go(code: string, id?: number): never {
  const query = new URLSearchParams({ result: code });

  if (id !== undefined) {
    query.set("purchase", String(id));
  }

  redirect(`${PAGE}?${query.toString()}`);
}

export async function createPurchaseDraftAction(
  form: FormData
): Promise<void> {
  return savePurchaseDraft(form);
}

export async function updatePurchaseDraftAction(
  form: FormData
): Promise<void> {
  const purchaseId = positiveId(field(form, "purchase_id"));

  if (purchaseId === null) {
    go("not-editable");
  }

  return savePurchaseDraft(form, purchaseId);
}

async function savePurchaseDraft(
  form: FormData,
  purchaseId?: number
): Promise<void> {
  const buyer = await requireBuyer();
  const user = buyer.user;
  const DIVISION_ID = buyer.divisionId;
  const businessId = user.legal_business_id;

  const supplierId = positiveId(field(form, "supplier_id"));
  const locationId = positiveId(field(form, "location_id"));
  const invoiceNo = field(form, "supplier_invoice_no");
  const invoiceDate = field(form, "invoice_date");
  const remarks = field(form, "remarks");
  const lines = parseLines(form);
  const billTaxText = field(form, "bill_tax_total");
  const billTax = billTaxText === "" ? null : parseRupees(billTaxText);
  if (billTaxText !== "" && (billTax === null || billTax < 0n)) go("invalid", purchaseId ?? undefined);

  if (
    supplierId === null ||
    locationId === null ||
    !validDate(invoiceDate) ||
    invoiceNo.length > 100 ||
    remarks.length > 500 ||
    lines === null
  ) {
    go("invalid", purchaseId);
  }

  const conn = await db.getConnection();

  let outcome = "failed";
  let savedPurchaseId = purchaseId;
  let purchaseNo = "";

  try {
    await conn.beginTransaction();

    // Serialize inventory administrative writes
    // using the established business lock.
    const [business] = await conn.execute<RowDataPacket[]>(
      `SELECT id
       FROM acct_legal_businesses
       WHERE id = ?
       FOR UPDATE`,
      [businessId]
    );

    if (business.length !== 1) {
      outcome = "business-not-found";
    } else {
      let editable = true;

      if (purchaseId !== undefined) {
        const [existingPurchase] =
          await conn.execute<RowDataPacket[]>(
            `SELECT id, purchase_no, receiving_location_id
             FROM acct_purchase_headers
             WHERE id = ?
               AND legal_business_id = ?
               AND division_id = ?
               AND status = 'DRAFT'
             FOR UPDATE`,
            [purchaseId, businessId, DIVISION_ID]
          );

        // A branch login may only change drafts for its own shops.
        editable = existingPurchase.length === 1 &&
          (!buyer.shopsOnly || buyer.shopIds.includes(Number(existingPurchase[0].receiving_location_id)));
        purchaseNo =
          String(existingPurchase[0]?.purchase_no ?? "");
      }

      if (!editable) {
        outcome = "not-editable";
      } else {
        const [division] = await conn.execute<RowDataPacket[]>(
          `SELECT id
           FROM acct_divisions
           WHERE legal_business_id = ?
             AND id = ?`,
          [businessId, DIVISION_ID]
        );

        const [suppliers] = await conn.execute<RowDataPacket[]>(
          `SELECT id
           FROM acct_suppliers
           WHERE legal_business_id = ?
             AND id = ?
             AND status = 'ACTIVE'`,
          [businessId, supplierId]
        );

        const [locations] = await conn.execute<RowDataPacket[]>(
          `SELECT id, location_type
           FROM acct_inventory_locations
           WHERE legal_business_id = ?
             AND division_id = ?
             AND id = ?
             AND status = 'ACTIVE'`,
          [businessId, DIVISION_ID, locationId]
        );

        // Main store, or a shop (a branch that bought its own stock); a branch login only its own shops.
        const placeAllowed = mayBuyInto(buyer, locations[0] as { id: number; location_type: string } | undefined);

        if (
          division.length !== 1 ||
          suppliers.length !== 1 ||
          locations.length !== 1 ||
          !placeAllowed
        ) {
          outcome = "master-invalid";
        } else {
          const [variants] =
            await conn.execute<RowDataPacket[]>(
              `SELECT
                 v.id,
                 v.unit_of_measure
               FROM acct_product_variants v
               JOIN acct_products p
                 ON p.id = v.product_id
                AND p.legal_business_id =
                    v.legal_business_id
                AND p.division_id = v.division_id
               WHERE v.legal_business_id = ?
                 AND v.division_id = ?
                 AND v.id IN (
                   ${lines.map(() => "?").join(", ")}
                 )
                 AND v.status = 'ACTIVE'
                 AND p.status = 'ACTIVE'`,
              [
                businessId,
                DIVISION_ID,
                ...lines.map((line) => line.variantId),
              ]
            );

          const variantsById = new Map(
            variants.map((variant) => [
              Number(variant.id),
              String(variant.unit_of_measure),
            ])
          );
          const variantsValid = lines.every((line) => {
            const unit = variantsById.get(line.variantId);

            return (
              unit !== undefined &&
              (
                !["PCS", "SET"].includes(unit) ||
                line.quantity.endsWith(".000")
              )
            );
          });

          if (!variantsValid) {
            outcome = "variant-invalid";
          } else {
          // Supplier invoice number is optional, but
          // if supplied it must be unique per supplier.
          if (invoiceNo) {
            const [existing] =
              await conn.execute<RowDataPacket[]>(
                `SELECT id
                 FROM acct_purchase_headers
                 WHERE legal_business_id = ?
                   AND supplier_id = ?
                   AND supplier_invoice_no = ?
                   AND id <> ?
                 LIMIT 1`,
                [
                  businessId,
                  supplierId,
                  invoiceNo,
                  purchaseId ?? 0,
                ]
              );

            if (existing.length > 0) {
              outcome = "duplicate-invoice";
            }
          }

          if (outcome !== "duplicate-invoice") {
            if (purchaseId === undefined) {
              // Readable number (owner, 4 Dec 2026): ABG_AT_MR_1226_0012_P (receiving place's branch, bill month).
              purchaseNo = await nextPaperNumber(conn, {
                businessId, divisionId: DIVISION_ID, branchId: await branchOfLocation(conn, businessId, locationId),
                date: invoiceDate, kind: "PURCHASE", table: "acct_purchase_headers", column: "purchase_no",
              });

              const [header] =
                await conn.execute<ResultSetHeader>(
                  `INSERT INTO acct_purchase_headers
                   (
                     legal_business_id,
                     division_id,
                     purchase_no,
                     supplier_id,
                     supplier_invoice_no,
                     invoice_date,
                     receiving_location_id,
                     status,
                     remarks,
                     created_by
                   )
                   VALUES (
                     ?, ?, ?, ?, ?, ?, ?,
                     'DRAFT', ?, ?
                   )`,
                  [
                    businessId,
                    DIVISION_ID,
                    purchaseNo,
                    supplierId,
                    invoiceNo || null,
                    invoiceDate,
                    locationId,
                    remarks || null,
                    user.id,
                  ]
                );

              savedPurchaseId = header.insertId;
            } else {
              const [updated] =
                await conn.execute<ResultSetHeader>(
                  `UPDATE acct_purchase_headers
                   SET
                     supplier_id = ?,
                     supplier_invoice_no = ?,
                     invoice_date = ?,
                     receiving_location_id = ?,
                     remarks = ?
                   WHERE id = ?
                     AND legal_business_id = ?
                     AND division_id = ?
                     AND status = 'DRAFT'`,
                  [
                    supplierId,
                    invoiceNo || null,
                    invoiceDate,
                    locationId,
                    remarks || null,
                    purchaseId,
                    businessId,
                    DIVISION_ID,
                  ]
                );

              if (updated.affectedRows !== 1) {
                outcome = "not-editable";
              } else {
                await conn.execute(
                  `DELETE FROM acct_purchase_lines
                   WHERE purchase_id = ?
                     AND legal_business_id = ?
                     AND division_id = ?`,
                  [purchaseId, businessId, DIVISION_ID]
                );
              }
            }

            if (outcome !== "not-editable") {
              if (savedPurchaseId === undefined) {
                throw new Error(
                  "Purchase draft save did not produce an ID."
                );
              }

              for (const [index, line] of lines.entries()) {
                const [lineInsert] = await conn.execute<ResultSetHeader>(
                  `INSERT INTO acct_purchase_lines
                   (
                     legal_business_id,
                     division_id,
                     purchase_id,
                     line_no,
                     variant_id,
                     quantity,
                     unit_cost,
                     line_amount
                   )
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                  [
                    businessId,
                    DIVISION_ID,
                    savedPurchaseId,
                    index + 1,
                    line.variantId,
                    line.quantity,
                    line.unitCost,
                    line.lineAmount,
                  ]
                );
                await saveLot(conn, lineInsert.insertId, line.lot);
              }
              await saveBuyingPrices(conn, businessId, user.id, lines, buyer.shopsOnly);
              await savePurchaseGst(conn, businessId, savedPurchaseId, billTax);

              await conn.execute(
                `INSERT INTO acct_audit_events
                 (
                   legal_business_id,
                   actor_user_id,
                   action,
                   subject_type,
                   subject_id,
                   details_json
                 )
                 VALUES (?, ?, ?, ?, ?, ?)`,
                [
                  businessId,
                  user.id,
                  purchaseId === undefined
                    ? "PURCHASE_DRAFT_CREATED"
                    : "PURCHASE_DRAFT_UPDATED",
                  "PURCHASE",
                  savedPurchaseId,
                  JSON.stringify({
                    purchase_no: purchaseNo,
                    supplier_id: supplierId,
                    invoice_date: invoiceDate,
                    receiving_location_id: locationId,
                    line_count: lines.length,
                  }),
                ]
              );

              if (purchaseId === undefined) {
                const reportIds = field(form, "report_ids")
                  .split(",")
                  .map((v) => positiveId(v.trim()))
                  .filter((v): v is number => v !== null)
                  .slice(0, 50);
                if (reportIds.length > 0) {
                  await conn.execute(
                    `UPDATE acct_stock_drafts
                        SET status = 'DONE', decided_by = ?, decided_at = NOW(),
                            result_note = ?
                      WHERE legal_business_id = ? AND action = 'RECEIVED'
                        AND status IN ('PENDING', 'DONE')
                        AND id IN (${reportIds.map(() => "?").join(",")})`,
                    [user.id, `Purchase draft ${purchaseNo || savedPurchaseId} created.`, businessId, ...reportIds]
                  );
                }
              }

              await conn.commit();
              outcome =
                purchaseId === undefined ? "created" : "updated";
            }
          }
        }
      }
      }
    }

    if (outcome !== "created" && outcome !== "updated") {
      await conn.rollback();
    }
  } catch (error) {
    await conn.rollback().catch(() => {});
    console.error("Purchase draft save failed", error);
  } finally {
    conn.release();
  }

  if (outcome === "created" || outcome === "updated") {
    revalidatePath(PAGE);
    if (savedPurchaseId !== undefined) {
      revalidatePath(`${PAGE}/${savedPurchaseId}`);
    }
  }

  // Saved: open the purchase, where the goods are received when they arrive.
  if ((outcome === "created" || outcome === "updated") && savedPurchaseId !== undefined) {
    redirect(`${PAGE}/${savedPurchaseId}?result=draft-saved`);
  }
  go(outcome, savedPurchaseId);
}


/**
 * Edit a purchase whose goods have already been received (like QuickBooks): the quantities and costs,
 * the supplier, the supplier's bill number, the bill date and the remarks can change. The receiving place stays.
 * The supplier can change only while nothing has been paid on the bill, because a payment belongs to the supplier it was made to.
 * The old journal entry is reversed automatically, stock is corrected with new stock records (the old ones stay
 * in the history), and the purchase is posted again with the new values.
 */
/** Unit cost and total a received line went into stock at (without any input credit). */
function oldCost(l: RowDataPacket): [string, string] {
  const credit = BigInt(String(l.credit_paise ?? 0));
  if (credit === 0n) return [String(l.unit_cost), String(l.line_amount)];
  const net = toPaise(String(l.line_amount)) - credit;
  return [unitCost4(net, BigInt(Math.round(Number(l.quantity) * 1000))), `${net / 100n}.${String(net % 100n).padStart(2, "0")}`];
}

/** Save the GST typed from the supplier's bill and work out the GST on its lines. */
async function savePurchaseGst(conn: PoolConnection, businessId: number, purchaseId: number, billTax: bigint | null): Promise<void> {
  await conn
    .execute(`UPDATE acct_purchase_headers SET bill_tax_total = ? WHERE id = ? AND legal_business_id = ?`, [
      billTax === null ? null : `${billTax / 100n}.${String(billTax % 100n).padStart(2, "0")}`,
      purchaseId,
      businessId,
    ])
    .catch((e) => {
      if (!isMissingColumn(e)) throw e;
    });
  await applyPurchaseGst(conn, businessId, purchaseId);
}

export async function editReceivedPurchaseAction(form: FormData): Promise<void> {
  const user = await requireAccess("purchases");
  const DIVISION_ID = await getActiveDivisionId(user);
  const businessId = user.legal_business_id;

  const purchaseId = positiveId(field(form, "purchase_id"));
  const supplierId = positiveId(field(form, "supplier_id"));
  const locationId = positiveId(field(form, "location_id"));
  const invoiceNo = field(form, "supplier_invoice_no");
  const invoiceDate = field(form, "invoice_date");
  const remarks = field(form, "remarks");
  const lines = parseLines(form);
  const billTaxText = field(form, "bill_tax_total");
  const billTax = billTaxText === "" ? null : parseRupees(billTaxText);
  if (billTaxText !== "" && (billTax === null || billTax < 0n)) go("invalid", purchaseId ?? undefined);

  if (
    purchaseId === null || supplierId === null || locationId === null || !validDate(invoiceDate) ||
    invoiceNo.length > 100 || remarks.length > 500 || lines === null
  ) {
    go("invalid", purchaseId ?? undefined);
  }

  const conn = await db.getConnection();
  let outcome = "failed";

  try {
    await conn.beginTransaction();
    await conn.execute<RowDataPacket[]>(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);

    const [heads] = await conn.execute<RowDataPacket[]>(
      `SELECT id, purchase_no, supplier_id, receiving_location_id,
              DATE_FORMAT(received_date, '%Y-%m-%d') AS received_date
         FROM acct_purchase_headers
        WHERE id = ? AND legal_business_id = ? AND division_id = ? AND status = 'POSTED' FOR UPDATE`,
      [purchaseId, businessId, DIVISION_ID]
    );
    const head = heads[0];

    if (!head) {
      outcome = "not-editable";
    } else if (Number(head.receiving_location_id) !== locationId) {
      outcome = "supplier-locked";
    } else if (String(head.received_date) < invoiceDate) {
      outcome = "date-after-receipt";
    } else {
      const [returned] = await conn.execute<RowDataPacket[]>(
        `SELECT id FROM acct_supplier_returns
          WHERE legal_business_id = ? AND purchase_id = ? AND status = 'POSTED' LIMIT 1 FOR UPDATE`,
        [businessId, purchaseId]
      );
      const [oldLines] = await conn.execute<RowDataPacket[]>(
        `SELECT id, variant_id, CAST(quantity AS CHAR) AS quantity, CAST(unit_cost AS CHAR) AS unit_cost,
                CAST(line_amount AS CHAR) AS line_amount,
                CASE WHEN itc_eligible = 1 THEN ROUND((cgst_amount + sgst_amount + igst_amount) * 100) ELSE 0 END AS credit_paise
           FROM acct_purchase_lines WHERE purchase_id = ? AND legal_business_id = ? AND division_id = ?
          ORDER BY line_no FOR UPDATE`,
        [purchaseId, businessId, DIVISION_ID]
      );
      const newTotal = lines.reduce((sum, l) => sum + decimalScaled(l.lineAmount, 2, 16)!, 0n);
      const [paid] = await conn.execute<RowDataPacket[]>(
        `SELECT COALESCE(SUM(ROUND(amount * 100)), 0) AS paise FROM acct_purchase_payments
          WHERE legal_business_id = ? AND purchase_id = ? AND status = 'VERIFIED' FOR UPDATE`,
        [businessId, purchaseId]
      );

      const supplierChanged = Number(head.supplier_id) !== supplierId;
      let newSupplierOk = true;
      if (supplierChanged) {
        const [sup] = await conn.execute<RowDataPacket[]>(
          `SELECT id FROM acct_suppliers WHERE legal_business_id = ? AND id = ?`, [businessId, supplierId]);
        newSupplierOk = sup.length === 1;
      }
      const [anyPayment] = supplierChanged
        ? await conn.execute<RowDataPacket[]>(
            `SELECT id FROM acct_purchase_payments WHERE legal_business_id = ? AND purchase_id = ? AND status <> 'VOID' LIMIT 1`,
            [businessId, purchaseId])
        : [[] as RowDataPacket[]];

      if (!newSupplierOk) {
        outcome = "invalid";
      } else if (supplierChanged && anyPayment.length > 0) {
        outcome = "supplier-has-payments";
      } else if (returned.length > 0) {
        outcome = "has-return";
      } else if (BigInt(String(paid[0].paise)) > newTotal) {
        outcome = "payments-exceed";
      } else {
        // Enough stock left? What is on the shelf now, less what this purchase brought in, plus the new quantity.
        const oldByVariant = new Map<number, bigint>();
        for (const l of oldLines) {
          oldByVariant.set(Number(l.variant_id), (oldByVariant.get(Number(l.variant_id)) ?? 0n) + decimalScaled(String(l.quantity), 3, 11)!);
        }
        const newByVariant = new Map<number, bigint>();
        for (const l of lines) newByVariant.set(l.variantId, decimalScaled(l.quantity, 3, 11)!);

        const [variants] = await conn.execute<RowDataPacket[]>(
          `SELECT v.id, v.unit_of_measure FROM acct_product_variants v
             JOIN acct_products p ON p.id = v.product_id AND p.legal_business_id = v.legal_business_id AND p.division_id = v.division_id
            WHERE v.legal_business_id = ? AND v.division_id = ? AND v.id IN (${lines.map(() => "?").join(", ")})
              AND v.status = 'ACTIVE' AND p.status = 'ACTIVE'`,
          [businessId, DIVISION_ID, ...lines.map((l) => l.variantId)]
        );
        const unitOf = new Map(variants.map((v) => [Number(v.id), String(v.unit_of_measure)]));
        const variantsOk = lines.every((l) => {
          const u = unitOf.get(l.variantId);
          return u !== undefined && (!["PCS", "SET"].includes(u) || l.quantity.endsWith(".000"));
        });

        let short = false;
        const affected = new Set([...oldByVariant.keys(), ...newByVariant.keys()]);
        for (const variantId of affected) {
          const [onHand] = await conn.execute<RowDataPacket[]>(
            `SELECT CAST(COALESCE(SUM(quantity_change), 0) AS CHAR) AS qty FROM acct_stock_movements
              WHERE legal_business_id = ? AND division_id = ? AND location_id = ? AND variant_id = ? FOR UPDATE`,
            [businessId, DIVISION_ID, locationId, variantId]
          );
          const text = String(onHand[0].qty);
          const now = text.startsWith("-") ? -(decimalScaled(text.slice(1), 3, 11) ?? 0n) : decimalScaled(text, 3, 11) ?? 0n;
          if (now - (oldByVariant.get(variantId) ?? 0n) + (newByVariant.get(variantId) ?? 0n) < 0n) { short = true; break; }
        }

        if (!variantsOk) {
          outcome = "variant-invalid";
        } else if (short) {
          outcome = "stock-sold";
        } else {
          let duplicate = false;
          if (invoiceNo) {
            const [clash] = await conn.execute<RowDataPacket[]>(
              `SELECT id FROM acct_purchase_headers
                WHERE legal_business_id = ? AND supplier_id = ? AND supplier_invoice_no = ? AND id <> ? LIMIT 1`,
              [businessId, supplierId, invoiceNo, purchaseId]
            );
            duplicate = clash.length > 0;
          }

          if (duplicate) {
            outcome = "duplicate-invoice";
          } else {
            const undone = await autoReverseForEdit(conn, {
              businessId, userId: user.id, sourceType: "PURCHASE_RECEIPT", sourceId: purchaseId,
              reason: `Edited: purchase ${head.purchase_no}`,
            });

            if (!undone.ok) {
              outcome = undone.reason === "period-closed" ? "period-closed" : "failed";
            } else {
              const received = String(head.received_date);
              // Take the old quantities out of stock, at the cost they came in at.
              for (const l of oldLines) {
                await conn.execute(
                  `INSERT INTO acct_stock_movements
                     (legal_business_id, division_id, location_id, variant_id, movement_date, movement_type,
                      source_type, source_id, source_line_id, quantity_change, unit_cost, total_cost, remarks, created_by)
                   VALUES (?, ?, ?, ?, ?, 'PURCHASE_RETURN', 'PURCHASE_EDIT', ?, ?, ?, ?, ?, 'Purchase edited: old quantity taken out', ?)`,
                  [businessId, DIVISION_ID, locationId, l.variant_id, received, purchaseId, l.id,
                   "-" + String(l.quantity), ...oldCost(l), user.id]
                );
              }

              await conn.execute(
                `UPDATE acct_purchase_headers SET supplier_id = ?, supplier_invoice_no = ?, invoice_date = ?, remarks = ?
                  WHERE id = ? AND legal_business_id = ? AND division_id = ? AND status = 'POSTED'`,
                [supplierId, invoiceNo || null, invoiceDate, remarks || null, purchaseId, businessId, DIVISION_ID]
              );
              await conn.execute(
                `DELETE FROM acct_purchase_lines WHERE purchase_id = ? AND legal_business_id = ? AND division_id = ?`,
                [purchaseId, businessId, DIVISION_ID]
              );

              const insertedIds: number[] = [];
              for (const [index, l] of lines.entries()) {
                const [inserted] = await conn.execute<ResultSetHeader>(
                  `INSERT INTO acct_purchase_lines
                     (legal_business_id, division_id, purchase_id, line_no, variant_id, quantity, unit_cost, line_amount)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                  [businessId, DIVISION_ID, purchaseId, index + 1, l.variantId, l.quantity, l.unitCost, l.lineAmount]
                );
                await saveLot(conn, inserted.insertId, l.lot);
                insertedIds.push(inserted.insertId);
              }
              await saveBuyingPrices(conn, businessId, user.id, lines);
              // GST on the changed bill, then the new quantities go into stock without the input credit.
              await savePurchaseGst(conn, businessId, purchaseId, billTax);
              const credits = await purchaseLineCredits(conn, businessId, insertedIds);
              for (const [index, l] of lines.entries()) {
                const lineId = insertedIds[index];
                const c = credits.get(lineId);
                const net = c ? netCost(c.amount, c.credit) : toPaise(l.lineAmount);
                const qtyMilli = BigInt(Math.round(Number(l.quantity) * 1000));
                const hasCredit = !!c && net !== c.amount;
                await conn.execute(
                  `INSERT INTO acct_stock_movements
                     (legal_business_id, division_id, location_id, variant_id, movement_date, movement_type,
                      source_type, source_id, source_line_id, quantity_change, unit_cost, total_cost, remarks, created_by)
                   VALUES (?, ?, ?, ?, ?, 'PURCHASE_RECEIPT', 'PURCHASE_EDIT', ?, ?, ?, ?, ?, 'Purchase edited: new quantity', ?)`,
                  [businessId, DIVISION_ID, locationId, l.variantId, received, purchaseId, lineId,
                   l.quantity, hasCredit ? unitCost4(net, qtyMilli) : l.unitCost, hasCredit ? `${net / 100n}.${String(net % 100n).padStart(2, "0")}` : l.lineAmount, user.id]
                );
              }

              await conn.execute(
                `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
                 VALUES (?, ?, 'PURCHASE_EDITED', 'PURCHASE', ?, ?)`,
                [businessId, user.id, purchaseId, JSON.stringify({
                  purchase_no: head.purchase_no,
                  previous_supplier_id: Number(head.supplier_id),
                  new_supplier_id: supplierId,
                  previous_lines: oldLines.map((l) => ({ variant_id: Number(l.variant_id), quantity: String(l.quantity), unit_cost: String(l.unit_cost) })),
                  updated_lines: lines.map((l) => ({ variant_id: l.variantId, quantity: l.quantity, unit_cost: l.unitCost })),
                  new_total: scaledString(newTotal, 2),
                })]
              );

              await refreshOrderForPurchase(conn, businessId, purchaseId);
              await conn.commit();
              outcome = "edited";
            }
          }
        }
      }
    }

    if (outcome !== "edited") await conn.rollback();
  } catch (error) {
    await conn.rollback().catch(() => {});
    console.error("Received purchase edit failed", error);
    outcome = "failed";
  } finally {
    conn.release();
  }

  if (outcome === "edited") {
    revalidatePath(PAGE);
    revalidatePath(`${PAGE}/${purchaseId}`);
    revalidatePath("/accounting/stock");
    redirect(`${PAGE}/${purchaseId}?result=edited`);
  }
  redirect(`${PAGE}?result=${outcome}&edit=${purchaseId}`);
}
