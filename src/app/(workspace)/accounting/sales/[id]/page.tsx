import { randomUUID } from "node:crypto";

import ThermalPrintButton from "@/components/print/ThermalPrintButton";
import { receiptFor } from "@/lib/receipt-data";
import { billSavedInfo } from "@/lib/bill-saved";
import { Notice } from "@/components/ui";
import { receiptSteps } from "@/lib/escpos";
import { Suspense } from "react";
import DocumentHeader from "@/components/DocumentHeader";
import BillTerms from "@/components/BillTerms";
import { estimateTerms, termsForSale } from "@/lib/bill-terms";
import { getBrand } from "@/lib/brand";
import { setInvoiceAddressAction, voidEstimateAction } from "@/lib/sales-actions";
import BillWatermark from "@/components/BillWatermark";
import GstInvoiceBlock from "@/components/GstInvoiceBlock";
import BillQrCodes from "@/components/BillQrCodes";
import { loadInvoiceGst } from "@/lib/gst/data";
import { toNumber } from "@/lib/reports/money";
import LoggedPrintButton from "@/components/LoggedPrintButton";
import { printCount } from "@/lib/document-register";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { saleLineBatches } from "@/lib/batches";
import { requireAccess } from "@/lib/auth";
import { invoiceProfit } from "@/lib/invoice-profit";
import { pointsBalance } from "@/lib/rewards-data";
import { pointsEarned, REWARDS_START_DATE } from "@/lib/rewards-math";
import { useCreditOnSaleAction, useReturnValueOnSaleAction } from "@/lib/customer-credit-actions";
import { customerCreditPaise } from "@/lib/customer-credit";
import { customerBalance } from "@/lib/customer-balance";
import { receiveSalePaymentAction, giveBillDiscountAction, correctSalePaymentAction } from "@/lib/sale-payment-actions";
import { MONEY_METHODS } from "@/lib/sale-payments";
import { canGiveBillDiscount } from "@/lib/access";
import ConfirmButton from "@/components/ConfirmButton";
import { cancelSaleAction } from "@/lib/sale-cancel-actions";
import { setInvoiceMobileAction } from "@/lib/customer-merge-actions";
import ShareBillButton from "@/components/ShareBillButton";
import { autoSendSettings } from "@/lib/wa-auto";
import { normalizePhone } from "@/lib/whatsapp/core";
import { scopeSql } from "@/lib/scope";
import CashCounter from "@/components/accounting/CashCounter";
import { changeBanks } from "@/lib/cash-handover-data";
import { explainWhatsAppError } from "@/lib/bot/wa-errors";
// Author: Ravi Shanker Vidapalapati. Change (14 Dec 2026, tracker 1.55, review 09): "today" is India's date (was UTC's, a day behind before 5:30 am).
import { todayInIndia } from "@/lib/format";

type Props = {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ saved?: string; pay?: string; mobile?: string; share?: string; moved?: string; why?: string }>;
};

const PAY_MESSAGES: Record<string, { ok: boolean; text: string }> = {
  ok: { ok: true, text: "Payment saved." },
  // Tracker 1.70 part 2c (19 Dec 2026): the form's one-time reference and a lost reply.
  already: { ok: true, text: "This payment was already saved. Nothing was saved twice." },
  "needs-check": { ok: false, text: "This form was saved before, but the saved payment differs from it now. Nothing was saved again:" },
  "reload-form": { ok: false, text: "This form is out of date or was not sent whole, so nothing was saved. Please reopen the bill and enter it again." },
  "no-protection": { ok: false, text: "Nothing was saved: duplicate protection (database file 135) is not available. Run it first." },
  unknown: { ok: false, text: "The connection was lost, and it could not yet be confirmed whether the payment was saved. Do NOT take it again yet: reopen this bill in a minute and look at its payments." },
  invalid: { ok: false, text: "Check the amount, method and account." },
  "invalid-account": { ok: false, text: "That receiving account cannot be used." },
  "invalid-date": { ok: false, text: "The payment date cannot be before the invoice date." },
  "too-much": { ok: false, text: "That is more than the amount still due. Add the customer's mobile number to this bill first, then the extra can be kept as credit we owe them." },
  "ok-used": { ok: true, text: "The customer's credit was used on this bill." },
  cancelled: { ok: true, text: "Bill cancelled. Its entries in the books are reversed and the pieces are back in stock." },
  "cancel-why": { ok: false, text: "Write why the bill is being cancelled (a few words)." },
  "cancel-has-returns": { ok: false, text: "Goods were returned on this bill, so it cannot be cancelled. Return the remaining pieces with Returns instead." },
  "cancel-has-setoff": { ok: false, text: "This bill was set off against a supplier bill, and the set-off could not be undone here (the database file 155 may be needed). Undo it on the Both sides page first, then cancel." },
  "cancel-period-closed": { ok: false, text: "This bill or a payment on it is in a closed month, so it cannot be cancelled. Open that month first." },
  "cancel-no-customer": { ok: false, text: "This bill has no customer, so the money cannot be kept as credit. Choose 'Given back' instead." },
  "credit-none": { ok: false, text: "This customer has no credit to use." },
  "ok-return": { ok: true, text: "Return value we owed the customer was used on this bill." },
  "return-none": { ok: false, text: "This customer has no return value left to use." },
  "return-setup": { ok: false, text: "Returns are not fully set up yet (database file 044_exchange is missing). Nothing was saved." },
  "ok-credit": { ok: true, text: "Payment saved. The bill is settled and the extra money is kept as credit we owe this customer (see the customer's page)." },
  "cash-notes": { ok: false, text: "The notes counted do not match the amount. Check the notes given, the change and any change paid by UPI. Nothing was saved." },
  "credit-setup": { ok: false, text: "Customer credit is not set up yet (database file 082_customer_credit is missing). Nothing was saved." },
  "not-posted": { ok: false, text: "Confirm the sale before taking payment." },
  "discount-ok": { ok: true, text: "Discount given. It counts as paid on this bill." },
  "discount-denied": { ok: false, text: "Only the owner or accountant can give a discount." },
  "discount-reason": { ok: false, text: "Write a short reason for the discount." },
  edited: { ok: true, text: "Bill saved. Take a payment below if anything is still due, or change a payment in the list." },
  "edited-credit": { ok: true, text: "Bill saved. It is now less than the money already received, so the extra is kept as credit we owe the customer (pay it back or use it on the next bill from the customer's page)." },
  changed: { ok: true, text: "Payment changed. The old entry is kept in the books as reversed and the corrected one is posted." },
  removed: { ok: true, text: "Payment removed. The old entry is kept in the books as reversed." },
  "change-too-much": { ok: false, text: "The changed amount cannot be more than the bill total less the other payments." },
  "why-needed": { ok: false, text: "Write why the payment is being removed." },
  "not-correctable": { ok: false, text: "This kind of payment (discount, set-off or customer credit) is corrected from its own page." },
  "period-closed": { ok: false, text: "That month is already closed in the books, so the payment cannot be changed." },
  failed: { ok: false, text: "Could not save the payment. Please try again." },
};

