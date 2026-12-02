
import { salesStaff } from "@/lib/sold-by";
import { defaultSoldBy } from "@/lib/sold-by-rules";
import ThermalPrintButton from "@/components/print/ThermalPrintButton";
import { receiptFor } from "@/lib/receipt-data";
import { receiptSteps } from "@/lib/escpos";
import Link from "next/link";
import { canAccess, canGiveBillDiscount } from "@/lib/access";
import { customerBalances } from "@/lib/customer-balance";
import { loadPriceOverrides } from "@/lib/selling-price-data";
import { loadQtyRule, loadOwnTierPrices, tiersFor } from "@/lib/qty-price-data";
import { divisionSql } from "@/lib/scope";
import { Suspense } from "react";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { normalizePhone as normalizeIndianPhone } from "@/lib/customer-phone";
import { bestOffer } from "@/lib/offer-math";
import { loadOffers } from "@/lib/shop";
import ShareBillButton from "@/components/ShareBillButton";
import { autoSendSettings } from "@/lib/wa-auto";
import { lastAutoSend } from "@/lib/bill-send";
import { Notice } from "@/components/ui";
import { normalizePhone as normalizeWaPhone } from "@/lib/whatsapp/core";
import { GST_STATES } from "@/lib/gst";
import { loadGstConfig, schemeOn } from "@/lib/gst/data";
import SalesBillingForm from
  "@/components/accounting/SalesBillingForm";

type Props = {
  searchParams: Promise<{
    result?: string;
    id?: string;
    view?: string;
    edit?: string;
    from_report?: string;
    from_approval?: string;
    from_online?: string;
    from_exchange?: string;
    estimate?: string;
  }>;
};

interface PaymentBankRow extends RowDataPacket {
  id: number;
  ownership_type: string;
  account_label: string;
  bank_name: string;
  account_number_last4: string;
}

interface PaymentCashRow extends RowDataPacket {
  id: number;
  cash_code: string;
  cash_name: string;
}

const messages: Record<string, string> = {
  created: "Invoice saved successfully.",
  updated: "Invoice and stock quantities updated successfully.",
  invalid: "Check the invoice details.",
  "reload-form": "This page was open too long to save safely. Refresh the page and enter the bill again.",
  "invalid-edit": "The invoice edit details are invalid.",
  "not-editable": "Only draft or posted invoices can be edited.",
  "period-closed":
    "That month is already closed, so this invoice cannot be edited. Use Returns, Refunds and Damaged Stock to correct it.",
  "insufficient-stock":
    "The corrected quantities exceed available branch stock.",
  "valuation-invalid":
    "Inventory valuation is inconsistent; the invoice was not changed.",
  "payments-exceed-total":
    "The new total is less than the money already received, and the bill has no customer to keep the extra as credit. Add the customer's mobile number to the bill, or remove or change a payment on the bill first.",
  "invalid-lines": "Select at least one unique SKU.",
  "invalid-amount": "Check prices, discounts and payments.",
  "invalid-branch": "A unique active retail location is required.",
  "invalid-payment-account":
    "Select an active, eligible bank or cash account.",
  "invalid-product": "One or more products are unavailable.",
  "invalid-phone": "Enter a 10 digit mobile number, or leave it empty for a walk-in customer.",
  "invalid-gstin": "The customer's GSTIN looks wrong. It has 15 characters, like 36ABCDE1234F1Z5. Leave it empty for an ordinary customer.",
  "approval-gone":
    "Some of the items taken on approval were already dealt with. Open Items on approval and check them.",
  "approval-mismatch":
    "The bill must include every item the customer is keeping. Nothing was saved.",
  "exchange-gone": "The exchange credit could not be found. Nothing was saved.",
  "serial-invalid": "A piece code was wrong or that piece is already sold. Pick a code from the list of pieces in stock and save again.",
  "sold-by-missing": "Choose who sold it (Sold by: the owner or a staff member) and save again.",
  "rewards-invalid": "The points or coupon could not be used any more (already used, not enough points, or the discount was removed). Check them and save again.",
  "invalid-payment": "A payment on the screen was not filled in properly (method, account and amount). Nothing was changed.",
  "payment-invalid": "A payment could not be found any more (someone may have changed it). Nothing was changed.",
  "payment-not-correctable": "Only cash, UPI, card and bank payments can be changed here. Nothing was changed.",
  "payment-invalid-account": "Choose which account the money went into for every payment. Nothing was changed.",
  "payment-invalid-date": "A payment date is before the bill date or in the future. Nothing was changed.",
  "payment-period-closed": "A payment is in a closed month, so it cannot be changed. Nothing was changed.",
  "payment-failed": "A payment could not be changed. Nothing was changed.",
  "has-returns": "This bill has items returned on it, so its items cannot be changed (the return would no longer match). Record another return for items coming back, or take a payment on the bill.",
  "credit-limit": "This sale would take the customer over their credit limit. Collect some payment, or raise the limit on the customer's page.",
  failed: "Unable to save invoice. Check server logs.",
};

