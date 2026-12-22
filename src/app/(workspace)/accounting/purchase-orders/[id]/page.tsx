import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { getActiveDivisionId } from "@/lib/division-context";
import { loadOrderChoices } from "@/lib/purchase-order-data";
import { normalizePhone } from "@/lib/customer-phone";
import { whatsappLink } from "@/lib/whatsapp/core";
import { todayInIndia } from "@/lib/reports/money";
import { cancelPurchaseOrderAction, closePurchaseOrderAction, receivePurchaseOrderAction } from "@/lib/purchase-order-actions";
import { orderProgress } from "@/lib/purchase-order-progress";
import SubmitButton from "@/components/SubmitButton";
import ConfirmButton from "@/components/ConfirmButton";
import PurchaseOrderForm from "../PurchaseOrderForm";
import { getBrand } from "@/lib/brand";
import { cellTop as cell, box } from "@/lib/ui/styles";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string; error?: string }> };
type Row = RowDataPacket & Record<string, string | number | null>;

const rupees = (p: bigint) => `₹${(p / 100n).toLocaleString("en-IN")}.${String(p % 100n).padStart(2, "0")}`;
const pretty = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
const right: React.CSSProperties = { ...cell, textAlign: "right" };
const SAVED: Record<string, string> = { created: "Order saved.", changed: "Order changed.", cancelled: "Order cancelled.", closed: "Order closed with what was received." };

