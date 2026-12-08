import { Suspense } from "react";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import type { RowDataPacket } from "mysql2";
import { connection } from "next/server";

import { db } from "@/lib/db";
import styles from "../../shop.module.css";
import { getShopSettings } from "@/lib/shop";
import { loadBrand } from "@/lib/brand";
import BillWatermark from "@/components/BillWatermark";
import BillTerms from "@/components/BillTerms";
import GstInvoiceBlock from "@/components/GstInvoiceBlock";
import BillQrCodes from "@/components/BillQrCodes";
import { loadInvoiceGst } from "@/lib/gst/data";
import { estimateTerms, termsForSale } from "@/lib/bill-terms";
import { normalizePhone } from "@/lib/whatsapp/core";
import { inr2 as inr } from "@/lib/format";
import { saleLineBatches } from "@/lib/batches";


export const metadata: Metadata = { title: "Your bill", robots: { index: false, follow: false } };
type Row = RowDataPacket & Record<string, string | number | null>;
const cell: React.CSSProperties = { padding: "8px 6px", borderBottom: "1px solid #e8e4da", textAlign: "left" };
const right: React.CSSProperties = { ...cell, textAlign: "right" };

async function Content({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  if (!/^[a-f0-9]{32}$/.test(token)) notFound();
  const [heads] = await db.execute<Row[]>(
    `SELECT s.id, s.legal_business_id, s.invoice_no, s.is_estimate, s.estimate_no, s.customer_address, DATE_FORMAT(s.invoice_date, '%d %b %Y') AS d, s.customer_name,
            s.subtotal, s.discount_amount, s.grand_total, s.shipping_charge, s.status,
            b.address_line1, b.address_line2, b.city, b.state, b.postal_code
       FROM acct_invoice_shares sh JOIN acct_sales_headers s ON s.id = sh.sale_id AND s.legal_business_id = sh.legal_business_id
       LEFT JOIN acct_branches b ON b.legal_business_id = s.legal_business_id AND b.division_id = s.division_id AND b.id = s.branch_id
      WHERE sh.token = ?`, [token]
  );
  const h = heads[0];
  const isEstimate = !!h && Number(h.is_estimate) === 1 && h.status === "DRAFT";
  if (!h || (h.status !== "POSTED" && !isEstimate)) notFound();
  const [lines] = await db.execute<Row[]>(
    `SELECT sl.id, p.product_name, v.size_label, v.color_name, sl.quantity, v.unit_of_measure, sl.unit_price, sl.discount_amount, sl.line_total
       FROM acct_sales_lines sl
       JOIN acct_product_variants v ON v.legal_business_id = sl.legal_business_id AND v.division_id = sl.division_id AND v.id = sl.variant_id
       JOIN acct_products p ON p.legal_business_id = v.legal_business_id AND p.division_id = v.division_id AND p.id = v.product_id
      WHERE sl.legal_business_id = ? AND sl.sale_id = ? ORDER BY sl.id`, [h.legal_business_id, h.id]
  );
  // Medicines: batch and expiry of what was sold (tracker 3.17).
  const batchOf = isEstimate ? new Map<number, string>() : await saleLineBatches(db, Number(h.legal_business_id), Number(h.id));
  const [paid] = await db.execute<Row[]>(
    `SELECT COALESCE(SUM(amount), 0) AS paid FROM acct_sales_payments WHERE legal_business_id = ? AND sale_id = ? AND status = 'RECORDED'`,
    [h.legal_business_id, h.id]
  );
  const { whatsapp } = await getShopSettings(Number(h.legal_business_id));
  const brand = await loadBrand(Number(h.legal_business_id));
  const phone = normalizePhone(whatsapp);
  const address = [h.address_line1, h.address_line2, h.city, h.state, h.postal_code].filter(Boolean).join(", ") || brand.place;
  const total = Number(h.grand_total);
  const paidAmt = Number(paid[0]?.paid ?? 0);
  const due = Math.max(0, total - paidAmt);
  const gst = isEstimate ? null : await loadInvoiceGst(db, Number(h.legal_business_id), Number(h.id));

  return (
    <div style={{ maxWidth: 640, margin: "10px auto", position: "relative", zIndex: 1 }}>
      <BillWatermark />
      <div style={{ display: "flex", alignItems: "center", gap: 14, borderBottom: "2px solid var(--indigo)", paddingBottom: 12, marginBottom: 10 }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={brand.logoSmall} alt={`${brand.shopName} logo`} width={64} height={64} />
        <div>
          {brand.shopName !== brand.groupName ? <div style={{ fontWeight: 700, letterSpacing: 0.5, color: "var(--indigo)" }}>{brand.groupName.toUpperCase()}</div> : null}
          <h1 style={{ fontFamily: "var(--font-display), Georgia, serif", fontWeight: 400, color: "var(--indigo)", margin: 0 }}>{brand.shopName}</h1>
          {brand.tagline ? <div className={styles.muted}>{brand.tagline}</div> : null}
        </div>
      </div>
      <p className={styles.muted} style={{ margin: "0 0 4px" }}>{address}{phone ? <> · <a href={`tel:${phone}`}>{whatsapp}</a></> : null}</p>
      <p style={{ margin: "0 0 4px" }}><strong>{isEstimate ? "Estimate" : gst?.kind === "TAX_INVOICE" ? "Tax invoice" : gst?.kind === "BILL_OF_SUPPLY" ? "Bill of supply" : "Bill"} {String(isEstimate ? h.estimate_no ?? h.invoice_no : h.invoice_no)}</strong> · {String(h.d)}</p>
      {(h.customer_name || h.customer_address) && (
        <p style={{ margin: "0 0 12px" }}>
          {h.customer_name ? <strong>{String(h.customer_name)}</strong> : null}
          {h.customer_address ? <><br /><span style={{ whiteSpace: "pre-line" }}>{String(h.customer_address)}</span></> : null}
        </p>
      )}
      {isEstimate && <p style={{ margin: "0 0 12px", fontWeight: 700, color: "#b45309" }}>Estimate only. This is not a bill.</p>}
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead><tr><th style={cell}>Item</th><th style={right}>Qty</th><th style={right}>Amount</th></tr></thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <td style={cell}>{String(l.product_name)}{[l.size_label, l.color_name].filter(Boolean).length ? ` (${[l.size_label, l.color_name].filter(Boolean).join(", ")})` : ""}
                {batchOf.get(Number(l.id)) ? <><br /><span className={styles.muted}>Batch {batchOf.get(Number(l.id))}</span></> : null}
                <br /><span className={styles.muted}>{inr(Number(l.unit_price))} each{Number(l.discount_amount) > 0 ? `, discount ${inr(Number(l.discount_amount))}` : ""}</span></td>
              <td style={right}>{Number(l.quantity)} {String(l.unit_of_measure ?? "")}</td>
              <td style={right}>{inr(Number(l.line_total))}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {Number(h.shipping_charge) > 0 && <p style={{ textAlign: "right", margin: "14px 0 0" }}>Delivery {inr(Number(h.shipping_charge))}</p>}
      <p style={{ textAlign: "right", margin: "14px 0 0" }}>Total <strong style={{ fontSize: 20 }}>{inr(total)}</strong></p>
      {!isEstimate && <p style={{ textAlign: "right", margin: 0 }}>Paid {inr(paidAmt)}</p>}
      {!isEstimate && <p style={{ textAlign: "right", margin: 0 }}>{due > 0 ? <>Balance due <strong>{inr(due)}</strong></> : <strong>Paid in full. Thank you!</strong>}</p>}
      <GstInvoiceBlock gst={gst} />
      <BillTerms text={await termsForSale(db, Number(h.legal_business_id), Number(h.id))} extra={isEstimate ? await estimateTerms(db, Number(h.legal_business_id)) : ""} />
      <BillQrCodes brand={brand} />
      <p style={{ marginTop: 28, fontSize: 18, textAlign: "center", color: "var(--indigo)" }}><strong>{isEstimate ? `Thank you for visiting ${brand.shopName}!` : `Thanks for shopping with ${brand.shopName}!`}</strong></p>
      <p className={styles.muted} style={{ textAlign: "center" }}>
        If anything looks wrong, message us{phone ? <> on <a href={`https://wa.me/${phone.replace(/\D/g, "")}`}>WhatsApp {whatsapp}</a></> : " on WhatsApp"}.
      </p>
    </div>
  );
}

export default function Page(props: { params: Promise<{ token: string }> }) {
  return <Suspense fallback={null}><Content {...props} /></Suspense>;
}