async function SalesContent({ searchParams }: Props) {
  const user = await requireAccess("sales");
  const { result, id, view, edit, from_report, from_approval, from_online, from_exchange, estimate } = await searchParams;
  const businessId = user.legal_business_id;
  const scopeB = divisionSql(user, "b.division_id");
  const scopeL = divisionSql(user, "l.division_id");
  const scopeT = divisionSql(user, "t.division_id");
  const scopeS = divisionSql(user, "s.division_id");

  const [branches] = await db.execute<RowDataPacket[]>(
    `SELECT
       b.id,
       b.branch_name AS name
     FROM acct_branches b
     JOIN acct_inventory_locations l
       ON l.legal_business_id = b.legal_business_id
      AND l.division_id = b.division_id
      AND l.branch_id = b.id
      AND l.location_type = 'RETAIL'
      AND l.status = 'ACTIVE'
     WHERE b.legal_business_id = ?
       AND b.status = 'ACTIVE'${scopeB.sql}
     GROUP BY b.id, b.branch_name
     HAVING COUNT(l.id) = 1
     ORDER BY b.branch_name`,
    [businessId, ...scopeB.params]
  );

  const [products] = await db.execute<RowDataPacket[]>(
    `SELECT
       v.id,
       p.id AS product_id,
       p.fabric AS fabric,
       l.branch_id AS branchId,
       p.product_name AS name,
       v.sku,
       v.barcode,
       v.unit_of_measure AS unit,
       v.status AS variant_status,
       p.status AS product_status,
       COALESCE(SUM(m.quantity_change), 0)
         AS available
     FROM acct_inventory_locations l
     JOIN acct_product_variants v
       ON v.legal_business_id = l.legal_business_id
      AND v.division_id = l.division_id
     JOIN acct_products p
       ON p.legal_business_id = v.legal_business_id
      AND p.division_id = v.division_id
      AND p.id = v.product_id
     LEFT JOIN acct_stock_movements m
       ON m.legal_business_id = l.legal_business_id
      AND m.division_id = l.division_id
      AND m.location_id = l.id
      AND m.variant_id = v.id
     WHERE l.legal_business_id = ?
       AND l.location_type = 'RETAIL'
       AND l.status = 'ACTIVE'${scopeL.sql}
     GROUP BY
       l.id, l.branch_id, v.id, p.id, p.fabric,
       p.product_name, v.sku, v.barcode, v.unit_of_measure,
       v.status, p.status
     ORDER BY p.product_name, v.sku`,
    [businessId, ...scopeL.params]
  );

  const [priceRows] = await db.execute<RowDataPacket[]>(
    `SELECT
       dst.branch_id AS branchId,
       tl.variant_id,
       tl.min_selling_price,
       tl.suggested_selling_price
     FROM acct_stock_transfer_lines tl
     JOIN acct_stock_transfers t
       ON t.legal_business_id = tl.legal_business_id
      AND t.division_id = tl.division_id
      AND t.id = tl.transfer_id
     JOIN acct_inventory_locations dst
       ON dst.legal_business_id = t.legal_business_id
      AND dst.division_id = t.division_id
      AND dst.id = t.to_location_id
     WHERE t.legal_business_id = ?
       AND t.status = 'RECEIVED'${scopeT.sql}
     ORDER BY t.received_at DESC, t.id DESC`,
    [businessId, ...scopeT.params]
  );

  const [bankRows] = await db.execute<PaymentBankRow[]>(
    `SELECT
       id,
       bank_name,
       account_label,
       account_number_last4,
       ownership_type
     FROM acct_bank_accounts
     WHERE legal_business_id = ?
       AND ownership_type IN ('BUSINESS', 'INVESTOR')
       AND status = 'ACTIVE'
       AND verification_status = 'VERIFIED'
       AND can_receive = 1
     ORDER BY ownership_type, bank_name, id`,
    [businessId]
  );

  const [cashRows] = await db.execute<PaymentCashRow[]>(
    `SELECT id, cash_name, cash_code
     FROM acct_cash_accounts
     WHERE legal_business_id = ?
       AND status = 'ACTIVE'
     ORDER BY cash_name, id`,
    [businessId]
  );

  const [customerRows] = await db.execute<RowDataPacket[]>(
    `SELECT c.id, c.full_name, c.phone, c.customer_type, c.address, c.city, ROUND(c.credit_limit * 100) AS limit_paise
       FROM acct_customers c
      WHERE c.legal_business_id = ? AND c.status = 'ACTIVE' AND c.phone IS NOT NULL
      ORDER BY c.id DESC
      LIMIT 500`,
    [businessId]
  );
  // Same one figure as the customer page: above zero they owe us, below zero we owe them.
  const balances = await customerBalances(db, businessId, {
    customerIds: customerRows.map((c) => Number(c.id)),
    includeSupplier: canAccess(user, "both_sides"),
  });
  const customerOptions = customerRows.map(c => ({
    name: String(c.full_name),
    phone: String(c.phone),
    type: c.customer_type === "WHOLESALE" ? ("WHOLESALE" as const) : ("RETAIL" as const),
    address: [c.address, c.city].filter(Boolean).join(", "),
    dues: Number(balances.get(Number(c.id))?.net ?? 0n) / 100,
    creditLimit: Number(c.limit_paise) / 100,
  }));

  const paymentAccounts = [
    ...bankRows.map(account => ({
      value: `BANK:${account.id}`,
      label:
        `${account.bank_name} — ${account.account_label} ` +
        `••••${account.account_number_last4}` +
        (account.ownership_type === "INVESTOR"
          ? " (Investor)"
          : ""),
    })),
    ...cashRows.map(account => ({
      value: `CASH:${account.id}`,
      label: `${account.cash_name} (${account.cash_code})`,
    })),
  ];

  const latestPrices = new Map<string, {
    minPrice: number | null;
    suggestedPrice: number | null;
  }>();

  for (const price of priceRows) {
    const key = `${price.branchId}-${price.variant_id}`;
    if (!latestPrices.has(key)) {
      latestPrices.set(key, {
        minPrice: price.min_selling_price === null
          ? null : Number(price.min_selling_price),
        suggestedPrice:
          price.suggested_selling_price === null
            ? null : Number(price.suggested_selling_price),
      });
    }
  }

  const storeOffers = await loadOffers(businessId).catch(() => []);
  const qtyRule = await loadQtyRule(businessId);
  const priceOverrides = await loadPriceOverrides(businessId);
  const ownTiers = await loadOwnTierPrices(businessId);
  const todayIst = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  // An offer can be limited to one branch or one division, so each item is checked at the branch it is sold from.
  const [branchRows] = await db.execute<RowDataPacket[]>(
    `SELECT id, division_id FROM acct_branches WHERE legal_business_id = ?`, [businessId]);
  const branchDivision = new Map<number, number>(branchRows.map(b => [Number(b.id), Number(b.division_id)]));

  // Lot names received for each item (migration 070 may not be run yet).
  const lotsByVariant = new Map<number, string[]>();
  try {
    const [lotRows] = await db.execute<RowDataPacket[]>(
      `SELECT pl.variant_id, pl.lot_no, MAX(pl.id) AS last_id
         FROM acct_purchase_lines pl JOIN acct_purchase_headers ph ON ph.id = pl.purchase_id AND ph.legal_business_id = pl.legal_business_id
        WHERE pl.legal_business_id = ? AND pl.lot_no IS NOT NULL AND pl.lot_no <> '' AND ph.status = 'POSTED'
        GROUP BY pl.variant_id, pl.lot_no ORDER BY last_id DESC LIMIT 2000`, [businessId]);
    for (const r of lotRows) {
      const k = Number(r.variant_id);
      const arr = lotsByVariant.get(k) ?? [];
      if (arr.length < 8) { arr.push(String(r.lot_no)); lotsByVariant.set(k, arr); }
    }
  } catch { /* no lot column yet */ }

  // Items tracked piece by piece: the codes of pieces in stock (migration 071 may not be run yet).
  const serialsByVariant = new Map<number, string[]>();
  try {
    const [tr] = await db.execute<RowDataPacket[]>(
      `SELECT id FROM acct_product_variants WHERE legal_business_id = ? AND track_serial = 1`, [businessId]);
    for (const r of tr) serialsByVariant.set(Number(r.id), []);
    if (tr.length > 0) {
      const [sr] = await db.execute<RowDataPacket[]>(
        `SELECT variant_id, serial_no FROM acct_serials WHERE legal_business_id = ? AND status = 'IN_STOCK' ORDER BY id LIMIT 3000`, [businessId]);
      for (const r of sr) serialsByVariant.get(Number(r.variant_id))?.push(String(r.serial_no));
    }
  } catch { /* piece tracking not set up yet */ }

  const billingProducts = products.map(p => {
    const stockPricing = latestPrices.get(`${p.branchId}-${p.id}`);
    const own = priceOverrides.get(Number(p.id));
    // Prices the owner typed himself win over the ones that came with the stock.
    const pricing = own
      ? { minPrice: own.min ?? stockPricing?.minPrice ?? null, suggestedPrice: own.suggested ?? stockPricing?.suggestedPrice ?? null }
      : stockPricing;
    const hit = pricing?.suggestedPrice != null
      ? bestOffer(storeOffers, "STORE", { productId: Number(p.product_id), fabric: p.fabric ? String(p.fabric) : null },
          BigInt(Math.round(pricing.suggestedPrice * 100)), todayIst,
          { branchId: Number(p.branchId), divisionId: branchDivision.get(Number(p.branchId)) ?? null })
      : null;

    return {
      id: Number(p.id),
      branchId: Number(p.branchId),
      name: String(p.name),
      sku: String(p.sku),
      barcode: p.barcode ? String(p.barcode) : null,
      unit: String(p.unit),
      available: Number(p.available),
      active:
        p.variant_status === "ACTIVE" &&
        p.product_status === "ACTIVE",
      minPrice: pricing?.minPrice ?? null,
      suggestedPrice: pricing?.suggestedPrice ?? null,
      offer: hit ? { name: hit.offer.name, offPerUnit: Number(hit.offPaise) / 100 } : null,
      tiers: tiersFor(pricing?.suggestedPrice ?? null, qtyRule, ownTiers.get(Number(p.id))),
      lots: lotsByVariant.get(Number(p.id)) ?? [],
      serials: serialsByVariant.get(Number(p.id)) ?? null,
    };
  });

  // A "sold" line a staff member reported on WhatsApp: start the bill from it.
  let prefill:
    | {
        reportId: number;
        branchId: number | null;
        lines: Array<{ variantId: number; quantity: string; price: string; discount?: string }>;
        onlineOrder?: { id: number; orderNo: string };
        exchange?: { returnId: number; returnNo: string; credit: string };
        shipping?: string;
        customerName?: string;
        customerPhone?: string;
        customerAddress?: string;
        approvalItemIds?: number[];
        approvalBack?: Array<{ variantId: number; quantity: number }>;
      }
    | undefined;

  // Items a customer took home to try and has decided to keep: start the bill from them.
  const approvalIds = String(from_approval ?? "")
    .split(",").map(v => Number(v.trim()))
    .filter(v => Number.isSafeInteger(v) && v > 0).slice(0, 100);
  if (approvalIds.length > 0) {
    const [kept] = await db.execute<RowDataPacket[]>(
      `SELECT i.id, i.variant_id, i.quantity, h.from_location_id, h.holding_location_id,
              c.full_name, c.phone, l.branch_id
         FROM acct_approval_items i
         JOIN acct_approval_handouts h ON h.id = i.handout_id AND h.legal_business_id = i.legal_business_id
         JOIN acct_customers c ON c.id = i.customer_id AND c.legal_business_id = i.legal_business_id
         LEFT JOIN acct_inventory_locations l ON l.id = h.from_location_id
        WHERE i.legal_business_id = ? AND i.status = 'OUT'
          AND i.id IN (${approvalIds.map(() => "?").join(",")})
        ORDER BY i.id`,
      [businessId, ...approvalIds]
    );
    if (kept.length > 0) {
      const branch = Number(kept[0].branch_id);
      const byVariant = new Map<number, number>();
      for (const k of kept) {
        byVariant.set(Number(k.variant_id), (byVariant.get(Number(k.variant_id)) ?? 0) + Number(k.quantity));
      }
      const branchId = branches.some(b => Number(b.id) === branch) ? branch : null;
      prefill = {
        reportId: 0,
        branchId,
        lines: [...byVariant].map(([variantId, quantity]) => ({
          variantId,
          quantity: String(quantity),
          price: String(latestPrices.get(`${branchId}-${variantId}`)?.suggestedPrice ?? ""),
        })),
        customerName: String(kept[0].full_name),
        customerPhone: kept[0].phone ? String(kept[0].phone) : "",
        approvalItemIds: kept.map(k => Number(k.id)),
        approvalBack: [...byVariant].map(([variantId, quantity]) => ({ variantId, quantity })),
      };
    }
  }
  // An order a customer placed on the website: start the bill from it.
  const onlineId = Number(from_online);
  if (!prefill && Number.isSafeInteger(onlineId) && onlineId > 0) {
    const [ord] = await db.execute<RowDataPacket[]>(
      `SELECT id, order_no, customer_name, phone, shipping_charge, address_line, city, state_region, postal_code FROM acct_online_orders
        WHERE id = ? AND legal_business_id = ? AND status IN ('REQUESTED','CONFIRMED') AND sale_id IS NULL`,
      [onlineId, businessId]
    );
    if (ord[0]) {
      const [ol] = await db.execute<RowDataPacket[]>(
        `SELECT variant_id, quantity, unit_price, list_price FROM acct_online_order_lines WHERE order_id = ? ORDER BY id`,
        [onlineId]
      );
      const phone10 = normalizeIndianPhone(String(ord[0].phone));
      prefill = {
        reportId: 0,
        branchId: null,
        onlineOrder: { id: Number(ord[0].id), orderNo: String(ord[0].order_no) },
        shipping: String(Number(ord[0].shipping_charge ?? 0)),
        lines: ol.map(l => {
          const unit = Number(l.unit_price);
          const list = l.list_price === null ? unit : Number(l.list_price);
          const qty = Number(l.quantity);
          return {
            variantId: Number(l.variant_id),
            quantity: String(qty),
            price: String(list),
            discount: list > unit ? ((list - unit) * qty).toFixed(2) : "0",
          };
        }),
        customerName: String(ord[0].customer_name),
        customerPhone: phone10 ?? "",
        customerAddress: [ord[0].address_line, ord[0].city, ord[0].state_region, ord[0].postal_code].filter(Boolean).join(", "),
      };
    }
  }
  // An exchange: the customer just returned items; their value is credited to this new bill.
  const exchangeId = Number(from_exchange);
  if (!prefill && Number.isSafeInteger(exchangeId) && exchangeId > 0) {
    const [ex] = await db.execute<RowDataPacket[]>(
      `SELECT r.id, r.return_no, r.branch_id, r.refund_value, s.customer_name, s.customer_phone,
              COALESCE((SELECT SUM(f.amount) FROM acct_sales_refunds f WHERE f.return_id = r.id AND f.status = 'RECORDED'), 0) AS refunded,
              COALESCE((SELECT SUM(p.amount) FROM acct_sales_payments p WHERE p.exchange_return_id = r.id AND p.status = 'RECORDED'), 0) AS used
         FROM acct_sales_returns r JOIN acct_sales_headers s ON s.id = r.sale_id AND s.legal_business_id = r.legal_business_id
        WHERE r.id = ? AND r.legal_business_id = ? AND r.status = 'POSTED'`,
      [exchangeId, businessId]
    );
    if (ex[0]) {
      const credit = Number(ex[0].refund_value) - Number(ex[0].refunded) - Number(ex[0].used);
      if (credit > 0.004) {
        const exBranch = Number(ex[0].branch_id);
        prefill = {
          reportId: 0,
          branchId: branches.some(b => Number(b.id) === exBranch) ? exBranch : null,
          lines: [],
          exchange: { returnId: Number(ex[0].id), returnNo: String(ex[0].return_no), credit: credit.toFixed(2) },
          customerName: ex[0].customer_name ? String(ex[0].customer_name) : "",
          customerPhone: ex[0].customer_phone ? String(ex[0].customer_phone) : "",
        };
      }
    }
  }
  const reportId = Number(from_report);
  if (!prefill && Number.isSafeInteger(reportId) && reportId > 0) {
    const [reports] = await db.execute<RowDataPacket[]>(
      `SELECT d.id, d.variant_id, d.quantity, d.price, l.branch_id
         FROM acct_stock_drafts d
         LEFT JOIN acct_inventory_locations l ON l.id = d.location_id
        WHERE d.id = ? AND d.legal_business_id = ? AND d.action = 'SOLD'
          AND d.status IN ('PENDING', 'DONE') AND d.variant_id IS NOT NULL`,
      [reportId, businessId]
    );
    const r = reports[0];
    if (r) {
      const branch = Number(r.branch_id);
      prefill = {
        reportId: Number(r.id),
        branchId: branches.some(b => Number(b.id) === branch) ? branch : null,
        lines: [{
          variantId: Number(r.variant_id),
          quantity: String(Number(r.quantity)),
          price: r.price === null ? "" : String(Number(r.price)),
        }],
      };
    }
  }

  const createdId = result === "created" ? Number(id) : 0;
  const [createdRows] = Number.isSafeInteger(createdId) && createdId > 0
    ? await db.execute<RowDataPacket[]>(
        `SELECT id, invoice_no, status, customer_phone, is_estimate, estimate_no FROM acct_sales_headers WHERE legal_business_id = ? AND id = ?`,
        [businessId, createdId]
      )
    : [[] as RowDataPacket[]];
  const createdSale = createdRows[0];
  const createdReceipt = createdSale ? await receiptFor(businessId, Number(createdSale.id), user.id).catch(() => null) : null;
  const autoSend = (await autoSendSettings(businessId)).on;
  // Bills go out on WhatsApp by themselves when saved (customers who agreed); show how that went.
  let autoStatus: { ok: boolean; reason: string } | null = null;
  let customerAgreed = false;
  if (result === "created" && createdSale?.status === "POSTED" && autoSend) {
    autoStatus = await lastAutoSend(businessId, Number(createdSale.id));
    const [agreed] = await db.execute<RowDataPacket[]>(
      `SELECT c.whatsapp_opt_in FROM acct_sales_headers s JOIN acct_customers c ON c.id = s.customer_id AND c.legal_business_id = s.legal_business_id WHERE s.legal_business_id = ? AND s.id = ?`,
      [businessId, Number(createdSale.id)]
    );
    customerAgreed = Number(agreed[0]?.whatsapp_opt_in ?? 0) === 1;
  }
  // Exchange bill: is the customer still owed something from the returned items?
  const [owedRows] = createdSale
    ? await db.execute<RowDataPacket[]>(
        `SELECT r.id, r.return_no,
                r.refund_value - COALESCE((SELECT SUM(f.amount) FROM acct_sales_refunds f WHERE f.return_id = r.id AND f.status = 'RECORDED'), 0)
                               - COALESCE((SELECT SUM(p.amount) FROM acct_sales_payments p WHERE p.exchange_return_id = r.id AND p.status = 'RECORDED'), 0) AS owed
           FROM acct_sales_returns r
          WHERE r.legal_business_id = ? AND r.id IN (SELECT exchange_return_id FROM acct_sales_payments WHERE sale_id = ? AND exchange_return_id IS NOT NULL)`,
        [businessId, createdId]
      )
    : [[] as RowDataPacket[]];
  const stillOwed = owedRows[0] && Number(owedRows[0].owed) > 0.004 ? owedRows[0] : null;

  const selectedInvoiceId = Number(edit ?? view);
  // A bill with returns on it cannot have its items changed (the return lines point at them).
  const [returnsOnSelected] = edit && Number.isSafeInteger(Number(edit)) && Number(edit) > 0
    ? await db.execute<RowDataPacket[]>(
        `SELECT id FROM acct_sales_returns WHERE legal_business_id = ? AND sale_id = ? AND status = 'POSTED' LIMIT 1`,
        [businessId, Number(edit)]
      ).catch(() => [[] as RowDataPacket[]])
    : [[] as RowDataPacket[]];
  const editBlockedByReturns = returnsOnSelected.length > 0;
  const hasSelectedInvoice =
    Number.isSafeInteger(selectedInvoiceId) &&
    selectedInvoiceId > 0;
  const [selectedInvoices] = hasSelectedInvoice
    ? await db.execute<RowDataPacket[]>(
        `SELECT
           s.id,
           s.invoice_no,
           DATE_FORMAT(s.invoice_date, '%Y-%m-%d')
             AS invoice_date,
           s.branch_id,
           s.location_id,
           s.customer_name,
           s.customer_phone,
           s.customer_address,
           s.is_estimate,
           s.estimate_no,
           s.status,
           s.subtotal,
           s.discount_amount,
           s.grand_total,
           s.shipping_charge,
           s.remarks,
           b.branch_name
         FROM acct_sales_headers s
         JOIN acct_branches b
           ON b.legal_business_id = s.legal_business_id
          AND b.division_id = s.division_id
          AND b.id = s.branch_id
         WHERE s.legal_business_id = ?
           AND s.id = ?${scopeS.sql}
         LIMIT 1`,
        [businessId, selectedInvoiceId, ...scopeS.params]
      )
    : [[] as RowDataPacket[]];
  const selectedInvoice = selectedInvoices[0];
  // Who sold the bill being changed, and who can be chosen ("Sold by").
  let selectedSoldBy = "OWNER";
  if (selectedInvoice) {
    const [sb] = await db.execute<RowDataPacket[]>(`SELECT sold_by_kind, sold_by_employee_id FROM acct_sales_headers WHERE legal_business_id = ? AND id = ?`, [businessId, selectedInvoiceId]).catch(() => [[] as RowDataPacket[]]);
    if (sb[0]?.sold_by_kind === "STAFF" && sb[0].sold_by_employee_id) selectedSoldBy = `E:${sb[0].sold_by_employee_id}`;
  }
  const staffForBills = await salesStaff(businessId);
  const ownStaff = staffForBills.find((st) => st.userId === user.id) ?? null;
  const soldByStart = defaultSoldBy(user.role, ownStaff?.id ?? null, staffForBills.map((st) => st.id));
  const staffOptions = staffForBills.map(({ id, name, branchId }) => ({ id, name, branchId }));
  let selectedGst: { buyerGstin: string; placeOfSupply: string } = { buyerGstin: "", placeOfSupply: "" };
  if (selectedInvoice) {
    try {
      const [g] = await db.execute<RowDataPacket[]>(
        `SELECT buyer_gstin, place_of_supply FROM acct_sales_headers WHERE legal_business_id = ? AND id = ?`, [businessId, selectedInvoiceId]);
      selectedGst = { buyerGstin: String(g[0]?.buyer_gstin ?? ""), placeOfSupply: String(g[0]?.place_of_supply ?? "") };
    } catch {
      // migration 090 not run yet
    }
  }
  const savedLots = new Map<number, string>();
  if (selectedInvoice) {
    try {
      const [lr] = await db.execute<RowDataPacket[]>(
        `SELECT variant_id, lot_no FROM acct_sales_lines WHERE legal_business_id = ? AND sale_id = ? AND lot_no IS NOT NULL`, [businessId, selectedInvoiceId]);
      for (const r of lr) savedLots.set(Number(r.variant_id), String(r.lot_no));
    } catch { /* no lot column yet */ }
  }
  const [selectedLines] = selectedInvoice
    ? await db.execute<RowDataPacket[]>(
        `SELECT
           sl.variant_id,
           sl.quantity,
           sl.unit_price,
           sl.discount_amount,
           sl.line_total,
           sl.price_override_reason,
           v.sku,
           v.unit_of_measure,
           p.product_name
         FROM acct_sales_lines sl
         JOIN acct_product_variants v
           ON v.legal_business_id = sl.legal_business_id
          AND v.division_id = sl.division_id
          AND v.id = sl.variant_id
         JOIN acct_products p
           ON p.legal_business_id = v.legal_business_id
          AND p.division_id = v.division_id
          AND p.id = v.product_id
         WHERE sl.legal_business_id = ?
           AND sl.sale_id = ?
         ORDER BY sl.id`,
        [businessId, selectedInvoiceId]
      )
    : [[] as RowDataPacket[]];
  const [selectedPayments] = selectedInvoice
    ? await db.execute<RowDataPacket[]>(
        `SELECT
           DATE_FORMAT(payment_date, '%Y-%m-%d')
             AS payment_date,
           payment_method, amount,
                payment_reference
         FROM acct_sales_payments
         WHERE legal_business_id = ?
           AND sale_id = ?
           AND status = 'RECORDED'
         ORDER BY id`,
        [businessId, selectedInvoiceId]
      )
    : [[] as RowDataPacket[]];
  const [selectedCollection] = selectedInvoice
    ? await db.execute<RowDataPacket[]>(
        `SELECT COALESCE(SUM(amount), 0) AS collected
         FROM acct_sales_payments
         WHERE legal_business_id = ?
           AND sale_id = ?
           AND status = 'RECORDED'`,
        [businessId, selectedInvoiceId]
      )
    : [[] as RowDataPacket[]];

  // Each payment already taken, so it can be changed or removed on the edit screen.
  const [paymentsToEdit] = selectedInvoice
    ? await db.execute<RowDataPacket[]>(
        `SELECT id, payment_method, ROUND(amount * 100) AS paise, DATE_FORMAT(payment_date, '%Y-%m-%d') AS d,
                payment_reference, bank_account_id, cash_account_id
           FROM acct_sales_payments
          WHERE legal_business_id = ? AND sale_id = ? AND status = 'RECORDED'
          ORDER BY id`,
        [businessId, selectedInvoiceId]
      )
    : [[] as RowDataPacket[]];

  const [sales] = await db.execute<RowDataPacket[]>(
    `SELECT
       s.id,
       s.invoice_no,
       DATE_FORMAT(s.invoice_date, '%Y-%m-%d')
         AS invoice_date,
       s.customer_name,
       s.customer_phone,
       s.grand_total,
       s.status,
       s.is_estimate,
       b.branch_name,
       COALESCE(SUM(
         CASE WHEN pay.status = 'RECORDED'
           THEN pay.amount ELSE 0 END
       ), 0) AS collected
     FROM acct_sales_headers s
     JOIN acct_branches b
       ON b.legal_business_id = s.legal_business_id
      AND b.division_id = s.division_id
      AND b.id = s.branch_id
     LEFT JOIN acct_sales_payments pay
       ON pay.legal_business_id = s.legal_business_id
      AND pay.division_id = s.division_id
      AND pay.sale_id = s.id
     WHERE s.legal_business_id = ?${scopeS.sql}
     GROUP BY
       s.id, s.invoice_no, s.invoice_date,
       s.customer_name, s.customer_phone,
       s.grand_total, s.status, s.is_estimate, b.branch_name
     ORDER BY s.id DESC
     LIMIT 30`,
    [businessId, ...scopeS.params]
  );

  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const gstCfg = await loadGstConfig(db, businessId);
  const gstForm = schemeOn(gstCfg, today) === "REGULAR"
    ? { homeState: gstCfg.stateCode, states: GST_STATES.map((st) => ({ code: st.code, name: st.name })) }
    : undefined;

  return (
    <main style={{
      padding: 24,
      maxWidth: 1300,
      margin: "0 auto",
    }}>
      <h1>Sales and Billing</h1>

      <nav style={{
        display: "flex",
        gap: 18,
        marginBottom: 22,
        flexWrap: "wrap",
      }}>
        {/* A full page load on purpose: it clears the billing form. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a className="btn-link btn-link-primary" href="/accounting/sales?estimate=1">
          New estimate (quote)
        </a>
        <a href="/accounting/invoices">
          See all invoices
        </a>
        <a href="/accounting/returns">
          Customer returns
        </a>
      </nav>

      {result === "created" && createdSale?.status === "POSTED" && normalizeWaPhone(String(createdSale.customer_phone ?? "")) ? (
        <div style={{ margin: "0 0 12px", display: "grid", gap: 8 }}>
          {autoStatus?.ok ? <Notice tone="ok">Bill {String(createdSale.invoice_no)} was sent to the customer on WhatsApp.</Notice>
            : autoStatus ? <Notice tone="warn">WhatsApp did not send the bill by itself ({autoStatus.reason || "no reason given"}). Use the button to send it.</Notice>
            : autoSend && customerAgreed ? <Notice tone="info">The bill is being sent to the customer on WhatsApp by itself. Refresh to see that it went.</Notice>
            : null}
          {createdReceipt && <ThermalPrintButton pages={[receiptSteps(createdReceipt)]} label={`Print bill ${String(createdSale.invoice_no)} on the small printer`} title={String(createdSale.invoice_no)} auto showAutoChoice />}
          <ShareBillButton auto={autoSend} saleId={Number(createdSale.id)} label={autoStatus?.ok || (autoSend && customerAgreed) ? `Send bill ${String(createdSale.invoice_no)} again` : `Send bill ${String(createdSale.invoice_no)} on WhatsApp`} style={{ fontSize: 18, padding: "14px 22px" }} />
        </div>
      ) : null}

      {result === "created" && stillOwed ? (
        <p role="status" style={{ background: "#fffbeb", border: "1px solid #fde68a", padding: 12, borderRadius: 8 }}>
          The customer is still owed <strong>₹{Number(stillOwed.owed).toFixed(2)}</strong> from the returned items ({String(stillOwed.return_no)}).{" "}
          <a className="btn-link btn-link-primary" href="/accounting/returns">Pay it back now, or leave it as credit</a>
        </p>
      ) : null}

      {result && (
        <p role="status" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
          {result === "created" && createdSale && Number(createdSale.is_estimate) === 1
            ? `Estimate ${createdSale.estimate_no} saved. Nothing left stock.`
            : messages[result] ?? "Request completed."}
          {result === "created" && id ? (
            <>
              {" "}
              <a className="btn-link btn-link-primary" href={`/accounting/sales/${id}`}>
                {createdSale && Number(createdSale.is_estimate) === 1 ? "Next: print the estimate, or convert it to an invoice" : "Next: view, print or take payment for this invoice"}
              </a>
            </>
          ) : null}
        </p>
      )}

      {edit && selectedInvoice && editBlockedByReturns ? (
        <section style={{ border: "1px solid #fcd34d", background: "#fffbeb", borderRadius: 10, padding: 16, margin: "16px 0" }}>
          <h2 style={{ marginTop: 0 }}>Invoice {selectedInvoice.invoice_no} cannot be edited</h2>
          <p>Items on this bill have been returned. Changing the items now would no longer match the return, so editing is closed.</p>
          <p style={{ marginBottom: 0 }}>
            To take back more items, record another return. To take a payment, or change or remove one, open the bill.{" "}
            <Link className="btn-link btn-link-primary" href={`/accounting/sales/${selectedInvoice.id}#payments`}>Open the bill</Link>{" "}
            <Link className="btn-link" href="/accounting/returns">Returns</Link>
          </p>
        </section>
      ) : edit && selectedInvoice &&
      ["DRAFT", "POSTED"].includes(selectedInvoice.status) ? (
        <>
          <h2>
            {Number(selectedInvoice.is_estimate) === 1 ? `Estimate ${selectedInvoice.estimate_no}` : `Edit Invoice ${selectedInvoice.invoice_no}`}
          </h2>
          <p>
            {selectedInvoice.status === "POSTED"
              ? "Posted invoice edits adjust inventory and preserve recorded payments."
              : Number(selectedInvoice.is_estimate) === 1
                ? "This is an estimate: nothing has left stock and no payment is taken. If the customer buys, press Convert to invoice. You can change it first."
                : "This bill is a draft: nothing has left stock and no payment is taken yet. Press Confirm sale to finish it, or change it first."}
          </p>
          <SalesBillingForm
            customers={customerOptions}
            canChangeCustomerType={canGiveBillDiscount(user.role)}
            branches={branches.map(branch => ({
              id: Number(branch.id),
              name: String(branch.name),
            }))}
            products={billingProducts}
            paymentAccounts={paymentAccounts}
            today={today}
            gst={gstForm}
            salesStaff={staffOptions}
            soldByDefault={soldByStart}
            initialInvoice={{
              id: Number(selectedInvoice.id),
              soldBy: selectedSoldBy,
              status: selectedInvoice.status,
              date: String(selectedInvoice.invoice_date),
              branchId: Number(selectedInvoice.branch_id),
              customerName: String(
                selectedInvoice.customer_name ?? ""
              ),
              customerPhone: String(
                selectedInvoice.customer_phone ?? ""
              ),
              customerAddress: String(selectedInvoice.customer_address ?? ""),
              buyerGstin: selectedGst.buyerGstin,
              placeOfSupply: selectedGst.placeOfSupply,
              isEstimate: Number(selectedInvoice.is_estimate) === 1,
              estimateNo: selectedInvoice.estimate_no ? String(selectedInvoice.estimate_no) : "",
              shippingCharge: String(Number(selectedInvoice.shipping_charge ?? 0)),
              invoiceDiscount: (
                Number(selectedInvoice.discount_amount) -
                selectedLines.reduce(
                  (sum, line) =>
                    sum + Number(line.discount_amount),
                  0
                )
              ).toFixed(2),
              remarks: String(selectedInvoice.remarks ?? ""),
              collected: Number(selectedCollection[0]?.collected ?? 0),
              payments: paymentsToEdit.map((p) => ({
                id: Number(p.id),
                method: String(p.payment_method),
                amount: (Number(p.paise) / 100).toFixed(2),
                date: String(p.d),
                reference: String(p.payment_reference ?? ""),
                account: p.cash_account_id ? `CASH:${p.cash_account_id}` : p.bank_account_id ? `BANK:${p.bank_account_id}` : "",
              })),
              lines: selectedLines.map(line => ({
                lot: savedLots.get(Number(line.variant_id)) ?? "",
                variantId: Number(line.variant_id),
                quantity: String(line.quantity),
                price: String(line.unit_price),
                discount: String(line.discount_amount),
                reason: String(
                  line.price_override_reason ?? ""
                ),
              })),
            }}
          />
          {/* A full page load on purpose: it clears the billing form. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/accounting/sales">
            Cancel editing
          </a>
        </>
      ) : edit ? (
        <p role="status">
          Invoice not found or it is no longer editable.
        </p>
      ) : branches.length === 0 ? (
        <p>No eligible retail branch was found.</p>
      ) : (
        <>
          {estimate === "1" && (
            <p role="status" style={{ background: "#eff6ff", padding: 10, borderRadius: 8 }}>
              <strong>New estimate.</strong> Choose the items and prices to quote. Nothing leaves stock and no money is taken.{" "}
              {/* A full page load on purpose: it clears the billing form. */}
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
              <a href="/accounting/sales">Make a normal bill instead</a>
            </p>
          )}
          <SalesBillingForm
            customers={customerOptions}
            canChangeCustomerType={canGiveBillDiscount(user.role)}
            branches={branches.map(b => ({
              id: Number(b.id),
              name: String(b.name),
            }))}
            products={billingProducts}
            paymentAccounts={paymentAccounts}
            today={today}
            gst={gstForm}
            salesStaff={staffOptions}
            soldByDefault={soldByStart}
            prefill={prefill}
            estimateMode={estimate === "1"}
          />
        </>
      )}

      <h2>Recent Sales & Invoices</h2>

      <div style={{ overflowX: "auto" }}>
        <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", minWidth: 760 }}>
          <thead>
            <tr>
              <th>Invoice</th>
              <th>Date</th>
              <th>Branch</th>
              <th>Customer</th>
              <th>Status</th>
              <th>Total ₹</th>
              <th>Collected ₹</th>
              <th>Balance ₹</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {sales.map(s => (
              <tr key={s.id}>
                <td>{s.invoice_no}</td>
                <td>{s.invoice_date}</td>
                <td>{s.branch_name}</td>
                <td>
                  {s.customer_name ?? "Walk-in"}
                  {s.customer_phone
                    ? ` (${s.customer_phone})`
                    : ""}
                </td>
                <td>{s.status === "DRAFT" && Number(s.is_estimate) === 1 ? "ESTIMATE" : s.status}</td>
                <td>{Number(s.grand_total).toFixed(2)}</td>
                <td>{Number(s.collected).toFixed(2)}</td>
                <td>
                  {(
                    Number(s.grand_total) -
                    Number(s.collected)
                  ).toFixed(2)}
                </td>
                <td>
                  <div style={{
                    display: "flex",
                    gap: 10,
                    flexWrap: "wrap",
                  }}>
                    {s.status === "POSTED" && Number(s.grand_total) - Number(s.collected) > 0.004 && (
                      <a className="btn-link btn-link-small btn-link-primary" href={`/accounting/sales/${s.id}#take-payment`}>
                        Take payment
                      </a>
                    )}
                    <a className="btn-link btn-link-small" href={`/accounting/sales?view=${s.id}`}>
                      View
                    </a>
                    {s.status === "DRAFT" && (
                      <a className="btn-link btn-link-small btn-link-primary" href={`/accounting/sales?edit=${s.id}`}>
                        {Number(s.is_estimate) === 1 ? "Convert to invoice" : "Confirm sale"}
                      </a>
                    )}
                    {["DRAFT", "POSTED"].includes(s.status) && (
                      <a className="btn-link btn-link-small" href={`/accounting/sales?edit=${s.id}`}>
                        Edit
                      </a>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </div>
      {view && selectedInvoice && (
        <section style={{
          border: "1px solid #cbd5e1",
          borderRadius: 10,
          padding: 20,
          marginTop: 24,
        }}>
          <h2>Invoice {selectedInvoice.invoice_no}</h2>
          {selectedInvoice.status === "POSTED" && (
            <p>
              <a className="btn-link btn-link-primary" href={`/accounting/sales/${selectedInvoice.id}#take-payment`}>
                Take payment or print this invoice
              </a>
            </p>
          )}
          <p>
            {selectedInvoice.invoice_date} · {selectedInvoice.branch_name}
            {" · "}{selectedInvoice.status}
          </p>
          <p>
            Customer: {selectedInvoice.customer_name || "Walk-in"}
            {selectedInvoice.customer_phone
              ? ` (${selectedInvoice.customer_phone})`
              : ""}
          </p>
          <div style={{ overflowX: "auto" }}>
            <table style={{
              width: "100%",
              borderCollapse: "collapse",
            }}>
              <thead>
                <tr>
                  <th>Product / SKU</th>
                  <th>Qty</th>
                  <th>Rate ₹</th>
                  <th>Discount ₹</th>
                  <th>Line Total ₹</th>
                </tr>
              </thead>
              <tbody>
                {selectedLines.map((line, index) => (
                  <tr key={`${line.variant_id}-${index}`}>
                    <td>
                      {line.product_name} — {line.sku}
                    </td>
                    <td>
                      {line.quantity} {line.unit_of_measure}
                    </td>
                    <td>{Number(line.unit_price).toFixed(2)}</td>
                    <td>
                      {Number(line.discount_amount).toFixed(2)}
                    </td>
                    <td>{Number(line.line_total).toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            Invoice Total: ₹
            {Number(selectedInvoice.grand_total).toFixed(2)}
          </p>
          <h3>Recorded Payments</h3>
          {selectedPayments.length === 0 ? (
            <p>No recorded payments.</p>
          ) : (
            <ul>
              {selectedPayments.map((payment, index) => (
                <li key={index}>
                  {payment.payment_date} ·{" "}
                  {String(payment.payment_method).replaceAll("_", " ")}
                  {" · ₹"}{Number(payment.amount).toFixed(2)}
                  {payment.payment_reference
                    ? ` · Ref: ${payment.payment_reference}`
                    : ""}
                </li>
              ))}
            </ul>
          )}
          {selectedInvoice.remarks && (
            <p>Remarks: {selectedInvoice.remarks}</p>
          )}
          {/* A full page load on purpose: it clears the billing form. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/accounting/sales">Close invoice details</a>
        </section>
      )}
    </main>
  );
}

export default function SalesPage(props: Props) {
  return (
    <Suspense fallback={<p>Loading sales...</p>}>
      <SalesContent {...props} />
    </Suspense>
  );
}
