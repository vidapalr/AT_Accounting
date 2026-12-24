
"use server";
import { paidDateProblem } from "@/lib/money-date";
import { checkHandover, parseHandover } from "@/lib/cash-handover";
import { saveCashHandover } from "@/lib/cash-handover-data";
import { parseHelper, parseSoldBy } from "@/lib/sold-by-rules";
import { saveHelper, saveSoldBy, soldByIsValid } from "@/lib/sold-by";
import { after } from "next/server";
import { sendBillOnWhatsApp } from "@/lib/bill-send";
import { cleanNotes, notesValue } from "@/lib/cash-notes";

import { checkRewards, recordRewards } from "@/lib/rewards-data";
import { loadPriceOverrides } from "@/lib/selling-price-data";
import { lockReturnCredit } from "@/lib/return-credit";
import { canUseBranch, scopeSql } from "@/lib/scope";
import { revalidatePath } from "next/cache";
import { autoSettleForDoc } from "@/lib/party-setoff";
import { redirect } from "next/navigation";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import type { PoolConnection } from "mysql2/promise";
import { findOrCreateCustomer, customerDuesPaise } from "@/lib/customers";
import { normalizePhone } from "@/lib/customer-phone";
import { db } from "@/lib/db";
import { divisionOfBranch } from "@/lib/division-context";
import { autoReverseForEdit } from "@/lib/ledger/reverse-in-tx";
import { fixSalePayment, insertSalePayment, moveExcessToCustomerCredit, MONEY_METHODS, receivingAccount } from "@/lib/sale-payments";
import { todayInIndia } from "@/lib/reports/money";
import { BatchError, moveBack, moveOut } from "@/lib/batches";
import { requireAccess } from "@/lib/auth";
import { canGiveBillDiscount } from "@/lib/access";
import { nextCode } from "@/lib/codes";
import { releaseItemsForSale } from "@/lib/approval-stock";
import { currentTerms } from "@/lib/bill-terms";
import { nextPaperNumber } from "@/lib/doc-numbers";
import { applySaleGst, cleanGstin } from "@/lib/gst/data";
import { GST_STATES } from "@/lib/gst";

const PAGE = "/accounting/sales";

/** Keep the lot name on a sale line. Before migration 070 the column is missing; the sale still saves. */
async function saveSaleLot(conn: PoolConnection, lineId: number, lot: string | null) {
  if (!lot) return;
  try { await conn.execute(`UPDATE acct_sales_lines SET lot_no = ? WHERE id = ?`, [lot, lineId]); } catch { /* no lot column yet */ }
}

type SaleLineInput = {
  variantId: number;
  quantity: string;
  price: string;
  discount: string;
  overrideReason?: string;
  lot?: string;
  serial?: string;
};

type PaymentInput = {
  method: string;
  amount: string;
  reference?: string;
  account: string;
  notes_in?: unknown;
  notes_out?: unknown;
  /** Notes counted with CashCounter (change in notes or by UPI). */
  cash_notes?: string;
};

const PAYMENT_METHODS = new Set([
  "CASH", "UPI", "BANK_TRANSFER", "CARD", "OTHER",
]);

function parseAmount(value: string): bigint {
  if (!/^\d{1,14}(\.\d{1,2})?$/.test(value)) {
    throw new Error("Invalid monetary amount");
  }
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * 100n +
    BigInt(fraction.padEnd(2, "0"));
}

function moneyFromPaise(value: bigint): string {
  const abs = value < 0n ? -value : value;
  return `${value < 0n ? "-" : ""}${abs / 100n}.${String(
    abs % 100n
  ).padStart(2, "0")}`;
}

function parseQty(value: string): bigint {
  if (!/^\d{1,11}(\.\d{1,3})?$/.test(value)) {
    throw new Error("Invalid quantity");
  }
  const [whole, fraction = ""] = value.split(".");
  const qty = BigInt(whole) * 1000n +
    BigInt(fraction.padEnd(3, "0"));
  if (qty <= 0n) throw new Error("Quantity must be positive");
  return qty;
}

function lineGross(pricePaise: bigint, qtyMilli: bigint): bigint {
  // Round to the nearest paisa.
  return (pricePaise * qtyMilli + 500n) / 1000n;
}

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y &&
    dt.getUTCMonth() + 1 === m &&
    dt.getUTCDate() === d;
}

function errorRedirect(message: string): never {
  redirect(`${PAGE}?result=${encodeURIComponent(message)}`);
}

/** Buyer's GSTIN and the state the goods go to, typed on the bill when GST is on. "bad" = GSTIN typed wrongly. */
function readBuyerGst(form: FormData): { gstin: string | null; stateCode: string | null } | "bad" {
  const typed = String(form.get("buyer_gstin") ?? "").trim();
  const gstin = typed ? cleanGstin(typed) : null;
  if (typed && !gstin) return "bad";
  const st = String(form.get("place_of_supply") ?? "").trim();
  return { gstin, stateCode: GST_STATES.some((x) => x.code === st) ? st : null };
}