const MOBILE_MESSAGES: Record<string, { ok: boolean; text: string }> = {
  saved: { ok: true, text: "Mobile number saved on this bill." },
  invalid: { ok: false, text: "Enter a 10 digit mobile number." },
  "not-allowed": { ok: false, text: "This bill can no longer be changed." },
  failed: { ok: false, text: "Could not save the number. Please try again." },
};

const money = (value: string | number) =>
  Number(value).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const cell: React.CSSProperties = {
  padding: "10px 12px",
  borderBottom: "1px solid #e2e8f0",
  textAlign: "left",
};

async function InvoiceDetails({ params, searchParams }: Props) {
  const user = await requireAccess("sales");
  const { id } = await params;
  const saleId = Number(id);

  if (!Number.isSafeInteger(saleId) || saleId <= 0) {
    notFound();
  }

  const businessId = user.legal_business_id;
  const brand = await getBrand(businessId);
  const mine = scopeSql(user, "s.division_id", "s.branch_id");
  // The bill for the 58 mm Bluetooth printer (only for confirmed bills and estimates).
  const receipt = /^[1-9]\d{0,9}$/.test(String(id)) ? await receiptFor(user.legal_business_id, Number(id), user.id, mine).catch(() => null) : null;
  const query = await searchParams;
  const payResult = query?.pay;
  const mobileResult = query?.mobile;
  const shareResult = query?.share;

  const [headers] = await db.execute<RowDataPacket[]>(
    `SELECT
       s.id,
       s.invoice_no,
       DATE_FORMAT(s.invoice_date, '%Y-%m-%d')
         AS invoice_date,
       s.status,
       s.customer_name,
       s.customer_phone,
       s.customer_id,
       s.customer_address,
       s.is_estimate,
       s.estimate_no,
       s.subtotal,
       s.discount_amount,
       s.grand_total,
       s.shipping_charge,
       s.remarks,
       b.branch_name,
       b.address_line1, b.address_line2, b.city, b.state, b.postal_code
     FROM acct_sales_headers s
     JOIN acct_branches b
       ON b.legal_business_id = s.legal_business_id
      AND b.division_id = s.division_id
      AND b.id = s.branch_id
     WHERE s.legal_business_id = ?
       AND s.id = ?${mine.sql}`,
    [businessId, saleId, ...mine.params]
  );

  if (headers.length !== 1) notFound();

  const invoice = headers[0];
  const isEstimate = Number(invoice.is_estimate) === 1 && invoice.status !== "POSTED";
  const gst = isEstimate ? null : await loadInvoiceGst(db, businessId, Number(invoice.id));
  const docWord = isEstimate ? "Estimate" : gst?.kind === "TAX_INVOICE" ? "Tax invoice" : gst?.kind === "BILL_OF_SUPPLY" ? "Bill of supply" : "Invoice";
  const docNo = isEstimate ? String(invoice.estimate_no ?? invoice.invoice_no) : String(invoice.invoice_no);
  const printedBefore = await printCount(businessId, isEstimate ? "ESTIMATE" : "INVOICE", Number(invoice.id));
  const autoSend = (await autoSendSettings(businessId)).on;
  // Just confirmed at the counter: show "saved", print the bill by itself and say how WhatsApp went.
  const justSaved = query?.saved === "1" && invoice.status === "POSTED";
  const saved = justSaved ? await billSavedInfo(businessId, saleId) : null;
  const shopAddress = [invoice.address_line1, invoice.address_line2, invoice.city, invoice.state, invoice.postal_code].filter(Boolean).join(", ") || brand.place;

  const [items] = await db.execute<RowDataPacket[]>(
    `SELECT
       sl.id,
       p.product_name,
       v.sku,
       v.size_label,
       v.color_name,
       v.unit_of_measure,
       sl.quantity,
       sl.unit_price,
       sl.discount_amount,
       sl.line_total,
       sl.minimum_selling_price,
       sl.price_override_reason,
       sl.total_cost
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
    [businessId, saleId]
  );

  const lotOf = new Map<number, string>();
  try {
    const [lr] = await db.execute<RowDataPacket[]>(
      `SELECT id, lot_no FROM acct_sales_lines WHERE legal_business_id = ? AND sale_id = ? AND lot_no IS NOT NULL AND lot_no <> ''`, [businessId, saleId]);
    for (const r of lr) lotOf.set(Number(r.id), String(r.lot_no));
  } catch { /* no lot column yet */ }
  // Batch and expiry of medicines on this bill (from the stock that left; file 124).
  const batchOf = await saleLineBatches(db, businessId, saleId);

  // What WhatsApp said about the last automatic send of this bill (needs migration 074; skipped without it).
  let waDelivery: { text: string; color: string } | null = null;
  try {
    const [ev] = await db.execute<RowDataPacket[]>(
      `SELECT JSON_UNQUOTE(JSON_EXTRACT(details_json, '$.waId')) AS wa_id, JSON_EXTRACT(details_json, '$.ok') AS ok,
              JSON_UNQUOTE(JSON_EXTRACT(details_json, '$.to')) AS sent_to, JSON_UNQUOTE(JSON_EXTRACT(details_json, '$.template')) AS tpl,
              DATE_FORMAT(DATE_ADD(occurred_at, INTERVAL 330 MINUTE), '%d %b %H:%i') AS at
         FROM acct_audit_events WHERE legal_business_id = ? AND action = 'BILL_AUTO_SEND' AND subject_type = 'SALE' AND subject_id = ?
        ORDER BY id DESC LIMIT 1`, [user.legal_business_id, Number(invoice.id)]);
    const e = ev[0];
    if (e && e.wa_id && e.wa_id !== "null") {
      const [d] = await db.execute<RowDataPacket[]>(`SELECT status, error_code, error_reason FROM acct_wa_delivery WHERE wa_message_id = ?`, [String(e.wa_id)]);
      const st = d[0]?.status ? String(d[0].status) : "";
      waDelivery =
        st === "read" ? { text: `read by the customer (sent ${e.at})`, color: "#166534" }
        : st === "delivered" ? { text: `delivered (sent ${e.at})`, color: "#166534" }
        : st === "failed" ? {
            text: `NOT delivered: ${String(d[0].error_reason ?? "WhatsApp could not deliver it")}${d[0].error_code ? ` (code ${d[0].error_code})` : ""}. ` +
              `It went to the number ${e.sent_to && e.sent_to !== "null" ? String(e.sent_to) : "saved on this bill"}${e.tpl && e.tpl !== "null" ? ` using template ${String(e.tpl)}` : ""}. ` +
              `${explainWhatsAppError(d[0].error_code ? Number(d[0].error_code) : null)} Send it by hand.`.replace(/\s+/g, " "),
            color: "#b91c1c",
          }
        : { text: `handed to WhatsApp ${e.at}, delivery not confirmed yet`, color: "#475569" };
    }
  } catch { /* migration 074 not run yet */ }

  const [payments] = await db.execute<RowDataPacket[]>(
    `SELECT
       pay.id,
       DATE_FORMAT(pay.payment_date, '%Y-%m-%d')
         AS payment_date,
       pay.payment_method,
       pay.payment_account_type,
       pay.payment_account,
       pay.amount,
       pay.payment_reference,
       pay.remarks,
       pay.status,
       pay.bank_account_id,
       pay.cash_account_id,
       CASE
         WHEN pay.bank_account_id IS NOT NULL
           THEN CONCAT(
             bank.bank_name,
             ' ••••',
             bank.account_number_last4
           )
         WHEN pay.cash_account_id IS NOT NULL
           THEN cash.cash_name
         ELSE NULL
       END AS account_name,
       bank.ownership_type AS bank_ownership
     FROM acct_sales_payments pay
     LEFT JOIN acct_bank_accounts bank
       ON bank.legal_business_id = pay.legal_business_id
      AND bank.id = pay.bank_account_id
     LEFT JOIN acct_cash_accounts cash
       ON cash.legal_business_id = pay.legal_business_id
      AND cash.id = pay.cash_account_id
     WHERE pay.legal_business_id = ?
       AND pay.sale_id = ?
     ORDER BY pay.id`,
    [businessId, saleId]
  );

  // Returns tied to this bill (taken back from it, or used as credit on it) and what is still owed to the customer.
  type ReturnRow = { id: number; no: string; date: string; billNo: string; billId: number; value: number; refunded: number; used: Array<{ no: string; id: number; amount: number }>; owed: number; fromThisBill: boolean };
  const returnRows: ReturnRow[] = [];
  if (!isEstimate) {
    try {
      const [rets] = await db.execute<RowDataPacket[]>(
        `SELECT r.id, r.return_no, DATE_FORMAT(r.return_date, '%Y-%m-%d') AS return_date, r.sale_id, h.invoice_no, r.refund_value,
                (SELECT COALESCE(SUM(f.amount), 0) FROM acct_sales_refunds f WHERE f.return_id = r.id AND f.status = 'RECORDED') AS refunded
           FROM acct_sales_returns r
           JOIN acct_sales_headers h ON h.id = r.sale_id AND h.legal_business_id = r.legal_business_id
          WHERE r.legal_business_id = ? AND r.status = 'POSTED'
            AND (r.sale_id = ? OR r.id IN (SELECT exchange_return_id FROM acct_sales_payments
                                            WHERE legal_business_id = ? AND sale_id = ? AND status = 'RECORDED' AND exchange_return_id IS NOT NULL))
          ORDER BY r.id`, [businessId, saleId, businessId, saleId]);
      for (const r of rets) {
        const [uses] = await db.execute<RowDataPacket[]>(
          `SELECT p.sale_id, h.invoice_no, p.amount FROM acct_sales_payments p
             JOIN acct_sales_headers h ON h.id = p.sale_id AND h.legal_business_id = p.legal_business_id
            WHERE p.legal_business_id = ? AND p.exchange_return_id = ? AND p.status = 'RECORDED' ORDER BY p.id`, [businessId, Number(r.id)]);
        const used = uses.map((u) => ({ no: String(u.invoice_no), id: Number(u.sale_id), amount: Number(u.amount) }));
        const value = Number(r.refund_value), refunded = Number(r.refunded);
        const owed = Math.max(0, Math.round((value - refunded - used.reduce((a, u) => a + u.amount, 0)) * 100) / 100);
        returnRows.push({ id: Number(r.id), no: String(r.return_no), date: String(r.return_date), billNo: String(r.invoice_no), billId: Number(r.sale_id), value, refunded, used, owed, fromThisBill: Number(r.sale_id) === saleId });
      }
    } catch { /* returns tables unavailable: show nothing */ }
  }
  const owedToCustomer = returnRows.reduce((a, r) => a + r.owed, 0);

  const collected = payments
    .filter(p => p.status === "RECORDED")
    .reduce((sum, p) => sum + Number(p.amount), 0);

  // Points and coupon used on this bill, and the customer's points. Never stops the page if the tables are missing.
  let rewardLine = "";
  let pointsLine = "";
  if (!isEstimate && invoice.status === "POSTED") {
    try {
      const [rw] = await db.execute<RowDataPacket[]>(
        `SELECT w.points_used, w.points_discount, w.coupon_discount, c.code FROM acct_sale_rewards w
           LEFT JOIN acct_coupons c ON c.id = w.coupon_id WHERE w.legal_business_id = ? AND w.sale_id = ?`, [businessId, saleId]);
      if (rw[0]) {
        const parts: string[] = [];
        if (Number(rw[0].points_used) > 0) parts.push(`${rw[0].points_used} points (₹${money(rw[0].points_discount)})`);
        if (Number(rw[0].coupon_discount) > 0) parts.push(`coupon ${rw[0].code} (₹${money(rw[0].coupon_discount)})`);
        rewardLine = parts.join(" and ");
      }
      if (invoice.customer_id) {
        const pts = await pointsBalance(db, businessId, Number(invoice.customer_id));
        if (pts.retail) {
          const earnedHere = pointsEarned(BigInt(Math.round((Number(invoice.grand_total) - Number(invoice.shipping_charge)) * 100)));
          if (invoice.invoice_date >= REWARDS_START_DATE) pointsLine = `Points earned on this bill: ${earnedHere}. Points balance: ${pts.balance}.`;
        }
      }
    } catch { /* migration 063 not run yet */ }
  }

  const total = Number(invoice.grand_total);
  const showProfit = canGiveBillDiscount(user.role) && !isEstimate && invoice.status === "POSTED";
  const profit = showProfit
    ? invoiceProfit({
        grandTotal: invoice.grand_total,
        shippingCharge: invoice.shipping_charge,
        lateDiscount: payments
          .filter(p => p.status === "RECORDED" && p.payment_method === "DISCOUNT")
          .reduce((sum, p) => sum + Number(p.amount), 0),
        lineCosts: items.map(i => i.total_cost),
        goodsTax: gst ? toNumber(gst.goodsTax) : 0,
      })
    : null;
  const outstanding =
    invoice.status === "POSTED"
      ? Math.max(0, total - collected)
      : 0;

  const changeBankList = await changeBanks(db, businessId);
  const [bankRows] = await db.execute<RowDataPacket[]>(
    `SELECT id, bank_name, account_number_last4
       FROM acct_bank_accounts
      WHERE legal_business_id = ? AND status = 'ACTIVE'
        AND verification_status = 'VERIFIED' AND can_receive = 1
      ORDER BY bank_name, id`,
    [businessId]
  );
  const [cashRows] = await db.execute<RowDataPacket[]>(
    `SELECT id, cash_name FROM acct_cash_accounts
      WHERE legal_business_id = ? AND status = 'ACTIVE'${scopeSql(user, "division_id", "branch_id").sql}
      ORDER BY cash_name, id`,
    [businessId, ...scopeSql(user, "division_id", "branch_id").params]
  );
  const today = todayInIndia();
  const creditAvailable = invoice.customer_id && outstanding > 0
    ? Number(await customerCreditPaise(db, businessId, Number(invoice.customer_id))) / 100
    : 0;
  // Return value we still owe this customer (from any of their bills) can pay what is left here.
  const returnAvailable = invoice.customer_id && outstanding > 0
    ? Number((await customerBalance(db, businessId, Number(invoice.customer_id), false)).returnOwed) / 100
    : 0;

  const paymentStatus =
    invoice.status !== "POSTED"
      ? invoice.status
      : collected <= 0
        ? "UNPAID"
        : outstanding === 0
          ? "PAID"
          : "PARTIAL";

  return (
    <main data-print-sheet style={{
      padding: 24,
      margin: "0 auto",
      maxWidth: 1100,
    }}>
      <BillWatermark />
      <DocumentHeader
        title={`${docWord} ${docNo}`}
        date={String(invoice.invoice_date)}
        shopAddress={shopAddress}
        shopPhone={[brand.shopPhone, brand.ownerPhone].filter(Boolean).join(" / ")}
        customerName={String(invoice.customer_name || "Walk-in customer")}
        customerPhone={invoice.customer_phone ? String(invoice.customer_phone) : undefined}
        customerAddress={invoice.customer_address ? String(invoice.customer_address) : undefined}
        note={isEstimate ? (invoice.status === "VOID" ? "Estimate cancelled" : "Estimate only. This is not a bill.") : undefined}
      />
      <nav className="no-print" style={{ marginBottom: 20, display: "flex", justifyContent: "space-between" }}>
        <Link href="/accounting/invoices">
          ← All Invoices
        </Link>
        <span style={{ display: "flex", gap: 10, alignItems: "center" }}>
          {invoice.status === "POSTED" && !isEstimate && (returnRows.some(r => r.fromThisBill)
            ? <span style={{ color: "#64748b", fontSize: 13 }} title="Items were returned on this bill, so its items cannot be changed">Has returns: correct it with Returns</span>
            : <Link className="btn-link" href={`/accounting/sales?edit=${invoice.id}`}>Edit this bill</Link>
          )}
          <LoggedPrintButton
            docType={isEstimate ? "ESTIMATE" : "INVOICE"}
            sourceId={Number(invoice.id)}
            docRef={docNo}
            printedBefore={printedBefore}
            label={`Print ${docWord.toLowerCase()}`}
          />
        </span>
      </nav>

      <h1>{docWord}: {docNo}</h1>
      {justSaved && (
        <section className="no-print" style={{ display: "grid", gap: 10, padding: 16, margin: "0 0 20px", border: "1px solid #bbf7d0", background: "#f0fdf4", borderRadius: 10 }}>
          <strong style={{ fontSize: 18, color: "#166534" }}>Bill {docNo} saved.</strong>
          {receipt && <ThermalPrintButton pages={[receiptSteps(receipt)]} label={`Print bill ${docNo}`} title={receipt.billNo} auto showAutoChoice />}
          {saved?.autoStatus?.ok ? <Notice tone="ok">Sent to the customer on WhatsApp.</Notice>
            : saved?.autoStatus ? <Notice tone="warn">WhatsApp did not send the bill by itself ({saved.autoStatus.reason || "no reason given"}). Use Send bill on WhatsApp below.</Notice>
            : saved?.autoSend && saved.customerAgreed ? <Notice tone="info">The bill is being sent to the customer on WhatsApp by itself.</Notice>
            : null}
          {saved?.owed && (
            <Notice tone="warn">
              The customer is still owed <strong>₹{saved.owed.amount.toFixed(2)}</strong> from the returned items ({saved.owed.returnNo}).{" "}
              <a href="/accounting/returns">Pay it back now, or leave it as credit</a>
            </Notice>
          )}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {/* A full page load on purpose: it starts a clean billing form. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a className="btn-link" href="/accounting/sales" style={{ fontSize: 16, padding: "10px 18px" }}>Next bill</a>
          </div>
        </section>
      )}
      {Number(invoice.is_estimate) === 1 && invoice.status === "POSTED" && (
        <p className="no-print" style={{ color: "#475569" }}>Converted from estimate {String(invoice.estimate_no)}.</p>
      )}

      <div style={{
        display: "grid",
        gridTemplateColumns:
          "repeat(auto-fit, minmax(190px, 1fr))",
        gap: 12,
        marginBottom: 28,
      }}>
        <div>
          <strong>{docWord} Date</strong>
          <p>{invoice.invoice_date}</p>
        </div>
        <div>
          <strong>Branch</strong>
          <p>{invoice.branch_name}</p>
        </div>
        <div>
          <strong>Customer</strong>
          <p>
            {invoice.customer_id ? (
              <Link href={`/accounting/customers/${invoice.customer_id}`}>
                {invoice.customer_name || "Customer"}
              </Link>
            ) : (
              invoice.customer_name || "Walk-in"
            )}
          </p>
          <p>{invoice.customer_phone || "No mobile"}</p>
          {receipt?.soldBy ? <p>Sold by: <strong>{receipt.soldBy}</strong></p> : null}
          {["DRAFT", "POSTED"].includes(String(invoice.status)) && (
            <form action={setInvoiceMobileAction} className="no-print" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input type="hidden" name="sale_id" value={invoice.id} />
              <input
                name="phone"
                inputMode="numeric"
                maxLength={20}
                placeholder="10 digit mobile"
                defaultValue={invoice.customer_phone ?? ""}
                aria-label="Mobile number"
                style={{ padding: "8px 10px", fontSize: 16, width: 170 }}
              />
              <button type="submit" className="btn-link btn-link-small" style={{ cursor: "pointer" }}>
                {invoice.customer_phone ? "Change mobile" : "Add mobile"}
              </button>
            </form>
          )}
          {invoice.customer_address ? <p style={{ whiteSpace: "pre-line" }}>{String(invoice.customer_address)}</p> : <p className="no-print" style={{ color: "#64748b" }}>No address</p>}
          {["DRAFT", "POSTED"].includes(String(invoice.status)) && (
            <form action={setInvoiceAddressAction} className="no-print" style={{ display: "grid", gap: 6, maxWidth: 360, marginBottom: 8 }}>
              <input type="hidden" name="sale_id" value={invoice.id} />
              <textarea name="address" rows={2} maxLength={500} defaultValue={String(invoice.customer_address ?? "")} placeholder="Delivery address" aria-label="Customer address" style={{ padding: "8px 10px", fontSize: 16 }} />
              <button type="submit" className="btn-link btn-link-small" style={{ cursor: "pointer", justifySelf: "start" }}>
                {invoice.customer_address ? "Change address" : "Add address"}
              </button>
            </form>
          )}
          {receipt && !justSaved && (
            <div className="no-print" style={{ marginTop: 8 }}>
              <ThermalPrintButton pages={[receiptSteps(receipt)]} label="Print on the small printer" title={receipt.billNo} />
            </div>
          )}
          {(invoice.status === "POSTED" || (Number(invoice.is_estimate) === 1 && invoice.status === "DRAFT")) && (
            <div className="no-print" style={{ marginTop: 8 }}>
              <ShareBillButton
                saleId={Number(invoice.id)}
                label={Number(invoice.is_estimate) === 1 && invoice.status === "DRAFT" ? "Send estimate on WhatsApp" : "Send bill on WhatsApp"}
                auto={autoSend}
                style={{ fontSize: 16, padding: "10px 18px" }}
                disabled={!normalizePhone(String(invoice.customer_phone ?? ""))}
              />
              {!normalizePhone(String(invoice.customer_phone ?? "")) && <span style={{ color: "#64748b" }}> Add a mobile number first.</span>}
            </div>
          )}
          {waDelivery && (
            <p className="no-print" style={{ color: waDelivery.color, margin: "6px 0" }}>WhatsApp: {waDelivery.text} <Link href="/accounting/chatbot/log">See the full message log</Link></p>
          )}
          {shareResult && <p role="status" className="no-print" style={{ color: "#b91c1c" }}>{shareResult.slice(0, 200)}</p>}
          {mobileResult && MOBILE_MESSAGES[mobileResult] && (
            <p role="status" className="no-print" style={{ color: MOBILE_MESSAGES[mobileResult].ok ? "#166534" : "#b91c1c" }}>
              {MOBILE_MESSAGES[mobileResult].text}
            </p>
          )}
        </div>
        <div>
          <strong>Status</strong>
          <p>{isEstimate ? (invoice.status === "VOID" ? "ESTIMATE / VOID" : "ESTIMATE") : invoice.status === "VOID" ? "CANCELLED" : `${invoice.status} / ${paymentStatus}`}</p>
        </div>
      </div>

      <h2>{docWord} Items</h2>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%" }}>
          <thead>
            <tr>
              {[
                "Product",
                "SKU",
                "Size / Colour",
                "Quantity",
                "Rate",
                "Discount",
                "Total",
              ].map(x => <th key={x} style={cell} className={x === "SKU" ? "no-print" : undefined}>{x}</th>)}
            </tr>
          </thead>
          <tbody>
            {items.map(item => (
              <tr key={item.id}>
                <td style={cell}>{item.product_name}{lotOf.get(Number(item.id)) && <><br /><small style={{ color: "#64748b" }}>Lot: {lotOf.get(Number(item.id))}</small></>}{batchOf.get(Number(item.id)) && <><br /><small style={{ color: "#64748b" }}>Batch {batchOf.get(Number(item.id))}</small></>}</td>
                {/* The customer's printed bill shows name, size and colour only (owner, 4 Dec 2026). */}
                <td style={cell} className="no-print">{item.sku}</td>
                <td style={cell}>
                  {item.size_label || "—"}
                  {" / "}
                  {item.color_name || "—"}
                </td>
                <td style={cell}>
                  {Number(item.quantity)}{" "}
                  {item.unit_of_measure}
                </td>
                <td style={cell}>₹{money(item.unit_price)}</td>
                <td style={cell}>
                  ₹{money(item.discount_amount)}
                </td>
                <td style={cell}>₹{money(item.line_total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <section style={{
        marginTop: 24,
        maxWidth: 450,
        marginLeft: "auto",
      }}>
        <p>Subtotal: ₹{money(invoice.subtotal)}</p>
        <p>Discount: ₹{money(invoice.discount_amount)}</p>
        {rewardLine && <p style={{ color: "#475569", fontSize: 13 }}>Includes {rewardLine}.</p>}
        {Number(invoice.shipping_charge) > 0 && <p>Delivery: ₹{money(invoice.shipping_charge)}</p>}
        <h2>{isEstimate ? "Estimate Total" : "Invoice Total"}: ₹{money(total)}</h2>
      </section>

      <GstInvoiceBlock gst={gst} />

      {pointsLine && <p style={{ textAlign: "right", color: "#475569" }}>{pointsLine}</p>}

      {profit && (
        <section className="no-print" style={{ marginTop: 16, maxWidth: 450, marginLeft: "auto", padding: 12, border: "1px solid #e2e8f0", borderRadius: 8, background: "#f8fafc" }}>
          <strong>Profit on this bill (owner and accountant only)</strong>
          <p style={{ margin: "6px 0" }}>Sale value (without delivery): ₹{money(profit.saleValue)}</p>
          <p style={{ margin: "6px 0" }}>Cost of the items: ₹{money(profit.cost)}</p>
          <p style={{ margin: "6px 0", fontWeight: 700, color: profit.profit < 0 ? "#b91c1c" : "#166534" }}>
            Profit: ₹{money(profit.profit)}{profit.percent !== null && ` (${profit.percent}%)`}
          </p>
          {profit.costMissing && <p style={{ margin: "6px 0", color: "#92400e" }}>Some items have no cost recorded, so this profit is too high.</p>}
        </section>
      )}

      {!isEstimate && (
      <>
      <h2 id="payments">Payment Details</h2>

      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%" }}>
          <thead>
            <tr>
              {[
                "Date",
                "Method",
                "Receiving Account",
                "Amount",
                "Reference",
                "Status",
                "",
              ].map(x => <th key={x} style={cell}>{x}</th>)}
            </tr>
          </thead>
          <tbody>
            {payments.map(payment => (
              <tr key={payment.id}>
                <td style={cell}>{payment.payment_date}</td>
                <td style={cell}>{payment.payment_method === "DISCOUNT" ? "Discount given" : payment.payment_method === "SET_OFF" ? "Set off (they sell to us too)" : payment.payment_method === "EXCHANGE" ? "Exchange credit (returned items)" : payment.payment_method}</td>
                <td style={cell}>
                  {payment.payment_method === "DISCOUNT" || payment.payment_method === "SET_OFF" || payment.payment_method === "EXCHANGE" || payment.payment_method === "CREDIT" ? "—" : (payment.account_name || "Not allocated")}
                  {payment.bank_ownership === "INVESTOR" &&
                    " (Investor account)"}
                </td>
                <td style={cell}>₹{money(payment.amount)}</td>
                <td style={cell}>
                  {payment.payment_reference || "—"}
                </td>
                <td style={cell}>
                  {payment.status === "VOID" ? "Removed" : payment.status}
                  {payment.remarks ? <div style={{ color: "#64748b", fontSize: 12 }}>{String(payment.remarks)}</div> : null}
                </td>
                <td style={{ ...cell, minWidth: 150 }}>
                  {invoice.status === "POSTED" && payment.status === "RECORDED" && (MONEY_METHODS.has(String(payment.payment_method)) || payment.payment_method === "EXCHANGE") ? (
                    <details className="no-print">
                      <summary style={{ cursor: "pointer", color: "#1d4ed8" }}>{payment.payment_method === "EXCHANGE" ? "Give back to the return" : "Change or remove"}</summary>
                      <div style={{ display: "grid", gap: 10, marginTop: 8, minWidth: 260 }}>
                        {payment.payment_method !== "EXCHANGE" && (
                          <form action={correctSalePaymentAction} style={{ display: "grid", gap: 6 }}>
                            <input type="hidden" name="sale_id" value={invoice.id} />
                            <input type="hidden" name="payment_id" value={payment.id} />
                            <input type="hidden" name="op" value="change" />
                            <label>Amount (₹)<input name="amount" inputMode="decimal" defaultValue={Number(payment.amount).toFixed(2)} required style={{ width: "100%" }} /></label>
                            <label>How they paid
                              <select name="method" defaultValue={String(payment.payment_method)} style={{ width: "100%" }}>
                                <option value="CASH">Cash</option><option value="UPI">UPI</option><option value="BANK_TRANSFER">Bank transfer</option><option value="CARD">Card</option>
                              </select>
                            </label>
                            <label>Money went into
                              <select name="account" defaultValue={payment.cash_account_id ? `CASH:${payment.cash_account_id}` : `BANK:${payment.bank_account_id}`} style={{ width: "100%" }}>
                                {cashRows.map(c => <option key={`c${c.id}`} value={`CASH:${c.id}`}>Cash: {c.cash_name}</option>)}
                                {bankRows.map(b => <option key={`b${b.id}`} value={`BANK:${b.id}`}>Bank: {b.bank_name} ••••{b.account_number_last4}</option>)}
                              </select>
                            </label>
                            <label>Date<input type="date" name="payment_date" defaultValue={payment.payment_date} min={invoice.invoice_date} max={today} required style={{ width: "100%" }} /></label>
                            <label>Reference<input name="reference" defaultValue={String(payment.payment_reference ?? "")} maxLength={150} style={{ width: "100%" }} /></label>
                            <button type="submit" className="btn-link btn-link-primary" style={{ cursor: "pointer" }}>Save change</button>
                          </form>
                        )}
                        <form action={correctSalePaymentAction} style={{ display: "grid", gap: 6, borderTop: "1px solid #e2e8f0", paddingTop: 8 }}>
                          <input type="hidden" name="sale_id" value={invoice.id} />
                          <input type="hidden" name="payment_id" value={payment.id} />
                          <input type="hidden" name="op" value="remove" />
                          <label>{payment.payment_method === "EXCHANGE" ? "Why give it back?" : "Why remove it?"}<input name="why" required minLength={3} maxLength={200} placeholder={payment.payment_method === "EXCHANGE" ? "e.g. customer wants a refund instead" : "e.g. entered twice"} style={{ width: "100%" }} /></label>
                          <ConfirmButton label={payment.payment_method === "EXCHANGE" ? "Give back to the return" : "Remove payment"} question={payment.payment_method === "EXCHANGE" ? "Give this exchange credit back to the return? The bill will show it as still due." : "Remove this payment? The bill will show it as still due, and the book entry is reversed."} />
                        </form>
                      </div>
                    </details>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div style={{
        display: "grid",
        gridTemplateColumns:
          "repeat(auto-fit, minmax(180px, 1fr))",
        gap: 12,
        marginTop: 24,
      }}>
        <div>
          <strong>Invoice Total</strong>
          <p>₹{money(total)}</p>
        </div>
        <div>
          <strong>Collected</strong>
          <p>₹{money(collected)}</p>
        </div>
        <div>
          <strong>Outstanding</strong>
          <p>₹{money(outstanding)}</p>
        </div>
      </div>

      {returnRows.length > 0 && (
        <>
          <h2>Returns on this bill</h2>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%" }}>
              <thead>
                <tr>
                  {["Return", "Date", "From bill", "Value", "Paid back", "Used on bills", "We owe the customer"].map(x => <th key={x} style={cell}>{x}</th>)}
                </tr>
              </thead>
              <tbody>
                {returnRows.map(r => (
                  <tr key={r.id}>
                    <td style={cell}>{r.no}</td>
                    <td style={cell}>{r.date}</td>
                    <td style={cell}>{r.fromThisBill ? "This bill" : <Link href={`/accounting/sales/${r.billId}`}>{r.billNo}</Link>}</td>
                    <td style={cell}>₹{money(r.value)}</td>
                    <td style={cell}>₹{money(r.refunded)}</td>
                    <td style={cell}>
                      {r.used.length === 0 ? "—" : r.used.map(u => (
                        <div key={u.id}>{u.id === saleId ? "This bill" : <Link href={`/accounting/sales/${u.id}`}>{u.no}</Link>}: ₹{money(u.amount)}</div>
                      ))}
                    </td>
                    <td style={{ ...cell, fontWeight: 700, color: r.owed > 0 ? "#b45309" : undefined }}>₹{money(r.owed)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p style={{ fontWeight: 700, color: owedToCustomer > 0 ? "#b45309" : "#166534" }}>
            {owedToCustomer > 0
              ? `We still owe this customer ₹${money(owedToCustomer)} for these returns. It can be paid back or used on a new bill (Returns page).`
              : "Nothing is owed to the customer for these returns."}
          </p>
        </>
      )}

      </>
      )}

      {invoice.remarks && (
        <p>Remarks: {invoice.remarks}</p>
      )}

      <BillTerms text={await termsForSale(db, businessId, Number(invoice.id))} extra={isEstimate ? await estimateTerms(db, businessId) : ""} />
      <BillQrCodes brand={brand} />

      {payResult && PAY_MESSAGES[payResult] && (
        <p
          role="status"
          className="no-print"
          style={{ color: PAY_MESSAGES[payResult].ok ? "#166534" : "#b91c1c", marginTop: 16 }}
        >
          {PAY_MESSAGES[payResult].text}{(payResult === "needs-check" || payResult === "failed") && query?.why ? ` ${query.why.slice(0, 300)}` : ""}
        </p>
      )}

      {isEstimate && invoice.status === "DRAFT" && (
        <div className="no-print" style={{ background: "#eff6ff", padding: 14, borderRadius: 8, margin: "16px 0" }}>
          <p style={{ marginTop: 0 }}>This is an estimate. No stock has moved and no payment is taken. If the customer buys, convert it. If not, void it.</p>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
            <a href={`/accounting/sales?edit=${invoice.id}`} className="btn-link btn-link-primary" style={{ fontSize: 17, padding: "12px 20px" }}>
              Convert to invoice
            </a>
            <form action={voidEstimateAction}>
              <input type="hidden" name="sale_id" value={invoice.id} />
              <ConfirmButton label="Void this estimate" question="Void this estimate? The customer did not buy. It stays on record as void." className="btn-link" />
            </form>
          </div>
        </div>
      )}

      {invoice.status === "VOID" && !isEstimate && (
        <p className="no-print" role="status" style={{ background: "#fef2f2", color: "#991b1b", padding: 12, borderRadius: 8, fontWeight: 600 }}>
          This bill is cancelled. It stays on record only; it is not counted in sales, stock or the customer&rsquo;s balance.
        </p>
      )}

      {invoice.status === "DRAFT" && !isEstimate && (
        <p className="no-print" style={{ background: "#fff7ed", padding: 12, borderRadius: 8 }}>
          This bill is only a draft: stock has not moved and no payment can be taken yet.{" "}
          <a href={`/accounting/sales?edit=${invoice.id}`} className="btn-link btn-link-primary">
            Confirm sale
          </a>
        </p>
      )}

      {outstanding > 0 && (
        <p className="no-print" style={{ margin: "16px 0" }}>
          <a href="#take-payment" className="btn-link btn-link-primary">
            ₹{money(outstanding)} is still due. Take payment
          </a>
        </p>
      )}

      {outstanding > 0 && returnAvailable > 0 && (
        <form action={useReturnValueOnSaleAction} className="no-print" style={{ margin: "16px 0", padding: 14, background: "#eff6ff", border: "1px solid #93c5fd", borderRadius: 10, maxWidth: 560 }}>
          <input type="hidden" name="sale_id" value={invoice.id} />
          <p style={{ margin: "0 0 10px" }}>
            We owe this customer <strong>₹{money(returnAvailable)}</strong> for returned items. Use ₹{money(Math.min(returnAvailable, outstanding))} of it to pay this bill?
            {returnAvailable > outstanding && <> The other ₹{money(returnAvailable - outstanding)} stays owed to them.</>}
          </p>
          <button type="submit" className="btn-link btn-link-primary" style={{ cursor: "pointer" }}>Use return value</button>
        </form>
      )}

      {outstanding > 0 && creditAvailable > 0 && (
        <form action={useCreditOnSaleAction} className="no-print" style={{ margin: "16px 0", padding: 14, background: "#eff6ff", border: "1px solid #93c5fd", borderRadius: 10, maxWidth: 560 }}>
          <input type="hidden" name="sale_id" value={invoice.id} />
          <p style={{ margin: "0 0 10px" }}>
            This customer has <strong>₹{money(creditAvailable)}</strong> credit with us. Use ₹{money(Math.min(creditAvailable, outstanding))} of it on this bill?
          </p>
          <button type="submit" className="btn-link btn-link-primary" style={{ cursor: "pointer" }}>Use customer credit</button>
        </form>
      )}

      {outstanding > 0 && (
        <section
          id="take-payment"
          className="no-print"
          style={{
            marginTop: 24,
            padding: 18,
            border: "1px solid #cbd5e1",
            borderRadius: 10,
            background: "#fff",
          }}
        >
          <h2 style={{ marginTop: 0 }}>Take payment (₹{money(outstanding)} still due)</h2>
          <p style={{ color: "#64748b", marginTop: 0 }}>If the customer pays more than is due, the extra is kept as credit we owe them.</p>
          {cashRows.length + bankRows.length === 0 && (
            <p role="alert" style={{ color: "#b91c1c" }}>
              No cash or bank account is set up to receive money. Add one first (Setup, then Cash accounts or Bank accounts), then come back here.
            </p>
          )}
          <form
            action={receiveSalePaymentAction}
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
              gap: 14,
              alignItems: "end",
            }}
          >
            {/* Tracker 1.70 part 2c: one-time reference, so a double press or a lost reply never takes the money twice. */}
            <input type="hidden" name="submit_token" value={randomUUID()} />
            <input type="hidden" name="sale_id" value={invoice.id} />
            <label>
              Amount received (₹)
              <input
                name="amount"
                inputMode="decimal"
                defaultValue={outstanding.toFixed(2)}
                required
                style={{ width: "100%" }}
              />
            </label>
            <label>
              How did they pay?
              <select name="method" defaultValue="CASH" style={{ width: "100%" }}>
                <option value="CASH">Cash</option>
                <option value="UPI">UPI</option>
                <option value="BANK_TRANSFER">Bank transfer</option>
                <option value="CARD">Card</option>
              </select>
            </label>
            <label>
              Money went into
              <select name="account" required style={{ width: "100%" }}>
                {cashRows.map(c => (
                  <option key={`c${c.id}`} value={`CASH:${c.id}`}>
                    Cash: {c.cash_name}
                  </option>
                ))}
                {bankRows.map(b => (
                  <option key={`b${b.id}`} value={`BANK:${b.id}`}>
                    Bank: {b.bank_name} ••••{b.account_number_last4}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Date
              <input
                type="date"
                name="payment_date"
                defaultValue={today}
                min={invoice.invoice_date}
                required
                style={{ width: "100%" }}
              />
            </label>
            <label>
              Reference (optional)
              <input name="reference" maxLength={150} placeholder="UPI ref, cheque no." style={{ width: "100%" }} />
            </label>
            <div style={{ gridColumn: "1 / -1" }}>
              <CashCounter
                direction="IN"
                person="customer"
                banks={changeBankList}
                amountField="amount"
                cashWhen={{ field: "account", prefix: "CASH:" }}
                name="cash_notes"
              />
            </div>
            <button type="submit" className="btn-link btn-link-primary" style={{ cursor: "pointer", justifyContent: "center" }}>
              Save payment
            </button>
          </form>
          <p style={{ color: "#64748b", marginBottom: 0 }}>
            Cash goes into a cash account, UPI, card and bank transfer into a bank account.
          </p>
          {canGiveBillDiscount(user.role) && (
            <form
              action={giveBillDiscountAction}
              style={{ marginTop: 20, paddingTop: 16, borderTop: "1px solid #e2e8f0", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 14, alignItems: "end" }}
            >
              <input type="hidden" name="sale_id" value={invoice.id} />
              <strong style={{ gridColumn: "1 / -1" }}>Customer is a little short? Give a discount to close this bill</strong>
              <label>
                Discount (₹)
                <input name="amount" inputMode="decimal" required placeholder="50" style={{ width: "100%" }} />
              </label>
              <label>
                Reason
                <input name="reason" required minLength={3} maxLength={250} placeholder="Customer short by 50" style={{ width: "100%" }} />
              </label>
              <ConfirmButton
                label="Give discount"
                question="Give this discount? It counts as paid on the bill and is shown as a discount in your reports."
                className="btn-link btn-link-primary"
              />
            </form>
          )}
        </section>
      )}

      {user.role === "GROUP_OWNER" && !isEstimate && (invoice.status === "POSTED" || invoice.status === "DRAFT") && (() => {
        const moneyTaken = payments
          .filter(p => p.status === "RECORDED" && ["CASH", "UPI", "CARD", "BANK_TRANSFER"].includes(String(p.payment_method)))
          .reduce((sum, p) => sum + Number(p.amount), 0);
        const blocked = returnRows.some(r => r.fromThisBill)
          ? "Goods were returned on this bill, so it cannot be cancelled. Return the remaining pieces with Returns instead."
          : payments.some(p => p.status === "RECORDED" && String(p.payment_method) === "SET_OFF")
            ? "This bill was set off against a supplier bill. Undo the set-off first, then it can be cancelled."
            : "";
        return (
          <details className="no-print" style={{ marginTop: 28, border: "1px solid #fecaca", borderRadius: 10, padding: "10px 14px", background: "#fff" }}>
            <summary style={{ cursor: "pointer", color: "#b91c1c", fontWeight: 600 }}>Cancel this whole bill</summary>
            {blocked ? <p style={{ color: "#92400e" }}>{blocked}</p> : (
              <form action={cancelSaleAction} style={{ display: "grid", gap: 10, marginTop: 10, maxWidth: 560 }}>
                <input type="hidden" name="sale_id" value={invoice.id} />
                <p style={{ margin: 0, color: "#475569" }}>
                  Nothing is deleted: the bill stays on record as <strong>Cancelled</strong>.
                  {invoice.status === "POSTED" ? " Its entries in the books are reversed, the pieces go back into stock, and points or customer credit used on it come back." : ""}
                </p>
                <label style={{ display: "grid", gap: 4 }}>
                  <span style={{ fontWeight: 600 }}>Why is it cancelled?</span>
                  <input name="why" required minLength={3} maxLength={250} placeholder="Billed by mistake / customer did not take the goods" style={{ padding: 8 }} />
                </label>
                {moneyTaken > 0 && (
                  <fieldset style={{ border: "1px solid #e2e8f0", borderRadius: 8, padding: 10 }}>
                    <legend style={{ fontWeight: 600 }}>₹{money(moneyTaken)} was received on this bill</legend>
                    <label style={{ display: "block", marginBottom: 6 }}>
                      <input type="radio" name="money" value="refund" defaultChecked /> Given back to the customer (the payment is removed)
                    </label>
                    <label style={{ display: "block", opacity: invoice.customer_id ? 1 : 0.5 }}>
                      <input type="radio" name="money" value="credit" disabled={!invoice.customer_id} /> Keep it as credit for the customer (for the next bill)
                      {!invoice.customer_id ? " · needs a customer on the bill" : ""}
                    </label>
                  </fieldset>
                )}
                <ConfirmButton
                  label="Cancel this bill"
                  question={`Cancel bill ${docNo}? This cannot be undone. The bill stays on record as cancelled.`}
                  className="btn-link"
                />
              </form>
            )}
          </details>
        );
      })()}

      <nav className="no-print" style={{ marginTop: 24, display: "flex", gap: 12, flexWrap: "wrap" }}>
        <Link href="/accounting/returns">Return or refund</Link>
        <Link href="/accounting/sales">New sale</Link>
      </nav>
    </main>
  );
}

export default function InvoiceDetailsPage(props: Props) {
  return (
    <Suspense fallback={<p>Loading invoice…</p>}>
      <InvoiceDetails {...props} />
    </Suspense>
  );
}