async function Content({ params, searchParams }: Props) {
  const user = await requireAccess("purchases");
  const brand = await getBrand();
  const businessId = user.legal_business_id;
  const divisionId = await getActiveDivisionId(user);
  const id = Number((await params).id);
  const query = await searchParams;
  if (!Number.isSafeInteger(id) || id <= 0) notFound();

  const [rows] = await db.execute<Row[]>(
    `SELECT o.*, DATE_FORMAT(o.order_date, '%Y-%m-%d') AS od, DATE_FORMAT(o.expected_date, '%Y-%m-%d') AS ed,
            s.supplier_name, s.mobile, s.whatsapp_number, w.location_name, w.location_type, ph.purchase_no
       FROM acct_purchase_orders o
       JOIN acct_suppliers s ON s.id = o.supplier_id
       JOIN acct_inventory_locations w ON w.id = o.location_id
       LEFT JOIN acct_purchase_headers ph ON ph.id = o.purchase_id
      WHERE o.legal_business_id = ? AND o.division_id = ? AND o.id = ?`,
    [businessId, divisionId, id]
  );
  const o = rows[0];
  if (!o) notFound();
  const [lines] = await db.execute<Row[]>(
    `SELECT l.variant_id, l.quantity, l.unit_cost, l.line_amount, v.sku, p.product_name, v.size_label, v.color_name, v.unit_of_measure
       FROM acct_purchase_order_lines l
       JOIN acct_product_variants v ON v.id = l.variant_id
       JOIN acct_products p ON p.id = v.product_id
      WHERE l.order_id = ? ORDER BY l.line_no`,
    [id]
  );
  const total = lines.reduce((s, l) => s + BigInt(Math.round(Number(l.line_amount) * 100)), 0n);
  const open = o.status === "OPEN";
  const waitingForGoods = o.status === "OPEN" || o.status === "PART_RECEIVED";
  // Received = posted purchases made from this order (review PO-01); a draft counts only once it is received.
  const progress = await orderProgress(db, businessId, id);
  const m3 = (m: bigint) => String(Number(m) / 1000);
  let purchases: Row[] = [];
  try {
    [purchases] = await db.execute<Row[]>(
      `SELECT id, purchase_no, supplier_invoice_no, status, DATE_FORMAT(COALESCE(received_date, invoice_date), '%Y-%m-%d') AS d
         FROM acct_purchase_headers WHERE legal_business_id = ? AND purchase_order_id = ? AND status <> 'CANCELLED' ORDER BY id`,
      [businessId, id]
    );
  } catch { purchases = []; }
  const STATUS: Record<string, string> = { OPEN: "Waiting for delivery", PART_RECEIVED: "Partly received", RECEIVED: "Received", CLOSED: "Closed (the rest will not come)", CANCELLED: "Cancelled" };
  const name = (l: Row) => `${l.product_name}${l.size_label ? ` / ${l.size_label}` : ""}${l.color_name ? ` / ${l.color_name}` : ""}`;
  const qty = (v: string | number | null) => String(Number(v));

  const phone = normalizePhone(String(o.whatsapp_number ?? "")) ?? normalizePhone(String(o.mobile ?? ""));
  const message =
    `Hello ${o.supplier_name}, this is ${brand.shopName}. Purchase order ${o.order_no} dated ${pretty(String(o.od))}:\n` +
    lines.map((l) => `• ${name(l)} (${l.sku}) × ${qty(l.quantity)} @ ₹${Number(l.unit_cost)}`).join("\n") +
    `\nTotal ${rupees(total)}.` + (o.ed ? ` Please deliver by ${pretty(String(o.ed))}.` : "") + (o.remarks ? `\n${o.remarks}` : "") + `\nPlease confirm. Thank you!`;

  const choices = open ? await loadOrderChoices(user, divisionId) : null;

  return (
    <main style={{ padding: 16, maxWidth: 900 }}>
      <p><Link href="/accounting/purchase-orders">← Purchase orders</Link></p>
      <h1 style={{ marginBottom: 4 }}>{String(o.order_no)} · {String(o.supplier_name)}</h1>
      <p style={{ color: "#64748b", marginTop: 0 }}>
        {STATUS[String(o.status)] ?? String(o.status)} · ordered {pretty(String(o.od))}
        {o.ed ? ` · expected ${pretty(String(o.ed))}` : ""} · deliver to {String(o.location_name)}{o.location_type === "RETAIL" ? " (shop)" : ""}
      </p>
      {query.saved && SAVED[query.saved] && <p style={{ color: "#166534", fontSize: 17 }}>{SAVED[query.saved]}</p>}
      {query.error && <p style={{ color: "#b91c1c", fontSize: 17 }}>{query.error.slice(0, 300)}</p>}

      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 480 }}>
          <thead><tr><th style={cell}>Item</th><th style={right}>Ordered</th><th style={right}>Received</th><th style={right}>Still to come</th><th style={right}>Price each</th><th style={right}>Amount</th></tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={`${String(l.variant_id)}-${i}`}>
                <td style={cell}>{name(l)}<br /><span style={{ color: "#64748b", fontSize: 13 }}>{String(l.sku)}</span></td>
                <td style={right}>{qty(l.quantity)} {String(l.unit_of_measure).toLowerCase()}</td>
                <td style={right}>{progress[i] ? m3(progress[i].received) : "0"}</td>
                <td style={right}>{o.status === "CLOSED" || o.status === "CANCELLED" ? "—" : progress[i] ? m3(progress[i].open) : qty(l.quantity)}</td>
                <td style={right}>₹{Number(l.unit_cost)}</td>
                <td style={right}>{rupees(BigInt(Math.round(Number(l.line_amount) * 100)))}</td>
              </tr>
            ))}
            <tr><td style={cell} colSpan={5}><strong>Total ordered</strong></td><td style={right}><strong>{rupees(total)}</strong></td></tr>
          </tbody>
        </table>
      </div>
      {o.remarks ? <p>Note: {String(o.remarks)}</p> : null}

      {waitingForGoods && (
        <section style={box}>
          <h2>Next step</h2>
          {/*
           * Author: Ravi Shanker Vidapalapati
           * Change (21 Dec 2026, owner 17:02 "from supplier we will get the invoice why we need to send him the message
           * again"): "Goods arrived" is the next step. Before: "Send to supplier on WhatsApp" came first, as the main
           * button. Now: it is a small optional link below, only for an order the supplier has not had yet.
           */}
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
            <form action={receivePurchaseOrderAction}>
              <input type="hidden" name="order_id" value={id} />
              <SubmitButton label={o.status === "PART_RECEIVED" ? "More goods arrived" : "Goods arrived: make purchase draft"} question="Make a purchase draft for what is still to come? Change the quantities to what really arrived, then receive it." />
            </form>
          </div>
          <p style={{ margin: "10px 0 0", fontSize: 14, color: "#64748b" }}>
            {phone
              ? <>Supplier has not had this order yet? <a target="_blank" rel="noreferrer" href={whatsappLink(`91${phone}`, message)}>Send it on WhatsApp</a> (not needed when you ordered by phone or the bill has come).</>
              : null}
          </p>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginTop: 6 }}>
            {o.status === "PART_RECEIVED" && (
              <form action={closePurchaseOrderAction}>
                <input type="hidden" name="order_id" value={id} />
                <ConfirmButton label="Close the rest" question="The supplier will not send the rest? The order is closed with what was received." />
              </form>
            )}
          </div>
          <p style={{ color: "#64748b" }}>The draft opens with what is still to come. Add the supplier&apos;s bill number and change any quantity to what really arrived, then receive it. The order counts goods only when the purchase is received.</p>
        </section>
      )}

      {purchases.length > 0 && (
        <section style={box}>
          <h2>Purchases from this order</h2>
          <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.8 }}>
            {purchases.map((p) => (
              <li key={String(p.id)}>
                <Link href={`/accounting/purchases/${String(p.id)}`}>{String(p.supplier_invoice_no || p.purchase_no)}</Link>
                {" · "}{p.status === "POSTED" ? `received ${pretty(String(p.d))}` : "waiting for goods (not counted yet)"}
              </li>
            ))}
          </ul>
        </section>
      )}

      {open && choices && (
        <>
          <details style={box}>
            <summary style={{ cursor: "pointer" }}>Change this order</summary>
            <div style={{ marginTop: 12 }}>
              <PurchaseOrderForm
                choices={choices}
                today={todayInIndia()}
                order={{
                  id, supplierId: Number(o.supplier_id), locationId: Number(o.location_id), orderDate: String(o.od), expectedDate: o.ed ? String(o.ed) : "",
                  remarks: String(o.remarks ?? ""),
                  lines: lines.map((l) => ({ variantId: Number(l.variant_id), quantity: String(l.quantity), unitCost: String(l.unit_cost) })),
                }}
              />
            </div>
          </details>
          <form action={cancelPurchaseOrderAction}>
            <input type="hidden" name="order_id" value={id} />
            <ConfirmButton label="Cancel this order" question="Cancel this order? Nothing else changes." />
          </form>
        </>
      )}
    </main>
  );
}
export default function Page(props: Props) {
  return <Suspense fallback={<p>Loading…</p>}><Content {...props} /></Suspense>;
}