export async function createSaleAction(
  form: FormData
): Promise<void> {
  const user = await requireAccess("sales");
  const businessId = user.legal_business_id;

  const branchId = Number(form.get("branch_id"));
  const saleDate = String(form.get("invoice_date") ?? "");
  const customerName = String(form.get("customer_name") ?? "").trim();
  const customerPhone = String(form.get("customer_phone") ?? "").trim();
  const customerTypeIn: "RETAIL" | "WHOLESALE" | undefined =
    form.get("customer_type") === "WHOLESALE" ? "WHOLESALE" : form.get("customer_type") === "RETAIL" ? "RETAIL" : undefined;
  const customerAddress = String(form.get("customer_address") ?? "").trim();
  const remarks = String(form.get("remarks") ?? "").trim();
  const buyer = readBuyerGst(form);
  // Set when a saved draft is being confirmed: the same invoice is posted, not a new one.
  // (The button that sends this does not reliably send its own name/value, so this field decides.)
  const draftField = Number(form.get("confirm_draft_id") ?? 0);
  const confirmDraftId = Number.isSafeInteger(draftField) && draftField > 0 ? draftField : 0;
  // An estimate is a draft with its own EST- number: it moves no stock and takes no payment.
  const rawMode = String(form.get("mode") ?? "DRAFT");
  const isEstimate = confirmDraftId === 0 && rawMode === "ESTIMATE";
  // Points and coupon chosen on the billing screen. Checked again below, inside the transaction.
  const pointsUsedInput = Math.max(0, Math.floor(Number(String(form.get("points_used") ?? "0")) || 0));
  const couponInput = String(form.get("coupon_code") ?? "").trim().slice(0, 30);
  const mode = confirmDraftId > 0 ? "POSTED" : isEstimate ? "DRAFT" : rawMode;
  // An exchange: the value of items just returned is used as part payment on this bill.
  const exchangeField = Number(form.get("exchange_return_id") ?? 0);
  const exchangeReturnId = mode === "POSTED" && Number.isSafeInteger(exchangeField) && exchangeField > 0 ? exchangeField : 0;
  let exchangeApplied = 0n;
  // Items a customer took on approval and has now decided to buy (comma separated item ids).
  const approvalItemIds =
    mode === "POSTED"
      ? String(form.get("approval_item_ids") ?? "")
          .split(",")
          .map(v => Number(v.trim()))
          .filter(v => Number.isSafeInteger(v) && v > 0)
          .slice(0, 100)
      : [];

  if (
    !Number.isSafeInteger(branchId) ||
    branchId <= 0 ||
    !validDate(saleDate) ||
    // Review D17 (17 Dec 2026), Ravi Shanker Vidapalapati: no money dated after today (money-date.ts, one rule everywhere). A draft may be prepared ahead; a posted bill may not.
    (mode === "POSTED" && paidDateProblem(saleDate, todayInIndia()) !== null) ||
    !["DRAFT", "POSTED"].includes(mode) ||
    customerName.length > 150 ||
    customerPhone.length > 20 ||
    customerAddress.length > 500 ||
    remarks.length > 500
  ) {
    errorRedirect("invalid");
  }

  // One-time token from the form: the same submission can only ever make one bill.
  const tokenRaw = String(form.get("submit_token") ?? "").trim();
  const submitToken = /^[0-9a-fA-F-]{36}$/.test(tokenRaw) ? tokenRaw : null;
  // A new bill must carry its token; without it a double press could make two bills.
  if (!submitToken && confirmDraftId === 0) errorRedirect("reload-form");
  if (submitToken && confirmDraftId === 0) {
    const [dup] = await db.execute<RowDataPacket[]>(
      "SELECT id, status FROM acct_sales_headers WHERE legal_business_id = ? AND submit_token = ? LIMIT 1",
      [businessId, submitToken]
    );
    // Pressed twice: show the bill already made (no second print).
    if (dup[0]) redirect(dup[0].status === "POSTED" ? `/accounting/sales/${dup[0].id}` : `${PAGE}?result=created&id=${dup[0].id}`);
  }

  const phone10 = normalizePhone(customerPhone);
  if (customerPhone !== "" && phone10 === null) {
    errorRedirect("invalid-phone");
  }
  if (buyer === "bad") errorRedirect("invalid-gstin");

  const DIVISION_ID = await divisionOfBranch(businessId, branchId);
  if (DIVISION_ID === null || !canUseBranch(user, DIVISION_ID, branchId)) errorRedirect("invalid-branch");

  let lines: SaleLineInput[];
  let payments: PaymentInput[];

  try {
    lines = JSON.parse(String(form.get("lines_json") ?? "[]"));
    payments = JSON.parse(String(form.get("payments_json") ?? "[]"));

    if (!Array.isArray(lines) || !Array.isArray(payments)) {
      throw new Error("Invalid payload");
    }
  } catch {
    errorRedirect("invalid");
  }

  if (
    lines.length === 0 ||
    lines.length > 100 ||
    payments.length > 10
  ) {
    errorRedirect("invalid-lines");
  }
  // Counted notes must add up to each cash payment (checked again when saved).
  for (const p of payments) {
    if (p && p.method === "CASH" && typeof p.cash_notes === "string" && p.cash_notes) {
      const amt = BigInt(Math.round((Number(p.amount) || 0) * 100));
      if (checkHandover(parseHandover(p.cash_notes), "IN", amt).kind === "ERROR") errorRedirect("cash-notes");
    }
  }

  type PreparedLine = {
    variantId: number;
    qty: string;
    qtyMilli: bigint;
    price: string;
    discount: string;
    total: string;
    grossPaise: bigint;
    discountPaise: bigint;
    totalPaise: bigint;
    reason: string | null;
    lot: string | null;
    serial: string | null;
  };

  let preparedLines: PreparedLine[] = [];
  const requestedBySku = new Map<number, bigint>();
  let totalLineValue = 0n;
  let invoiceDiscount = 0n;
  let shipping = 0n;
  let grandTotal = 0n;
  let paymentTotal = 0n;

  try {
    preparedLines = lines.map(line => {
      if (
        !Number.isSafeInteger(line.variantId) ||
        line.variantId <= 0
      ) {
        throw new Error("Invalid SKU");
      }

      const qtyMilli = parseQty(line.quantity);
      const pricePaise = parseAmount(line.price);
      const discountPaise = parseAmount(line.discount || "0");
      const grossPaise = lineGross(pricePaise, qtyMilli);

      if (discountPaise > grossPaise) {
        throw new Error("Line discount exceeds amount");
      }

      const totalPaise = grossPaise - discountPaise;
      const reason = (line.overrideReason ?? "").trim();

      if (reason.length > 300) {
        throw new Error("Override reason too long");
      }

      return {
        variantId: line.variantId,
        qty: line.quantity,
        qtyMilli,
        price: moneyFromPaise(pricePaise),
        discount: moneyFromPaise(discountPaise),
        total: moneyFromPaise(totalPaise),
        grossPaise,
        discountPaise,
        totalPaise,
        reason: reason || null,
        lot: String(line.lot ?? "").trim().slice(0, 60) || null,
        serial: String(line.serial ?? "").trim().toUpperCase().slice(0, 30) || null,
      };
    });

    for (const line of preparedLines) {
      requestedBySku.set(
        line.variantId,
        (requestedBySku.get(line.variantId) ?? 0n) +
          line.qtyMilli
      );
    }

    totalLineValue = preparedLines.reduce(
      (sum, line) => sum + line.totalPaise, 0n
    );

    invoiceDiscount = parseAmount(
      String(form.get("invoice_discount") ?? "0")
    );

    if (invoiceDiscount > totalLineValue) {
      throw new Error("Invoice discount exceeds subtotal");
    }

    shipping = parseAmount(String(form.get("shipping_charge") ?? "0"));
    grandTotal = totalLineValue - invoiceDiscount + shipping;

    for (const payment of payments) {
      if (!PAYMENT_METHODS.has(payment.method)) {
        throw new Error("Invalid payment method");
      }
      if ((payment.reference ?? "").length > 150) {
        throw new Error("Payment reference too long");
      }

      const amount = parseAmount(payment.amount);
      if (amount <= 0n) throw new Error("Invalid payment");
      paymentTotal += amount;
    }

    if (paymentTotal > grandTotal) {
      throw new Error("Payment exceeds invoice");
    }

    if (mode === "DRAFT" && payments.length > 0) {
      throw new Error("Draft cannot record payments");
    }
  } catch {
    errorRedirect("invalid-amount");
  }

  // Who sold it (the owner or a staff member). A confirmed bill must say; an estimate may leave it.
  const soldBy = parseSoldBy(form.get("sold_by"));
  if (mode === "POSTED" && (soldBy === "empty" || soldBy === "invalid")) errorRedirect("sold-by-missing");
  const helper = parseHelper(form.get("helper"), typeof soldBy === "object" ? soldBy : "");
  if (helper === "invalid" || helper === "same") errorRedirect("helper-invalid");

  const conn = await db.getConnection();
  let result = "failed";
  let createdId = 0;
  /** True when this request saved the bill (not a double press that found the other copy). */
  let madeHere = false;

  try {
    await conn.beginTransaction();

    // Shared serialization lock for stock-changing operations.
    // Stock transfer dispatch uses this same lock.
    const [business] = await conn.execute<RowDataPacket[]>(
      `SELECT id FROM acct_legal_businesses
       WHERE id = ? FOR UPDATE`,
      [businessId]
    );

    if (business.length !== 1) {
      throw new Error("Business not found");
    }

    const [branches] = await conn.execute<RowDataPacket[]>(
      `SELECT id, branch_code
       FROM acct_branches
       WHERE legal_business_id = ?
         AND division_id = ?
         AND id = ?
         AND status = 'ACTIVE'`,
      [businessId, DIVISION_ID, branchId]
    );

    const [locations] = await conn.execute<RowDataPacket[]>(
      `SELECT id
       FROM acct_inventory_locations
       WHERE legal_business_id = ?
         AND division_id = ?
         AND branch_id = ?
         AND location_type = 'RETAIL'
         AND status = 'ACTIVE'
       ORDER BY id`,
      [businessId, DIVISION_ID, branchId]
    );

    if (branches.length !== 1 || locations.length !== 1) {
      result = "invalid-branch";
    } else {
      type ResolvedPayment = PaymentInput & {
        bankAccountId: number | null;
        cashAccountId: number | null;
        accountType: string;
        paymentAccount: string;
      };

      const resolvedPayments: ResolvedPayment[] = [];

      for (const payment of payments) {
        const account = String(payment.account ?? "");
        const [kind, rawId] = account.split(":");
        const accountId = Number(rawId);

        if (
          !["BANK", "CASH"].includes(kind) ||
          !Number.isSafeInteger(accountId) ||
          accountId <= 0
        ) {
          throw new Error("Invalid payment receiving account");
        }

        if (payment.method === "CASH" && kind !== "CASH") {
          throw new Error("Cash requires a cash account");
        }

        if (payment.method !== "CASH" && kind !== "BANK") {
          throw new Error("Non-cash payment requires a bank account");
        }

        if (kind === "BANK") {
          const [bank] = await conn.execute<RowDataPacket[]>(
            `SELECT id, ownership_type
             FROM acct_bank_accounts
             WHERE legal_business_id = ?
               AND id = ?
               AND status = 'ACTIVE'
               AND verification_status = 'VERIFIED'
               AND can_receive = 1`,
            [businessId, accountId]
          );

          if (bank.length !== 1) {
            throw new Error("Bank account unavailable");
          }

          resolvedPayments.push({
            ...payment,
            bankAccountId: accountId,
            cashAccountId: null,
            accountType:
              payment.method === "UPI" ? "UPI"
              : payment.method === "CARD" ? "CARD"
              : "BANK",
            paymentAccount:
              bank[0].ownership_type === "INVESTOR"
                ? "INVESTMENT_BANKING"
                : "BUSINESS",
          });
        } else {
          const [cash] = await conn.execute<RowDataPacket[]>(
            `SELECT id
             FROM acct_cash_accounts
             WHERE legal_business_id = ?
               AND id = ?
               AND status = 'ACTIVE'
               AND (division_id IS NULL OR division_id = ?)`,
            [businessId, accountId, DIVISION_ID]
          );

          if (cash.length !== 1) {
            throw new Error("Cash account unavailable");
          }

          resolvedPayments.push({
            ...payment,
            bankAccountId: null,
            cashAccountId: accountId,
            accountType: "CASH",
            paymentAccount: "CASH",
          });
        }
      }

      const locationId = Number(locations[0].id);
      const ids = preparedLines.map(l => l.variantId);
      const placeholders = ids.map(() => "?").join(",");

      const [variants] = await conn.execute<RowDataPacket[]>(
        `SELECT v.id, v.status, v.unit_of_measure,
                p.status AS product_status
         FROM acct_product_variants v
         JOIN acct_products p
           ON p.legal_business_id = v.legal_business_id
          AND p.division_id = v.division_id
          AND p.id = v.product_id
         WHERE v.legal_business_id = ?
           AND v.division_id = ?
           AND v.id IN (${placeholders})`,
        [businessId, DIVISION_ID, ...ids]
      );

      if (
        variants.length !== preparedLines.length ||
        variants.some(v =>
          v.status !== "ACTIVE" ||
          v.product_status !== "ACTIVE"
        )
      ) {
        result = "invalid-product";
      } else {
        // Validate quantity precision for unit-based inventory.
        for (const line of preparedLines) {
          const variant = variants.find(
            v => Number(v.id) === line.variantId
          );
          if (
            variant?.unit_of_measure !== "METER" &&
            line.qtyMilli % 1000n !== 0n
          ) {
            throw new Error("Whole unit required");
          }
        }

        if (mode === "POSTED") {
          // Goods the customer kept come back to the shelf first, so this bill takes them out the normal way.
          await releaseItemsForSale(conn, {
            businessId,
            divisionId: DIVISION_ID,
            userId: user.id,
            shopLocationId: locationId,
            date: saleDate,
            itemIds: approvalItemIds,
            billedMilliByVariant: requestedBySku,
          });

          for (const line of preparedLines) {
            const [stock] = await conn.execute<RowDataPacket[]>(
              `SELECT
                 COALESCE(SUM(quantity_change), 0) AS qty,
                 COALESCE(SUM(
                   CASE WHEN quantity_change > 0
                     THEN total_cost ELSE -total_cost END
                 ), 0) AS stock_value
               FROM acct_stock_movements
               WHERE legal_business_id = ?
                 AND division_id = ?
                 AND location_id = ?
                 AND variant_id = ?`,
              [
                businessId, DIVISION_ID,
                locationId, line.variantId,
              ]
            );

            // Decimal comparison by scaling, not floating arithmetic.
            const actualQty = parseSignedQty(String(stock[0].qty));
            if (
              actualQty <
              (requestedBySku.get(line.variantId) ?? 0n)
            ) {
              result = "insufficient-stock";
              break;
            }
          }
        }

        if (result !== "insufficient-stock") {
          let draftInvoiceNo: string | null = null;
          if (confirmDraftId > 0) {
            const [drafts] = await conn.execute<RowDataPacket[]>(
              `SELECT invoice_no, is_estimate FROM acct_sales_headers
               WHERE id = ? AND legal_business_id = ? AND branch_id = ? AND status = 'DRAFT'
               FOR UPDATE`,
              [confirmDraftId, businessId, branchId]
            );
            if (drafts.length !== 1) throw new Error("DRAFT_GONE");
            const [anyPay] = await conn.execute<RowDataPacket[]>(
              `SELECT id FROM acct_sales_payments WHERE legal_business_id = ? AND sale_id = ? LIMIT 1`,
              [businessId, confirmDraftId]
            );
            if (anyPay.length > 0) throw new Error("DRAFT_GONE");
            // An estimate has no invoice number yet: it gets the next real one when it is converted.
            draftInvoiceNo = Number(drafts[0].is_estimate) === 1 ? null : String(drafts[0].invoice_no);
          }

          let invoiceNo: string;
          let estimateNo: string | null = null;
          if (draftInvoiceNo !== null) {
            invoiceNo = draftInvoiceNo;
          } else if (isEstimate) {
            // Estimates have their own numbers and never use up an invoice number.
            estimateNo = await nextCode(conn, { table: "acct_sales_headers", column: "estimate_no", prefix: "EST-", width: 4, where: "legal_business_id = ?", params: [businessId] });
            invoiceNo = estimateNo;
          } else {
            // Readable number (owner, 4 Dec 2026): ABG_AT_MR_1226_0009 (company, division, branch, month, serial).
            invoiceNo = await nextPaperNumber(conn, { businessId, divisionId: DIVISION_ID, branchId, date: saleDate, kind: "SALE", table: "acct_sales_headers", column: "invoice_no" });

          }

          const subtotal = preparedLines.reduce(
            (sum, l) => sum + l.grossPaise, 0n
          );
          const lineDiscountTotal = preparedLines.reduce(
            (sum, l) => sum + l.discountPaise, 0n
          );
          const totalDiscount = lineDiscountTotal + invoiceDiscount;

          const customer = phone10
            ? await findOrCreateCustomer(conn, {
                businessId, userId: user.id, name: customerName, phone10,
                customerType: customerTypeIn, canChangeType: canGiveBillDiscount(user.role),
              })
            : null;

          if (exchangeReturnId > 0) {
            // The credit is locked and re-read here, so two bills made at the same moment cannot both use it.
            // It must also belong to this bill's own division.
            const credit = await lockReturnCredit(conn, businessId, exchangeReturnId);
            if (!credit || credit.divisionId !== DIVISION_ID) throw new Error("EXCHANGE_GONE");
            const available = credit.availablePaise;
            const room = grandTotal - paymentTotal;
            exchangeApplied = available > 0n && room > 0n ? (available < room ? available : room) : 0n;
          }

          if (customer && mode === "POSTED" && customer.credit_limit_paise > 0n) {
            const creditNow = grandTotal - paymentTotal - exchangeApplied;
            if (creditNow > 0n) {
              const dues = await customerDuesPaise(conn, businessId, customer.id);
              if (dues + creditNow > customer.credit_limit_paise) {
                throw new Error("CREDIT_LIMIT");
              }
            }
          }

          if (confirmDraftId > 0) {
            // A draft has no stock movements and no payments, so only its lines are replaced.
            await conn.execute(
              `DELETE FROM acct_sales_lines
               WHERE legal_business_id = ? AND sale_id = ?`,
              [businessId, confirmDraftId]
            );
            await conn.execute(
              `UPDATE acct_sales_headers
               SET invoice_no = ?, invoice_date = ?, customer_name = ?, customer_phone = ?, customer_id = ?, customer_address = ?,
                   status = 'POSTED', subtotal = ?, discount_amount = ?, grand_total = ?, shipping_charge = ?,
                   remarks = ?, posted_by = ?, posted_at = CURRENT_TIMESTAMP
               WHERE id = ? AND legal_business_id = ? AND status = 'DRAFT'`,
              [
                invoiceNo, saleDate,
                customerName || customer?.full_name || null,
                phone10 ?? null, customer?.id ?? null, customerAddress || null,
                moneyFromPaise(subtotal),
                moneyFromPaise(totalDiscount),
                moneyFromPaise(grandTotal),
                moneyFromPaise(shipping),
                remarks || null, user.id,
                confirmDraftId, businessId,
              ]
            );
            createdId = confirmDraftId;
          } else {
            const [header] = await conn.execute<ResultSetHeader>(
              `INSERT INTO acct_sales_headers (
                 legal_business_id, division_id,
                 branch_id, location_id, invoice_no,
                 invoice_date, customer_name, customer_phone, customer_id,
                 status, subtotal, discount_amount,
                 grand_total, shipping_charge, remarks, created_by,
                 posted_by, posted_at, submit_token, customer_address, is_estimate, estimate_no
               ) VALUES (
                 ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                 ?, ?, ?, ?, ?, ?, ?,
                 ${mode === "POSTED" ? "CURRENT_TIMESTAMP" : "NULL"}, ?, ?, ?, ?
               )`,
              [
                businessId, DIVISION_ID, branchId,
                locationId, invoiceNo, saleDate,
                customerName || customer?.full_name || null,
                phone10 ?? null, customer?.id ?? null,
                mode, moneyFromPaise(subtotal),
                moneyFromPaise(totalDiscount),
                moneyFromPaise(grandTotal),
                moneyFromPaise(shipping),
                remarks || null, user.id,
                mode === "POSTED" ? user.id : null,
                submitToken, customerAddress || null, isEstimate ? 1 : 0, estimateNo,
              ]
            );

            createdId = header.insertId;
          }

          if (customer?.id && customerAddress) {
            // Remember the address on the customer, but never overwrite one that is already there.
            await conn.execute(
              `UPDATE acct_customers SET address = ? WHERE legal_business_id = ? AND id = ? AND (address IS NULL OR address = '')`,
              [customerAddress.slice(0, 300), businessId, customer.id]
            );
          }

          if (approvalItemIds.length > 0) {
            await conn.execute(
              `UPDATE acct_approval_items SET sale_id = ?
               WHERE legal_business_id = ? AND status = 'KEPT'
                 AND id IN (${approvalItemIds.map(() => "?").join(",")})`,
              [createdId, businessId, ...approvalItemIds]
            );
          }

          // The terms and conditions as they are today stay with this bill.
          try {
            await conn.execute(`UPDATE acct_sales_headers SET terms_text = ? WHERE legal_business_id = ? AND id = ?`,
              [await currentTerms(conn, businessId), businessId, createdId]);
          } catch { /* migration 066 not run yet */ }

          if (typeof soldBy === "object") {
            if (!(await soldByIsValid(conn, businessId, soldBy))) throw new Error("SOLD_BY_INVALID");
            await saveSoldBy(conn, businessId, createdId, soldBy);
          }
          if (typeof helper === "number") {
            if (!(await soldByIsValid(conn, businessId, { kind: "STAFF", employeeId: helper }))) throw new Error("SOLD_BY_INVALID");
            await saveHelper(conn, businessId, createdId, helper);
          }

          if (mode === "POSTED" && pointsUsedInput > 0 && couponInput !== "") throw new Error("REWARDS_INVALID");
          if (mode === "POSTED" && (pointsUsedInput > 0 || couponInput !== "")) {
            const rc = await checkRewards(conn, {
              businessId, customerId: customer?.id ?? null, pointsUsed: pointsUsedInput,
              couponCode: couponInput, billPaise: totalLineValue, today: saleDate,
              branchId, divisionId: DIVISION_ID,
            });
            // The discount must really be on the bill, so points and coupons can never be claimed for nothing.
            if (!rc.ok || invoiceDiscount < rc.pointsDiscountPaise + rc.couponDiscountPaise) throw new Error("REWARDS_INVALID");
            await recordRewards(conn, { businessId, saleId: createdId, customerId: customer?.id ?? null, check: rc });
          }

          const priceOverrides = await loadPriceOverrides(businessId);
          for (const line of preparedLines) {
            const [minRows] = await conn.execute<RowDataPacket[]>(
              `SELECT tl.min_selling_price
               FROM acct_stock_transfer_lines tl
               JOIN acct_stock_transfers t
                 ON t.id = tl.transfer_id
                AND t.legal_business_id = tl.legal_business_id
                AND t.division_id = tl.division_id
               WHERE t.legal_business_id = ?
                 AND t.division_id = ?
                 AND t.to_location_id = ?
                 AND t.status = 'RECEIVED'
                 AND tl.variant_id = ?
               ORDER BY t.received_at DESC, t.id DESC
               LIMIT 1`,
              [
                businessId, DIVISION_ID,
                locationId, line.variantId,
              ]
            );

            // Price guidance is informational and never blocks billing.
            const ownMin = priceOverrides.get(line.variantId)?.min;
            const minPrice = ownMin != null
              ? String(ownMin)
              : minRows.length
                ? String(minRows[0].min_selling_price)
                : null;

            let unitCost: string | null = null;
            let totalCost: string | null = null;

            if (mode === "POSTED") {
              const [valuation] = await conn.execute<RowDataPacket[]>(
                `SELECT
                   COALESCE(SUM(quantity_change), 0) AS qty,
                   COALESCE(SUM(
                     CASE WHEN quantity_change > 0
                       THEN total_cost ELSE -total_cost END
                   ), 0) AS stock_value
                 FROM acct_stock_movements
                 WHERE legal_business_id = ?
                   AND division_id = ?
                   AND location_id = ?
                   AND variant_id = ?`,
                [
                  businessId, DIVISION_ID,
                  locationId, line.variantId,
                ]
              );

              const qty = parseSignedQty(String(valuation[0].qty));
              const stockValue = parseSignedMoney(
                String(valuation[0].stock_value)
              );

              if (qty < line.qtyMilli || stockValue < 0n) {
                throw new Error("Stock valuation mismatch");
              }

              const cost4 = qty > 0n
                ? (stockValue * 100000n + qty / 2n) / qty
                : 0n;
              // cost4 is the unit cost scaled to 4 decimals.
              unitCost =
                `${cost4 / 10000n}.${String(
                  cost4 % 10000n
                ).padStart(4, "0")}`;

              const costPaise =
                (cost4 * line.qtyMilli + 50000n) / 100000n;

              totalCost = moneyFromPaise(costPaise);
            }

            const [detail] =
              await conn.execute<ResultSetHeader>(
                `INSERT INTO acct_sales_lines (
                   legal_business_id, division_id,
                   sale_id, variant_id, quantity, unit_price,
                   minimum_selling_price, discount_amount,
                   line_total, price_override_reason,
                   unit_cost, total_cost
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                  businessId, DIVISION_ID,
                  createdId, line.variantId,
                  line.qty, line.price,
                  minPrice, line.discount, line.total,
                  line.reason, unitCost, totalCost,
                ]
              );
            await saveSaleLot(conn, detail.insertId, line.lot);
            if (mode === "POSTED" && line.serial) {
              // A piece-by-piece item: the code must be a piece of this item still in stock, and one piece is one unit.
              if (line.qtyMilli !== 1000n) throw new Error("SERIAL_INVALID");
              const [taken] = await conn.execute<ResultSetHeader>(
                `UPDATE acct_serials SET status = 'SOLD', sale_id = ?, sold_on = ?
                  WHERE legal_business_id = ? AND variant_id = ? AND serial_no = ? AND status = 'IN_STOCK'`,
                [createdId, saleDate, businessId, line.variantId, line.serial]
              );
              if (taken.affectedRows !== 1) throw new Error("SERIAL_INVALID");
            }

            if (mode === "POSTED") {
              // Batches (medicine and the like): from the batch that expires first, never expired, never above MRP.
              await moveOut(conn, {
                businessId, divisionId: DIVISION_ID, locationId, variantId: line.variantId, date: saleDate,
                movementType: "SALE", sourceType: "SALES_INVOICE", sourceId: createdId, sourceLineId: detail.insertId,
                qtyMilli: line.qtyMilli, unitCost, totalPaise: totalCost === null ? null : parseAmount(totalCost),
                remarks: "Retail sale", userId: user.id,
              }, { today: saleDate, unitPricePaise: line.qtyMilli > 0n ? (line.totalPaise * 1000n) / line.qtyMilli : null });
            }
          }

          // GST: split each line into value and tax (prices include GST, so the bill total is unchanged).
          await applySaleGst(conn, businessId, createdId, buyer);

          if (mode === "POSTED") {
            for (const payment of resolvedPayments) {
              await conn.execute(
                `INSERT INTO acct_sales_payments (
                   legal_business_id,
                   division_id,
                   sale_id,
                   payment_date,
                   payment_method,
                   payment_account_type,
                   bank_account_id,
                   cash_account_id,
                   payment_account,
                   amount,
                   payment_reference,
                   status,
                   created_by
                 ) VALUES (
                   ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'RECORDED', ?
                 )`,
                [
                  businessId,
                  DIVISION_ID,
                  createdId,
                  saleDate,
                  payment.method,
                  payment.accountType,
                  payment.bankAccountId,
                  payment.cashAccountId,
                  payment.paymentAccount,
                  moneyFromPaise(parseAmount(payment.amount)),
                  (payment.reference ?? "").trim() || null,
                  user.id,
                ]
              );
            }
          }

          if (mode === "POSTED") {
            // Which notes came in and went back as change, for the day-end note count. Never blocks the bill.
            for (const payment of resolvedPayments) {
              if (payment.method !== "CASH" || !payment.cashAccountId) continue;
              if (typeof payment.cash_notes === "string" && payment.cash_notes) {
                await saveCashHandover(conn, {
                  businessId, cashAccountId: payment.cashAccountId, date: saleDate, direction: "IN",
                  amountPaise: BigInt(Math.round((Number(payment.amount) || 0) * 100)), json: payment.cash_notes,
                  source: "SALE", sourceId: createdId, saleId: createdId, userId: user.id,
                });
                continue;
              }
              const nin = cleanNotes(payment.notes_in);
              const nout = cleanNotes(payment.notes_out);
              if (notesValue(nin) === 0 && notesValue(nout) === 0) continue;
              try {
                await conn.execute(
                  `INSERT INTO acct_cash_note_log (legal_business_id, cash_account_id, sale_id, moved_on, received_json, change_json, created_by)
                   VALUES (?, ?, ?, ?, ?, ?, ?)`,
                  [businessId, payment.cashAccountId, createdId, saleDate, JSON.stringify(nin), JSON.stringify(nout), user.id]
                );
              } catch { /* migration 072 not run yet */ }
            }
          }

          if (mode === "POSTED" && exchangeApplied > 0n) {
            await conn.execute(
              `INSERT INTO acct_sales_payments (
                 legal_business_id, division_id, sale_id, payment_date, payment_method,
                 payment_account_type, bank_account_id, cash_account_id, payment_account,
                 amount, payment_reference, remarks, status, created_by, exchange_return_id
               ) VALUES (?, ?, ?, ?, 'EXCHANGE', 'OTHERS', NULL, NULL, NULL, ?, NULL, 'Exchange credit', 'RECORDED', ?, ?)`,
              [businessId, DIVISION_ID, createdId, saleDate, moneyFromPaise(exchangeApplied), user.id, exchangeReturnId]
            );
          }

          await conn.commit();
          result = "created";
        }
      }
    }

    if (result !== "created") {
      await conn.rollback();
    } else {
      madeHere = true;
    }
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error instanceof Error && error.message === "DRAFT_GONE") {
      result = "not-editable";
    } else if (error instanceof Error && error.message === "APPROVAL_GONE") {
      result = "approval-gone";
    } else if (error instanceof Error && error.message === "APPROVAL_MISMATCH") {
      result = "approval-mismatch";
    } else if (error instanceof Error && error.message === "EXCHANGE_GONE") {
      result = "exchange-gone";
    } else if (error instanceof Error && error.message === "CREDIT_LIMIT") {
      result = "credit-limit";
    } else if (error instanceof Error && error.message === "SOLD_BY_INVALID") {
      result = "sold-by-missing";
    } else if (error instanceof Error && error.message === "REWARDS_INVALID") {
      result = "rewards-invalid";
    } else if (error instanceof Error && error.message === "SERIAL_INVALID") {
      result = "serial-invalid";
    } else if (error instanceof BatchError) {
      result = error.kind === "EXPIRED" ? "batch-expired" : error.kind === "ABOVE_MRP" ? "above-mrp" : "insufficient-stock";
    } else if ((error as { code?: string }).code === "ER_DUP_ENTRY" && submitToken) {
      // The same form was sent twice at the same moment; the other copy won. Show that bill.
      const [won] = await db.execute<RowDataPacket[]>(
        "SELECT id FROM acct_sales_headers WHERE legal_business_id = ? AND submit_token = ? LIMIT 1",
        [businessId, submitToken]
      );
      if (won[0]) {
        createdId = Number(won[0].id);
        result = "created";
      } else {
        result = "failed";
      }
    } else {
      console.error("Sale creation failed:", error);
      result = "failed";
    }
  } finally {
    conn.release();
  }

  if (result === "created") {
    // If this bill was started from a staff WhatsApp "sold" report, mark it done.
    const reportId = Number(String(form.get("report_id") ?? ""));
    if (Number.isSafeInteger(reportId) && reportId > 0) {
      await db
        .execute(
          `UPDATE acct_stock_drafts
              SET status = 'DONE', decided_by = ?, decided_at = NOW(), result_note = ?
            WHERE id = ? AND legal_business_id = ? AND action = 'SOLD'
              AND status IN ('PENDING', 'DONE')`,
          [user.id, `Invoice created (sale #${createdId}).`, reportId, user.legal_business_id]
        )
        .catch(() => {});
    }
    // If this bill was made from a website order, remember which bill it became.
    const onlineOrderId = Number(String(form.get("online_order_id") ?? ""));
    if (Number.isSafeInteger(onlineOrderId) && onlineOrderId > 0) {
      await db
        .execute(
          `UPDATE acct_online_orders SET sale_id = ? WHERE id = ? AND legal_business_id = ? AND sale_id IS NULL`,
          [createdId, onlineOrderId, user.legal_business_id]
        )
        .catch(() => {});
      revalidatePath("/accounting/online-orders");
    }
    // A confirmed bill goes to the customer on WhatsApp by itself when automatic sending is on and they agreed
    // to WhatsApp. It runs after the page is answered, so the counter never waits for WhatsApp.
    if (madeHere && mode === "POSTED") {
      const businessId = user.legal_business_id;
      const userId = user.id;
      const saleId = createdId;
      after(() => sendBillOnWhatsApp(businessId, userId, saleId, { onlyAuto: true }).catch((e) => console.error("Automatic bill sending failed", e)));
    }
    // 24 Dec 2026 (automatic set-offs, Ravi Shanker Vidapalapati): a confirmed bill of someone who also sells to us
    // is set off against what we owe them, after the page is answered (the 15-minute run catches any miss).
    if (mode === "POSTED") {
      const businessId = user.legal_business_id;
      const saleId = createdId;
      after(() => autoSettleForDoc(db, businessId, "SALE", saleId));
    }
    revalidatePath(PAGE);
    revalidatePath("/accounting/stock");
    // A confirmed bill opens straight away, and prints there by itself (owner, 2 Dec 2026). Drafts and estimates stay here.
    redirect(mode === "POSTED" ? `/accounting/sales/${createdId}?saved=1` : `${PAGE}?result=created&id=${createdId}`);
  }

  errorRedirect(result);
}

export async function updateSaleAction(
  form: FormData
): Promise<void> {
  const user = await requireAccess("sales");
  const businessId = user.legal_business_id;
  const saleId = Number(form.get("sale_id"));
  const editSoldBy = parseSoldBy(form.get("sold_by"));
  const editHelper = parseHelper(form.get("helper"), typeof editSoldBy === "object" ? editSoldBy : "");
  const branchId = Number(form.get("branch_id"));
  const saleDate = String(form.get("invoice_date") ?? "");
  const customerName = String(form.get("customer_name") ?? "").trim();
  const customerPhone = String(form.get("customer_phone") ?? "").trim();
  const customerTypeIn: "RETAIL" | "WHOLESALE" | undefined =
    form.get("customer_type") === "WHOLESALE" ? "WHOLESALE" : form.get("customer_type") === "RETAIL" ? "RETAIL" : undefined;
  const customerAddress = String(form.get("customer_address") ?? "").trim();
  const remarks = String(form.get("remarks") ?? "").trim();
  const buyer = readBuyerGst(form);

  if (
    !Number.isSafeInteger(saleId) ||
    saleId <= 0 ||
    !Number.isSafeInteger(branchId) ||
    branchId <= 0 ||
    !validDate(saleDate) ||
    customerName.length > 150 ||
    customerPhone.length > 20 ||
    customerAddress.length > 500 ||
    remarks.length > 500
  ) {
    redirect(`${PAGE}?result=invalid-edit`);
  }

  const phone10 = normalizePhone(customerPhone);
  if (customerPhone !== "" && phone10 === null) {
    redirect(`${PAGE}?result=invalid-phone`);
  }
  if (buyer === "bad") {
    redirect(`${PAGE}?result=invalid-gstin`);
  }

  const DIVISION_ID = await divisionOfBranch(businessId, branchId);
  if (DIVISION_ID === null || !canUseBranch(user, DIVISION_ID, branchId)) redirect(`${PAGE}?result=invalid-branch`);

  let lines: SaleLineInput[];
  let preparedLines: Array<{
    variantId: number;
    qty: string;
    qtyMilli: bigint;
    price: string;
    discount: string;
    total: string;
    grossPaise: bigint;
    discountPaise: bigint;
    totalPaise: bigint;
    reason: string | null;
    lot: string | null;
    serial: string | null;
  }>;
  const requestedBySku = new Map<number, bigint>();
  let invoiceDiscount = 0n;
  let shipping = 0n;
  let grandTotal = 0n;

  try {
    lines = JSON.parse(String(form.get("lines_json") ?? "[]"));
    if (
      !Array.isArray(lines) ||
      lines.length === 0 ||
      lines.length > 100
    ) {
      throw new Error("Invalid invoice lines");
    }

    preparedLines = lines.map(line => {
      if (
        !Number.isSafeInteger(line.variantId) ||
        line.variantId <= 0
      ) {
        throw new Error("Invalid SKU");
      }

      const qtyMilli = parseQty(line.quantity);
      const pricePaise = parseAmount(line.price);
      const discountPaise = parseAmount(line.discount || "0");
      const grossPaise = lineGross(pricePaise, qtyMilli);
      if (discountPaise > grossPaise) {
        throw new Error("Discount exceeds line total");
      }

      const reason = (line.overrideReason ?? "").trim();
      if (reason.length > 300) {
        throw new Error("Override reason too long");
      }

      const totalPaise = grossPaise - discountPaise;
      return {
        variantId: line.variantId,
        qty: line.quantity,
        qtyMilli,
        price: moneyFromPaise(pricePaise),
        discount: moneyFromPaise(discountPaise),
        total: moneyFromPaise(totalPaise),
        grossPaise,
        discountPaise,
        totalPaise,
        reason: reason || null,
        lot: String(line.lot ?? "").trim().slice(0, 60) || null,
        serial: String(line.serial ?? "").trim().toUpperCase().slice(0, 30) || null,
      };
    });

    for (const line of preparedLines) {
      requestedBySku.set(
        line.variantId,
        (requestedBySku.get(line.variantId) ?? 0n) +
          line.qtyMilli
      );
    }

    const lineTotal = preparedLines.reduce(
      (sum, line) => sum + line.totalPaise,
      0n
    );
    invoiceDiscount = parseAmount(
      String(form.get("invoice_discount") ?? "0")
    );
    if (invoiceDiscount > lineTotal) {
      throw new Error("Invoice discount exceeds subtotal");
    }
    shipping = parseAmount(String(form.get("shipping_charge") ?? "0"));
    grandTotal = lineTotal - invoiceDiscount + shipping;
  } catch {
    redirect(`${PAGE}?result=invalid-edit&id=${saleId}`);
  }

  // Payments changed on the edit screen: changes / removals of payments already taken, and new ones.
  type PayEdit = { id: number; op: "change" | "remove"; method: string; account: string; amount: bigint; date: string; reference: string };
  type PayNew = { method: string; account: string; amount: bigint; reference: string };
  let payEdits: PayEdit[] = [];
  let payNew: PayNew[] = [];
  try {
    const edits = JSON.parse(String(form.get("payment_edits_json") ?? "[]"));
    const added = JSON.parse(String(form.get("payments_json") ?? "[]"));
    if (!Array.isArray(edits) || !Array.isArray(added) || edits.length > 20 || added.length > 10) throw new Error("bad");
    payEdits = edits.map((e: Record<string, unknown>) => ({
      id: Number(e.id), op: e.remove ? "remove" as const : "change" as const, method: String(e.method ?? ""), account: String(e.account ?? ""),
      amount: e.remove ? 0n : parseAmount(String(e.amount ?? "")), date: String(e.date ?? ""), reference: String(e.reference ?? "").trim().slice(0, 150),
    }));
    payNew = added.map((p: Record<string, unknown>) => ({
      method: String(p.method ?? ""), account: String(p.account ?? ""), amount: parseAmount(String(p.amount ?? "")), reference: String(p.reference ?? "").trim().slice(0, 150),
    })).filter((p) => p.amount > 0n);
    if (payEdits.some((e) => !Number.isSafeInteger(e.id) || e.id <= 0 || (e.op === "change" && e.amount <= 0n))) throw new Error("bad");
    if (payNew.some((p) => !MONEY_METHODS.has(p.method) || !/^(CASH|BANK):\d{1,10}$/.test(p.account))) throw new Error("bad");
  } catch {
    redirect(`${PAGE}?result=invalid-payment&edit=${saleId}`);
  }

  const conn = await db.getConnection();
  let result = "failed";
  let movedToCredit = 0n;

  try {
    await conn.beginTransaction();
    await conn.execute(
      `SELECT id
       FROM acct_legal_businesses
       WHERE id = ?
       FOR UPDATE`,
      [businessId]
    );

    const [headers] = await conn.execute<RowDataPacket[]>(
      `SELECT
         id,
         branch_id,
         location_id,
         status,
         DATE_FORMAT(invoice_date, '%Y-%m-%d') AS invoice_date,
         invoice_no,
         customer_id
       FROM acct_sales_headers
       WHERE legal_business_id = ?
         AND division_id = ?
         AND id = ?
       FOR UPDATE`,
      [businessId, DIVISION_ID, saleId]
    );
    // The bill being changed must be in this person's branches too (not only the branch it moves to).
    const header = headers[0] && canUseBranch(user, DIVISION_ID, Number(headers[0].branch_id)) ? headers[0] : undefined;
    // Review D17 (17 Dec 2026), Ravi Shanker Vidapalapati: a posted bill cannot be moved to a date after today
    // (money-date.ts). A draft may still be prepared ahead.
    if (header && header.status === "POSTED" && paidDateProblem(saleDate, todayInIndia()) !== null) {
      throw new Error("FUTURE_DATE");
    }

    const [inLedger] = header
      ? await conn.execute<RowDataPacket[]>(
          `SELECT id FROM acct_journal_entries
           WHERE legal_business_id = ? AND source_type = 'SALES_INVOICE'
             AND source_id = ? AND status IN ('POSTED', 'REVERSED') LIMIT 1`,
          [businessId, saleId]
        )
      : [[] as RowDataPacket[]];

    // Already in the books? Reverse the old entry first (kept in the books as reversed, nothing deleted);
    // the invoice then posts again with the new values. If the month is closed, nothing is changed.
    let blocked = "";
    if (header && ["DRAFT", "POSTED"].includes(header.status) && inLedger.length > 0) {
      const undone = await autoReverseForEdit(conn, {
        businessId, userId: user.id, sourceType: "SALES_INVOICE", sourceId: saleId,
        reason: `Edited: invoice ${header.invoice_no}`,
      });
      if (!undone.ok) blocked = undone.reason === "period-closed" ? "period-closed" : "failed";
    }

    // Returns point at this bill's item lines; changing the items would break them.
    const [returnsOnBill] = header
      ? await conn.execute<RowDataPacket[]>(
          `SELECT id FROM acct_sales_returns WHERE legal_business_id = ? AND sale_id = ? AND status = 'POSTED' LIMIT 1`,
          [businessId, saleId]
        )
      : [[] as RowDataPacket[]];

    if (!header || !["DRAFT", "POSTED"].includes(header.status)) {
      result = "not-editable";
    } else if (returnsOnBill.length > 0) {
      result = "has-returns";
    } else if (blocked) {
      result = blocked;
    } else if (
      Number(header.branch_id) !== branchId ||
      (header.status === "POSTED" &&
        String(header.invoice_date) !== saleDate)
    ) {
      result = "invalid-edit";
    } else if (header.status === "POSTED" && (editSoldBy === "empty" || editSoldBy === "invalid" || (typeof editSoldBy === "object" && !(await soldByIsValid(conn, businessId, editSoldBy))))) {
      result = "sold-by-missing";
    } else if (editHelper === "invalid" || editHelper === "same" || (typeof editHelper === "number" && !(await soldByIsValid(conn, businessId, { kind: "STAFF", employeeId: editHelper })))) {
      result = "helper-invalid";
    } else {
      if (typeof editSoldBy === "object") await saveSoldBy(conn, businessId, saleId, editSoldBy);
      if (form.has("helper")) await saveHelper(conn, businessId, saleId, typeof editHelper === "number" ? editHelper : null);
      const [oldLines] = await conn.execute<RowDataPacket[]>(
        `SELECT
           id,
           variant_id,
           quantity,
           unit_cost,
           total_cost,
           unit_price,
           discount_amount,
           line_total,
           price_override_reason
         FROM acct_sales_lines
         WHERE legal_business_id = ?
           AND division_id = ?
           AND sale_id = ?
         ORDER BY id
         FOR UPDATE`,
        [businessId, DIVISION_ID, saleId]
      );
      // Payments changed on this screen go in first, so the totals below see them.
      let payProblem = "";
      if (header.status === "POSTED") {
        for (const e of payEdits) {
          const fixed = await fixSalePayment(conn, {
            businessId, userId: user.id, who: user, saleId, invoiceNo: String(header.invoice_no), invoiceDate: String(header.invoice_date), paymentId: e.id,
            op: e.op, method: e.method, account: e.account, amount: e.amount, date: e.date, reference: e.reference, why: "Changed while editing the bill",
          });
          if (!fixed.ok) { payProblem = `payment-${fixed.reason}`; break; }
        }
        const payDate = todayInIndia() < String(header.invoice_date) ? String(header.invoice_date) : todayInIndia();
        for (const p of payProblem ? [] : payNew) {
          const acc = await receivingAccount(conn, businessId, p.method, p.account, user);
          if (!acc) { payProblem = "payment-invalid-account"; break; }
          await insertSalePayment(conn, { businessId, userId: user.id, divisionId: DIVISION_ID, saleId, date: payDate, method: p.method, acc, amount: p.amount, reference: p.reference });
        }
      }
      const [recordedPayments] =
        await conn.execute<RowDataPacket[]>(
          `SELECT id, amount, payment_method
           FROM acct_sales_payments
           WHERE legal_business_id = ?
             AND division_id = ?
             AND sale_id = ?
             AND status = 'RECORDED'
           ORDER BY id
           FOR UPDATE`,
          [businessId, DIVISION_ID, saleId]
        );
      let collected = recordedPayments.reduce(
        (sum, payment) =>
          sum + parseAmount(String(payment.amount)),
        0n
      );

      // Credit from returned items used on this bill is not money received. If the corrected
      // total is smaller than the credit used, give the extra credit back to the return
      // (the customer is still owed it and it can be refunded or used on another bill).
      // Real payments are never touched.
      if (collected > grandTotal) {
        let excess = collected - grandTotal;
        const exchanges = recordedPayments
          .filter((payment) => String(payment.payment_method) === "EXCHANGE")
          .reverse();
        for (const payment of exchanges) {
          if (excess <= 0n) break;
          const amount = parseAmount(String(payment.amount));
          if (amount <= excess) {
            await conn.execute(
              `UPDATE acct_sales_payments SET status = 'VOID', remarks = 'Exchange credit given back (invoice total corrected)' WHERE id = ?`,
              [Number(payment.id)]
            );
            excess -= amount;
            collected -= amount;
          } else {
            await conn.execute(
              `UPDATE acct_sales_payments SET amount = ?, remarks = 'Exchange credit reduced (invoice total corrected)' WHERE id = ?`,
              [moneyFromPaise(amount - excess), Number(payment.id)]
            );
            collected -= excess;
            excess = 0n;
          }
        }
      }

      // Money already received beyond the corrected total is kept as credit we owe the customer.
      let creditBlocked = "";
      if (collected > grandTotal && header.customer_id) {
        const moved = await moveExcessToCustomerCredit(conn, {
          businessId, userId: user.id, saleId, invoiceNo: String(header.invoice_no), divisionId: DIVISION_ID,
          customerId: Number(header.customer_id), excess: collected - grandTotal,
        });
        if (moved.ok) {
          collected -= moved.moved;
          movedToCredit = moved.moved;
        } else creditBlocked = moved.reason;
      }

      if (payProblem) {
        result = payProblem;
      } else if (creditBlocked) {
        result = creditBlocked;
      } else if (collected > grandTotal) {
        result = "payments-exceed-total";
      } else {
        const ids = preparedLines.map(line => line.variantId);
        const placeholders = ids.map(() => "?").join(",");
        const [variants] = await conn.execute<RowDataPacket[]>(
          `SELECT v.id, v.status, v.unit_of_measure,
                  p.status AS product_status
           FROM acct_product_variants v
           JOIN acct_products p
             ON p.legal_business_id = v.legal_business_id
            AND p.division_id = v.division_id
            AND p.id = v.product_id
           WHERE v.legal_business_id = ?
             AND v.division_id = ?
             AND v.id IN (${placeholders})`,
          [businessId, DIVISION_ID, ...ids]
        );

        const existingVariantIds = new Set(
          oldLines.map(line => Number(line.variant_id))
        );
        if (
          variants.length !== preparedLines.length ||
          variants.some(variant =>
            (
              variant.status !== "ACTIVE" ||
              variant.product_status !== "ACTIVE"
            ) &&
            !existingVariantIds.has(Number(variant.id))
          )
        ) {
          result = "invalid-product";
        } else {
          const oldByVariant = new Map<number, {
            qtyMilli: bigint;
            valuePaise: bigint;
          }>();

          for (const line of oldLines) {
            const variantId = Number(line.variant_id);
            const current = oldByVariant.get(variantId) ?? {
              qtyMilli: 0n,
              valuePaise: 0n,
            };
            current.qtyMilli += parseQty(String(line.quantity));

            if (header.status === "POSTED") {
              if (
                line.unit_cost === null ||
                line.total_cost === null
              ) {
                throw new Error(
                  "Posted invoice line has no inventory cost"
                );
              }
              current.valuePaise += parseAmount(
                String(line.total_cost)
              );
            }
            oldByVariant.set(variantId, current);
          }

          const variantCosts = new Map<number, {
            unitCost: string;
            totalCost: string;
          }>();

          if (header.status === "POSTED") {
            for (const line of preparedLines) {
              const variant = variants.find(
                row => Number(row.id) === line.variantId
              );
              if (
                variant?.unit_of_measure !== "METER" &&
                line.qtyMilli % 1000n !== 0n
              ) {
                throw new Error("Whole unit required");
              }

              const [balances] = await conn.execute<RowDataPacket[]>(
                `SELECT
                   COALESCE(SUM(quantity_change), 0) AS quantity,
                   COALESCE(SUM(
                     CASE WHEN quantity_change > 0
                       THEN total_cost ELSE -total_cost END
                   ), 0) AS stock_value
                 FROM acct_stock_movements
                 WHERE legal_business_id = ?
                   AND division_id = ?
                   AND location_id = ?
                   AND variant_id = ?`,
                [
                  businessId,
                  DIVISION_ID,
                  header.location_id,
                  line.variantId,
                ]
              );
              const balance = balances[0];
              const currentQty =
                parseSignedQty(String(balance.quantity));
              const currentValue =
                parseSignedMoney(String(balance.stock_value));
              const restored = oldByVariant.get(line.variantId) ?? {
                qtyMilli: 0n,
                valuePaise: 0n,
              };
              const availableQty = currentQty + restored.qtyMilli;
              const availableValue =
                currentValue + restored.valuePaise;

              if (
                availableQty <
                (requestedBySku.get(line.variantId) ?? 0n)
              ) {
                result = "insufficient-stock";
                break;
              }
              if (availableQty <= 0n || availableValue < 0n) {
                result = "valuation-invalid";
                break;
              }

              const cost4 =
                (availableValue * 100000n + availableQty / 2n) /
                availableQty;
              const unitCost =
                `${cost4 / 10000n}.${String(
                  cost4 % 10000n
                ).padStart(4, "0")}`;
              const totalCost = moneyFromPaise(
                (cost4 * line.qtyMilli + 50000n) / 100000n
              );
              variantCosts.set(line.variantId, {
                unitCost,
                totalCost,
              });
            }
          } else {
            for (const line of preparedLines) {
              const variant = variants.find(
                row => Number(row.id) === line.variantId
              );
              if (
                variant?.unit_of_measure !== "METER" &&
                line.qtyMilli % 1000n !== 0n
              ) {
                throw new Error("Whole unit required");
              }
            }
          }

          if (
            result !== "insufficient-stock" &&
            result !== "valuation-invalid"
          ) {
            const oldSnapshot = oldLines.map(line => ({
              variant_id: Number(line.variant_id),
              quantity: String(line.quantity),
              unit_price: String(line.unit_price),
              discount_amount: String(line.discount_amount),
              line_total: String(line.line_total),
            }));

            const adjustmentDate = new Intl.DateTimeFormat(
              "en-CA",
              {
                timeZone: "Asia/Kolkata",
                year: "numeric",
                month: "2-digit",
                day: "2-digit",
              }
            ).format(new Date());

            if (header.status === "POSTED") {
              for (const line of oldLines) {
                // Back into the same batches the line was sold from.
                await moveBack(conn, {
                  businessId, divisionId: DIVISION_ID, locationId: Number(header.location_id), variantId: Number(line.variant_id),
                  date: adjustmentDate, movementType: "SALES_RETURN", sourceType: "SALES_INVOICE_EDIT", sourceId: saleId,
                  sourceLineId: Number(line.id), qtyMilli: parseQty(String(line.quantity)),
                  unitCost: line.unit_cost === null ? null : String(line.unit_cost),
                  totalPaise: line.total_cost === null ? null : parseAmount(String(line.total_cost)),
                  remarks: `Invoice ${header.invoice_no} edit: reverse previous line`, userId: user.id,
                }, { sourceType: "SALES_INVOICE", sourceId: saleId, sourceLineId: Number(line.id), movementType: "SALE" });
              }
            }

            await conn.execute(
              `DELETE FROM acct_sales_lines
               WHERE legal_business_id = ?
                 AND division_id = ?
                 AND sale_id = ?`,
              [businessId, DIVISION_ID, saleId]
            );

            const subtotal = preparedLines.reduce(
              (sum, line) => sum + line.grossPaise,
              0n
            );
            const lineDiscountTotal = preparedLines.reduce(
              (sum, line) => sum + line.discountPaise,
              0n
            );
            const discountTotal =
              lineDiscountTotal + invoiceDiscount;

            const customer = phone10
              ? await findOrCreateCustomer(conn, {
                  businessId, userId: user.id, name: customerName, phone10,
                  customerType: customerTypeIn, canChangeType: canGiveBillDiscount(user.role),
                })
              : null;

            await conn.execute(
              `UPDATE acct_sales_headers
               SET customer_name = ?,
                   customer_phone = ?,
                   customer_id = ?,
                   customer_address = ?,
                   invoice_date = ?,
                   subtotal = ?,
                   discount_amount = ?,
                   grand_total = ?,
                   shipping_charge = ?,
                   remarks = ?
               WHERE legal_business_id = ?
                 AND division_id = ?
                 AND id = ?`,
              [
                customerName || customer?.full_name || null,
                phone10 ?? null,
                customer?.id ?? null,
                customerAddress || null,
                saleDate,
                moneyFromPaise(subtotal),
                moneyFromPaise(discountTotal),
                moneyFromPaise(grandTotal),
                moneyFromPaise(shipping),
                remarks || null,
                businessId,
                DIVISION_ID,
                saleId,
              ]
            );

            const newSnapshot = [];
            const priceOverrides = await loadPriceOverrides(businessId);
            for (const line of preparedLines) {
              const [minimumRows] =
                await conn.execute<RowDataPacket[]>(
                  `SELECT tl.min_selling_price
                   FROM acct_stock_transfer_lines tl
                   JOIN acct_stock_transfers t
                     ON t.id = tl.transfer_id
                    AND t.legal_business_id = tl.legal_business_id
                    AND t.division_id = tl.division_id
                   WHERE t.legal_business_id = ?
                     AND t.division_id = ?
                     AND t.to_location_id = ?
                     AND t.status = 'RECEIVED'
                     AND tl.variant_id = ?
                   ORDER BY t.received_at DESC, t.id DESC
                   LIMIT 1`,
                  [
                    businessId,
                    DIVISION_ID,
                    header.location_id,
                    line.variantId,
                  ]
                );

              const cost = variantCosts.get(line.variantId);
              const [inserted] =
                await conn.execute<ResultSetHeader>(
                  `INSERT INTO acct_sales_lines (
                     legal_business_id, division_id,
                     sale_id, variant_id, quantity, unit_price,
                     minimum_selling_price, discount_amount,
                     line_total, price_override_reason,
                     unit_cost, total_cost
                   ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                  [
                    businessId,
                    DIVISION_ID,
                    saleId,
                    line.variantId,
                    line.qty,
                    line.price,
                    priceOverrides.get(line.variantId)?.min != null
                      ? String(priceOverrides.get(line.variantId)!.min)
                      : minimumRows.length
                        ? String(minimumRows[0].min_selling_price)
                        : null,
                    line.discount,
                    line.total,
                    line.reason,
                    cost?.unitCost ?? null,
                    cost?.totalCost ?? null,
                  ]
                );
              await saveSaleLot(conn, inserted.insertId, line.lot);

              if (header.status === "POSTED" && cost) {
                await moveOut(conn, {
                  businessId, divisionId: DIVISION_ID, locationId: Number(header.location_id), variantId: line.variantId,
                  date: adjustmentDate, movementType: "SALE", sourceType: "SALES_INVOICE", sourceId: saleId,
                  sourceLineId: inserted.insertId, qtyMilli: line.qtyMilli, unitCost: cost.unitCost,
                  totalPaise: parseAmount(cost.totalCost), remarks: "Corrected retail sale", userId: user.id,
                }, { today: adjustmentDate, unitPricePaise: line.qtyMilli > 0n ? (line.totalPaise * 1000n) / line.qtyMilli : null });
              }

              newSnapshot.push({
                variant_id: line.variantId,
                quantity: line.qty,
                unit_price: line.price,
                discount_amount: line.discount,
                line_total: line.total,
              });
            }

            await applySaleGst(conn, businessId, saleId, buyer);

            await conn.execute(
              `INSERT INTO acct_audit_events (
                 legal_business_id, actor_user_id, action,
                 subject_type, subject_id, details_json
               ) VALUES (?, ?, ?, ?, ?, ?)`,
              [
                businessId,
                user.id,
                "SALES_INVOICE_UPDATED",
                "SALES_INVOICE",
                saleId,
                JSON.stringify({
                  invoice_no: header.invoice_no,
                  status: header.status,
                  previous_lines: oldSnapshot,
                  updated_lines: newSnapshot,
                  grand_total: moneyFromPaise(grandTotal),
                  recorded_payments_preserved: true,
                }),
              ]
            );

            await conn.commit();
            result = "updated";
          }
        }
      }
    }

    if (result !== "updated") {
      await conn.rollback();
    }
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error instanceof BatchError) {
      result = error.kind === "EXPIRED" ? "batch-expired" : error.kind === "ABOVE_MRP" ? "above-mrp" : "insufficient-stock";
    } else if (error instanceof Error && error.message === "FUTURE_DATE") {
      result = "future-date"; // review D17
    } else {
      console.error("Sale update failed:", error);
      result = "failed";
    }
  } finally {
    conn.release();
  }

  if (result === "updated") {
    revalidatePath(PAGE);
    revalidatePath("/accounting/stock");
    revalidatePath(`/accounting/sales/${saleId}`);
    // Next step: the bill, where payment can be taken, changed or removed.
    redirect(`/accounting/sales/${saleId}?pay=${movedToCredit > 0n ? `edited-credit&moved=${moneyFromPaise(movedToCredit)}` : "edited"}`);
  }

  redirect(
    `${PAGE}?result=${encodeURIComponent(result)}&edit=${saleId}`
  );
}

function parseSignedQty(value: string): bigint {
  if (value.startsWith("-")) {
    return -parseQty(value.slice(1));
  }
  if (Number(value) === 0) return 0n;
  return parseQty(value);
}

function parseSignedMoney(value: string): bigint {
  if (value.startsWith("-")) {
    return -parseAmount(value.slice(1));
  }
  return parseAmount(value);
}


/** Closes an estimate nobody bought. Only an unconverted estimate can be voided; nothing else is touched. */
export async function voidEstimateAction(form: FormData): Promise<void> {
  const user = await requireAccess("sales");
  const saleId = Number(form.get("sale_id"));
  if (!Number.isSafeInteger(saleId) || saleId <= 0) redirect("/accounting/invoices");
  const mine = scopeSql(user, "division_id", "branch_id");
  const [res] = await db.execute(
    `UPDATE acct_sales_headers SET status = 'VOID'
      WHERE id = ? AND legal_business_id = ? AND is_estimate = 1 AND status = 'DRAFT'${mine.sql}`,
    [saleId, user.legal_business_id, ...mine.params]
  );
  if ((res as { affectedRows: number }).affectedRows === 1) {
    await db.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
       VALUES (?, ?, 'ESTIMATE_VOIDED', 'SALE', ?, '{}')`,
      [user.legal_business_id, user.id, saleId]
    );
  }
  revalidatePath("/accounting/invoices");
  redirect(`/accounting/sales/${saleId}`);
}

/** Saves or changes the delivery address on a draft, estimate or posted bill. Address is not money, so it can change any time. */
export async function setInvoiceAddressAction(form: FormData): Promise<void> {
  const user = await requireAccess("sales");
  const saleId = Number(form.get("sale_id"));
  const address = String(form.get("address") ?? "").trim().slice(0, 500);
  if (!Number.isSafeInteger(saleId) || saleId <= 0) redirect("/accounting/invoices");
  const mine = scopeSql(user, "division_id", "branch_id");
  await db.execute(
    `UPDATE acct_sales_headers SET customer_address = ?
      WHERE id = ? AND legal_business_id = ? AND status IN ('DRAFT','POSTED')${mine.sql}`,
    [address || null, saleId, user.legal_business_id, ...mine.params]
  );
  revalidatePath(`/accounting/sales/${saleId}`);
  redirect(`/accounting/sales/${saleId}`);
}
