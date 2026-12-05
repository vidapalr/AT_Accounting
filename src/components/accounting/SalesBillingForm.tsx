
"use client";
import CashCounter from "@/components/accounting/CashCounter";
import type { NoteCounts } from "@/lib/cash-notes";

import RewardsGuide from "@/components/RewardsGuide";
import { priceForQuantity, type TierPrices } from "@/lib/qty-price";
import { useEffect, useMemo, useState } from "react";
import { useFormStatus } from "react-dom";
import { previewRewardsAction, type RewardPreview } from "@/lib/rewards-actions";
import { useSearchParams } from "next/navigation";
import styles from "./SalesBillingForm.module.css";
import { scannedCode } from "@/lib/escpos";
import {
  createSaleAction,
  updateSaleAction,
} from "@/lib/sales-actions";

/** A submit button that locks while the bill is being saved, so a double tap cannot save it twice. */
function SubmitBtn({ children, disabled, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" {...rest} disabled={disabled || pending}>
      {pending ? "Saving..." : children}
    </button>
  );
}

type Branch = {
  id: number;
  name: string;
};

type ProductOption = {
  id: number;
  branchId: number;
  name: string;
  sku: string;
  /** The barcode printed on its sticker (scanned into the scan box). */
  barcode?: string | null;
  unit: string;
  available: number;
  active: boolean;
  minPrice: number | null;
  suggestedPrice: number | null;
  offer?: { name: string; offPerUnit: number } | null;
  /** Lot names recently received for this item, to pick from when billing. */
  lots?: string[];
  /** Set only for items tracked piece by piece: the codes of pieces in stock. */
  serials?: string[] | null;
  tiers?: TierPrices;
};

type SaleRow = {
  key: number;
  variantId: number;
  quantity: string;
  price: string;
  discount: string;
  reason: string;
  lot: string;
  serial: string;
};

type PaymentRow = {
  key: number;
  method: string;
  amount: string;
  reference: string;
  account: string;
  notesIn?: NoteCounts;
  notesOut?: NoteCounts;
  /** Notes counted for this cash payment, with change in notes or by UPI (CashCounter). */
  cashNotes?: string;
};

type PaymentAccountOption = {
  value: string;
  label: string;
};

type InitialInvoice = {
  id: number;
  /** "OWNER" or "E:<staff id>" (who sold it). */
  soldBy?: string;
  /** "" or "E:<staff id>": a second staff member who helped (the sale counts half each). */
  helper?: string;
  status: "DRAFT" | "POSTED";
  date: string;
  branchId: number;
  customerName: string;
  customerPhone: string;
  customerAddress?: string;
  buyerGstin?: string;
  placeOfSupply?: string;
  isEstimate?: boolean;
  estimateNo?: string;
  invoiceDiscount: string;
  shippingCharge?: string;
  remarks: string;
  collected: number;
  /** Payments already taken (a confirmed bill): they can be changed or removed on the edit screen. */
  payments?: Array<{ id: number; method: string; amount: string; date: string; reference: string; account: string }>;
  lines: Array<{
    variantId: number;
    quantity: string;
    price: string;
    discount: string;
    reason: string;
    lot?: string;
  }>;
};

type CustomerOption = {
  name: string;
  phone: string;
  address?: string;
  dues: number;
  creditLimit: number;
  type?: "RETAIL" | "WHOLESALE";
};

type Prefill = {
  reportId: number;
  branchId: number | null;
  lines: Array<{ variantId: number; quantity: string; price: string; discount?: string }>;
  /** Set when the bill starts from an order placed on the website. */
  onlineOrder?: { id: number; orderNo: string };
  /** Set when the bill is an exchange: the value of the items just returned. */
  exchange?: { returnId: number; returnNo: string; credit: string };
  /** Delivery charge carried over from the website order. */
  shipping?: string;
  /** Set when the bill starts from items a customer took on approval. */
  customerName?: string;
  customerPhone?: string;
  customerAddress?: string;
  approvalItemIds?: number[];
  approvalBack?: Array<{ variantId: number; quantity: number }>;
};

type Props = {
  prefill?: Prefill;
  customers?: CustomerOption[];
  /** Owner and accountant can change a customer already on file between retail and wholesale. */
  canChangeCustomerType?: boolean;
  branches: Branch[];
  products: ProductOption[];
  paymentAccounts: PaymentAccountOption[];
  today: string;
  initialInvoice?: InitialInvoice;
  /** A new estimate (quote): no payment, saved with its own EST number. */
  estimateMode?: boolean;
  /** Set when the business charges GST: asks for a business buyer's GSTIN and the state goods go to. */
  gst?: { homeState: string; states: Array<{ code: string; name: string }> };
  /** Who can be chosen as "Sold by" (staff working now), and what the box starts with. */
  salesStaff?: Array<{ id: number; name: string; branchId: number | null }>;
  soldByDefault?: string;
};

const inputStyle: React.CSSProperties = {
  padding: 9,
  border: "1px solid #cbd5e1",
  borderRadius: 6,
  width: "100%",
};

function amount(n: number): string {
  return Number.isFinite(n)
    ? n.toLocaleString("en-IN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })
    : "0.00";
}

const newSaleRow = (): SaleRow => ({
  key: Date.now() + Math.random(),
  variantId: 0,
  quantity: "1",
  price: "",
  discount: "0",
  reason: "",
  lot: "",
  serial: "",
});

const newPaymentRow = (): PaymentRow => ({
  key: Date.now() + Math.random(),
  method: "CASH",
  amount: "",
  reference: "",
  account: "",
});

export default function SalesBillingForm({
  customers = [],
  canChangeCustomerType = false,
  branches,
  products,
  paymentAccounts,
  today,
  initialInvoice,
  prefill,
  estimateMode = false,
  gst,
  salesStaff = [],
  soldByDefault = "",
}: Props) {
  const [custPhone, setCustPhone] = useState(initialInvoice?.customerPhone ?? prefill?.customerPhone ?? "");
  const [custName, setCustName] = useState(initialInvoice?.customerName ?? prefill?.customerName ?? "");
  const [custAddress, setCustAddress] = useState(initialInvoice?.customerAddress ?? prefill?.customerAddress ?? "");
  const digits = custPhone.replace(/\D/g, "").slice(-10);
  const known = digits.length === 10 ? customers.find(c => c.phone === digits) : undefined;
  const [custType, setCustType] = useState<"RETAIL" | "WHOLESALE">("RETAIL");
  const knownType = known?.type;
  // A known customer's type is taken once each time the phone number changes to theirs (adjusting state while
  // rendering, as React recommends, instead of an effect).
  const [typeTakenFor, setTypeTakenFor] = useState("");
  if (knownType && typeTakenFor !== digits) {
    setTypeTakenFor(digits);
    setCustType(knownType);
  }

  const [branchId, setBranchId] = useState(
    initialInvoice?.branchId ?? prefill?.branchId ?? branches[0]?.id ?? 0
  );
  const [rows, setRows] = useState<SaleRow[]>(
    initialInvoice
      ? initialInvoice.lines.map(line => ({
          key: line.variantId,
          variantId: line.variantId,
          quantity: line.quantity,
          price: line.price,
          discount: line.discount,
          reason: line.reason,
          lot: line.lot ?? "",
          serial: "",
        }))
      : prefill && prefill.lines.length > 0
        ? prefill.lines.map(line => ({
            ...newSaleRow(),
            variantId: line.variantId,
            quantity: line.quantity,
            price: line.price,
            discount: line.discount ?? "0",
          }))
        : [newSaleRow()]
  );
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  // Payments already on a confirmed bill, as changed on this screen (remove = taken off when saved).
  const [takenPayments, setTakenPayments] = useState(
    (initialInvoice?.payments ?? []).map(p => ({ ...p, remove: false, original: p }))
  );
  // One-time token for this form. A new one is made after each save (the page address changes),
  // so a repeated submit of the same form can never create a second bill.
  const [submitToken, setSubmitToken] = useState("");
  const addressKey = useSearchParams().toString();
  useEffect(() => {
    // The token must be made in the browser after the page loads (a random value made while rendering would
    // differ between server and browser), so setting it from this effect is intended.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSubmitToken(crypto.randomUUID());
  }, [addressKey]);
  const [shipping, setShipping] = useState(
    initialInvoice?.shippingCharge ?? prefill?.shipping ?? "0"
  );
  const [invoiceDiscount, setInvoiceDiscount] = useState(
    initialInvoice?.invoiceDiscount ?? "0"
  );
  const editing = initialInvoice != null;
  // Points and coupon (retail customers; not on estimates or when editing a saved bill).
  const rewardsOn = !editing && !estimateMode;
  const [pointsUsed, setPointsUsed] = useState(0);
  const [couponCode, setCouponCode] = useState("");
  const [rewardsSeen, setRewards] = useState<RewardPreview | null>(null);
  // A saved draft can still be confirmed; only a confirmed bill keeps its payments fixed here.
  const editingDraft = initialInvoice?.status === "DRAFT";
  const action = editing ? updateSaleAction : createSaleAction;

  const branchProducts = products.filter(
    product =>
      product.branchId === branchId &&
      (
        (product.active && product.available > 0) ||
        rows.some(row => row.variantId === product.id)
      )
  );

  const productMap = useMemo(
    () => new Map(
      products.map(product => [
        `${product.branchId}-${product.id}`,
        product,
      ])
    ),
    [products]
  );

  function findProduct(variantId: number) {
    const product = productMap.get(`${branchId}-${variantId}`);
    // Items the customer is keeping come back to the shelf when the bill is confirmed.
    const coming = prefill?.approvalBack?.find(b => b.variantId === variantId)?.quantity ?? 0;
    if (product && coming > 0 && !initialInvoice) {
      return { ...product, available: product.available + coming };
    }
    // A draft has not taken anything out of stock, so there is nothing to give back.
    if (!product || !initialInvoice || initialInvoice.status !== "POSTED") return product;

    const restoredQuantity = initialInvoice.lines
      .filter(line => line.variantId === variantId)
      .reduce((sum, line) => sum + Number(line.quantity), 0);

    return {
      ...product,
      available: product.available + restoredQuantity,
    };
  }

  /** The selling price a newly chosen item starts with (its usual price, else the lowest allowed). */
  function startPrice(selected: ProductOption | undefined) {
    return selected?.suggestedPrice != null ? String(selected.suggestedPrice)
      : selected?.minPrice != null ? String(selected.minPrice) : "";
  }

  const [scan, setScan] = useState("");
  const [scanNote, setScanNote] = useState("");
  /** A sticker's QR code (or a typed barcode / SKU): add the item, or one more of it if it is already on the bill. */
  function addScanned(text: string) {
    const code = scannedCode(text).toLowerCase();
    if (!code) return;
    const hit = products.find(p => p.branchId === branchId && (p.barcode?.toLowerCase() === code || p.sku.toLowerCase() === code));
    if (!hit) { setScanNote(`No item with code ${scannedCode(text)} at this branch.`); return; }
    setScanNote(`${hit.name} (${hit.sku}) added.`);
    setRows(current => {
      const same = current.find(r => r.variantId === hit.id);
      if (same) return current.map(r => r.key === same.key ? { ...r, quantity: String(Number(r.quantity || 0) + 1) } : r);
      const row = {
        variantId: hit.id, quantity: "1", price: startPrice(hit),
        discount: hit.offer ? hit.offer.offPerUnit.toFixed(2) : "0", reason: "",
      };
      const empty = current.find(r => !r.variantId);
      return empty ? current.map(r => r.key === empty.key ? { ...r, ...row } : r) : [...current, { ...newSaleRow(), ...row }];
    });
  }

  function updateRow(
    key: number,
    patch: Partial<SaleRow>
  ) {
    setRows(current => current.map(row =>
      row.key === key ? { ...row, ...patch } : row
    ));
  }

  function updatePayment(
    key: number,
    patch: Partial<PaymentRow>
  ) {
    setPayments(current => current.map(payment =>
      payment.key === key
        ? { ...payment, ...patch }
        : payment
    ));
  }

  // One payment row (how, which account, amount, reference); used for a new bill and for a new payment on an edited bill.
  const paymentFields = (payment: PaymentRow) => (
              <div key={payment.key} className={styles.pay}>
                <label className={styles.field}>
                  How
                  <select
                    value={payment.method}
                    onChange={e =>
                      updatePayment(payment.key, { method: e.target.value, account: "" })
                    }
                  >
                    <option value="CASH">Cash</option>
                    <option value="UPI">UPI</option>
                    <option value="CARD">Card</option>
                    <option value="BANK_TRANSFER">Bank transfer</option>
                    {!editing && <option value="OTHER">Other</option>}
                  </select>
                </label>
                <label className={styles.field}>
                  Money goes into
                  <select
                    value={payment.account}
                    onChange={e => updatePayment(payment.key, { account: e.target.value })}
                    required={Number(payment.amount) > 0}
                  >
                    <option value="">Choose account</option>
                    {paymentAccounts
                      .filter(account =>
                        payment.method === "CASH"
                          ? account.value.startsWith("CASH:")
                          : account.value.startsWith("BANK:")
                      )
                      .map(account => (
                        <option key={account.value} value={account.value}>
                          {account.label}
                        </option>
                      ))}
                  </select>
                </label>
                <label className={styles.field}>
                  Amount ₹
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0.01"
                    step="0.01"
                    value={payment.amount}
                    onChange={e => updatePayment(payment.key, { amount: e.target.value })}
                  />
                </label>
                <label className={styles.field}>
                  Reference (optional)
                  <input
                    value={payment.reference}
                    onChange={e => updatePayment(payment.key, { reference: e.target.value })}
                  />
                </label>
                {payment.method === "CASH" && !editing && (
                  <CashCounter
                    direction="IN"
                    person="customer"
                    amount={payment.amount}
                    banks={paymentAccounts.filter(a => a.value.startsWith("BANK:")).map(a => ({ id: Number(a.value.slice(5)), label: a.label }))}
                    onChange={json => { if ((payment.cashNotes ?? "") !== json) updatePayment(payment.key, { cashNotes: json }); }}
                  />
                )}
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnDanger}`}
                  onClick={() =>
                    setPayments(current => current.filter(p => p.key !== payment.key))
                  }
                >
                  Remove
                </button>
              </div>
  );

  function updateTaken(id: number, patch: Partial<{ method: string; account: string; amount: string; reference: string; remove: boolean }>) {
    setTakenPayments(current => current.map(p => (p.id === id ? { ...p, ...patch } : p)));
  }
  const takenChanges = takenPayments.filter(p =>
    p.remove || p.method !== p.original.method || p.account !== p.original.account ||
    Number(p.amount) !== Number(p.original.amount) || p.reference !== p.original.reference);
  const receivedAfterEdit =
    takenPayments.reduce((sum, p) => sum + (p.remove ? 0 : Number(p.amount || 0)), 0) +
    payments.reduce((sum, p) => sum + Number(p.amount || 0), 0);

  const lineTotals = rows.map(row => {
    const gross =
      Number(row.quantity || 0) *
      Number(row.price || 0);

    return Math.max(
      0,
      Math.round(gross * 100) / 100 -
        Number(row.discount || 0)
    );
  });

  const subtotal = lineTotals.reduce(
    (sum, line) => sum + line, 0
  );

  // One at a time: a store offer on any item, a coupon, or points. Never together.
  const offerOnBill = rows.some(r => {
    const prod = r.variantId > 0 ? products.find(x => x.id === r.variantId && x.branchId === branchId) : undefined;
    return !!prod?.offer && Number(r.discount) > 0;
  });
  // Nothing to look up without a full phone number or a coupon: show no rewards (worked out, not stored).
  const rewardsAsked = rewardsOn && (custPhone.replace(/\D/g, "").slice(-10).length === 10 || couponCode.trim() !== "");
  const rewards = rewardsAsked ? rewardsSeen : null;
  const rewardsActive = rewards?.ok === true && !offerOnBill;
  const rewardsDiscount = rewardsActive && rewards ? rewards.pointsDiscount + rewards.couponDiscount : 0;
  const totalBillDiscount = Number(invoiceDiscount || 0) + rewardsDiscount;
  const grandTotal = Math.max(
    0, subtotal - totalBillDiscount + Number(shipping || 0)
  );

  // Ask the server what the customer has and what the chosen points / coupon are worth on this bill.
  useEffect(() => {
    if (!rewardsOn) return;
    const d = custPhone.replace(/\D/g, "").slice(-10);
    if (d.length !== 10 && !couponCode.trim()) return;
    const t = setTimeout(() => {
      previewRewardsAction({ phone: d, pointsUsed, couponCode, billAmount: subtotal, branchId: Number(branchId) || undefined })
        .then(r => {
          setRewards(r);
          if (!r.ok && pointsUsed > r.maxPoints) setPointsUsed(0);
        })
        .catch(() => setRewards(null));
    }, 450);
    return () => clearTimeout(t);
  }, [rewardsOn, custPhone, pointsUsed, couponCode, subtotal, branchId]);

  const collected = payments.reduce(
    (sum, payment) =>
      sum + Number(payment.amount || 0),
    0
  );

  const exchangeCredit = prefill?.exchange && !initialInvoice ? Number(prefill.exchange.credit) : 0;
  const creditUsed = Math.min(exchangeCredit, grandTotal);
  const creditLeft = exchangeCredit - creditUsed;
  const toPay = grandTotal - creditUsed;
  const outstanding = toPay - collected;

  const overStock = rows.some(r => {
    const p = findProduct(r.variantId);
    return p != null && Number(r.quantity) > p.available;
  });
  const firstCash = paymentAccounts.find(a => a.value.startsWith("CASH:"));

  function payFull() {
    if (!firstCash || toPay <= 0) return;
    setPayments([
      {
        ...newPaymentRow(),
        method: "CASH",
        amount: toPay.toFixed(2),
        account: firstCash.value,
      },
    ]);
  }

  return (
    <form action={action} className={styles.form}>
      <input type="hidden" name="submit_token" value={submitToken} />
      {prefill?.exchange && !initialInvoice && <input type="hidden" name="exchange_return_id" value={prefill.exchange.returnId} />}
      {initialInvoice && (
        <input type="hidden" name="sale_id" value={initialInvoice.id} />
      )}
      {editingDraft && initialInvoice && (
        <input type="hidden" name="confirm_draft_id" value={initialInvoice.id} />
      )}
      {prefill && !initialInvoice && (
        <>
          {prefill.onlineOrder ? (
            <>
              <input type="hidden" name="online_order_id" value={prefill.onlineOrder.id} />
              <p style={{ background: "#eff6ff", padding: 10, borderRadius: 8 }}>
                Filled from website order {prefill.onlineOrder.orderNo}. Check the items and prices, add the payment, then
                save the bill. The delivery charge from the order is filled in below; check it.
              </p>
            </>
          ) : prefill.exchange ? (
            <p style={{ background: "#eff6ff", padding: 10, borderRadius: 8 }}>
              Exchange: the customer returned items (return {prefill.exchange.returnNo}). Choose the new items they are taking.
              The value of the returned items is taken off the bill.
            </p>
          ) : prefill.approvalItemIds && prefill.approvalItemIds.length > 0 ? (
            <>
              <input type="hidden" name="approval_item_ids" value={prefill.approvalItemIds.join(",")} />
              <p style={{ background: "#eff6ff", padding: 10, borderRadius: 8 }}>
                The customer is keeping the items they took on approval. Check the prices,
                add any payment, then confirm the sale. Keep every item on the bill.
              </p>
            </>
          ) : (
            <>
              <input type="hidden" name="report_id" value={prefill.reportId} />
              <p style={{ background: "#eff6ff", padding: 10, borderRadius: 8 }}>
                Filled from what your staff reported on WhatsApp. Add the customer and
                payment, then save the bill.
              </p>
            </>
          )}
        </>
      )}
      <input
        type="hidden"
        name="lines_json"
        value={JSON.stringify(
          rows.filter(r => r.variantId > 0).map(r => ({
            variantId: r.variantId,
            quantity: r.quantity,
            price: r.price,
            discount: r.discount,
            overrideReason: r.reason,
            lot: r.lot,
            serial: r.serial,
          }))
        )}
      />
      {editing && !editingDraft && (
        <input
          type="hidden"
          name="payment_edits_json"
          value={JSON.stringify(takenChanges.map(p => ({
            id: p.id, remove: p.remove, method: p.method, account: p.account, amount: p.amount, date: p.date, reference: p.reference,
          })))}
        />
      )}
      <input
        type="hidden"
        name="payments_json"
        value={JSON.stringify(
          payments
            .filter(p => Number(p.amount) > 0)
            .map(p => ({
              method: p.method,
              amount: p.amount,
              reference: p.reference,
              account: p.account,
              ...(p.method === "CASH" && p.cashNotes ? { cash_notes: p.cashNotes } : {}),
            }))
        )}
      />

      {/* 1. Customer */}
      <section className={styles.card}>
        <h2 className={styles.cardTitle}>
          <span className={styles.step}>1</span> Who is buying?
        </h2>
        <div className={styles.grid2}>
          <label className={styles.field}>
            Customer mobile number
            <input
              name="customer_phone"
              type="tel"
              inputMode="numeric"
              list="known-customers"
              placeholder="10 digits (empty = walk-in)"
              maxLength={20}
              value={custPhone}
              onChange={e => {
                const v = e.target.value;
                setCustPhone(v);
                const d = v.replace(/\D/g, "").slice(-10);
                const match =
                  d.length === 10 ? customers.find(c => c.phone === d) : undefined;
                if (match && custName.trim() === "") setCustName(match.name);
                if (match?.address && custAddress.trim() === "") setCustAddress(match.address);
              }}
            />
            <datalist id="known-customers">
              {customers.slice(0, 300).map(c => (
                <option key={c.phone} value={c.phone}>{c.name}</option>
              ))}
            </datalist>
          </label>

          <label className={styles.field}>
            Customer name
            <input
              name="customer_name"
              placeholder="Walk-in customer"
              maxLength={150}
              value={custName}
              onChange={e => setCustName(e.target.value)}
            />
          </label>
        </div>

        <label className={styles.field} style={{ marginTop: 12 }}>
          Address (optional, for delivery and for the printed bill)
          <textarea
            name="customer_address"
            rows={2}
            maxLength={500}
            placeholder="House no, street, area, city, pincode"
            value={custAddress}
            onChange={e => setCustAddress(e.target.value)}
          />
        </label>

        {gst ? (
          <div className={styles.grid2} style={{ marginBottom: 12 }}>
            <label className={styles.field}>
              Customer&apos;s GSTIN (only for a business that wants a GST bill)
              <input
                name="buyer_gstin"
                maxLength={15}
                placeholder="Leave empty for an ordinary customer"
                defaultValue={initialInvoice?.buyerGstin ?? ""}
                style={{ textTransform: "uppercase" }}
              />
            </label>
            <label className={styles.field}>
              Goods go to which state?
              <select name="place_of_supply" defaultValue={initialInvoice?.placeOfSupply || gst.homeState} style={{ padding: 10, fontSize: 16 }}>
                {gst.states.map(st => (
                  <option key={st.code} value={st.code}>{st.name}{st.code === gst.homeState ? " (this shop)" : ""}</option>
                ))}
              </select>
            </label>
          </div>
        ) : null}

        <label className={styles.field}>
          Customer type
          <select
            name="customer_type"
            value={custType}
            onChange={e => setCustType(e.target.value === "WHOLESALE" ? "WHOLESALE" : "RETAIL")}
            disabled={!!known && !canChangeCustomerType}
            style={{ padding: 10, fontSize: 16 }}
          >
            <option value="RETAIL">Retail customer (earns points)</option>
            <option value="WHOLESALE">Wholesale customer (no points)</option>
          </select>
        </label>

        {digits.length === 10 && (
          <p
            role="status"
            className={`${styles.hint} ${
              !known ? styles.hintNew : known.dues > 0 ? styles.hintOwes : styles.hintOk
            }`}
          >
            {known
              ? `Existing customer: ${known.name}. ${
                  known.dues > 0
                    ? `Still owes ₹${amount(known.dues)}.`
                    : known.dues < 0
                      ? `You owe them ₹${amount(-known.dues)}.`
                      : "No dues."
                }${
                  known.creditLimit > 0 ? ` Credit limit ₹${amount(known.creditLimit)}.` : ""
                }`
              : "New customer. They will be saved automatically with this sale."}
          </p>
        )}

        <details className={styles.more}>
          <summary>Shop and date: {branches.find(b => b.id === branchId)?.name ?? ""}</summary>
          <div className={styles.grid2} style={{ marginTop: 10 }}>
            <label className={styles.field}>
              Shop / branch
              {editing ? (
                <>
                  <input type="hidden" name="branch_id" value={branchId} />
                  <input
                    value={branches.find(b => b.id === branchId)?.name ?? ""}
                    readOnly
                  />
                </>
              ) : (
                <select
                  name="branch_id"
                  value={branchId}
                  onChange={e => {
                    setBranchId(Number(e.target.value));
                    setRows([newSaleRow()]);
                  }}
                  required
                >
                  {branches.map(branch => (
                    <option key={branch.id} value={branch.id}>{branch.name}</option>
                  ))}
                </select>
              )}
            </label>
            <label className={styles.field}>
              Sold by
              <select name="sold_by" defaultValue={initialInvoice?.soldBy ?? soldByDefault} required={!estimateMode && !(initialInvoice?.isEstimate)}>
                <option value="">Choose who sold it</option>
                <option value="OWNER">Owner</option>
                {[...salesStaff].sort((a, b) => Number(b.branchId === branchId) - Number(a.branchId === branchId) || a.name.localeCompare(b.name)).map(st => (
                  <option key={st.id} value={`E:${st.id}`}>{st.name}{st.branchId !== null && st.branchId !== branchId ? " (other branch)" : ""}</option>
                ))}
              </select>
            </label>
            <label className={styles.field}>
              Helper (optional)
              <select name="helper" defaultValue={initialInvoice?.helper ?? ""}>
                <option value="">No helper</option>
                {[...salesStaff].sort((a, b) => Number(b.branchId === branchId) - Number(a.branchId === branchId) || a.name.localeCompare(b.name)).map(st => (
                  <option key={st.id} value={`E:${st.id}`}>{st.name}{st.branchId !== null && st.branchId !== branchId ? " (other branch)" : ""}</option>
                ))}
              </select>
            </label>
            <label className={styles.field}>
              Bill date
              <input
                name="invoice_date"
                type="date"
                defaultValue={initialInvoice?.date ?? today}
                disabled={initialInvoice?.status === "POSTED"}
                required
              />
              {initialInvoice?.status === "POSTED" && (
                <input type="hidden" name="invoice_date" value={initialInvoice.date} />
              )}
            </label>
          </div>
        </details>
      </section>

      {/* 2. Items */}
      <section className={styles.card}>
        <h2 className={styles.cardTitle}>
          <span className={styles.step}>2</span> What are they buying?
        </h2>

        <label className={styles.field} style={{ marginBottom: 10 }}>
          Scan a sticker or type a code
          <input
            value={scan}
            onChange={e => setScan(e.target.value)}
            onKeyDown={e => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              addScanned(scan);
              setScan("");
            }}
            placeholder="Scan the QR code or barcode, or type the SKU, then Enter"
            autoComplete="off"
            inputMode="text"
          />
          {scanNote && <span role="status" className={styles.stock}>{scanNote}</span>}
        </label>
        <div className={styles.items}>
          {rows.map((row, index) => {
            const product = findProduct(row.variantId);
            const price = Number(row.price || 0);
            const min = product?.minPrice;
            const fractionalQuantity = product?.unit === "METER";
            const belowMinimum = min != null && price < min;
            const insufficient =
              product != null && Number(row.quantity) > product.available;

            return (
              <div key={row.key} className={styles.item}>
                <label className={styles.field}>
                  Product
                  <select
                    value={row.variantId}
                    onChange={e => {
                      const id = Number(e.target.value);
                      const selected = findProduct(id);
                      updateRow(row.key, {
                        variantId: id,
                        price:
                          selected?.suggestedPrice != null
                            ? String(selected.suggestedPrice)
                            : selected?.minPrice != null
                              ? String(selected.minPrice)
                              : "",
                        // A store offer fills in the discount; staff can still change it.
                        discount: selected?.offer
                          ? (selected.offer.offPerUnit * Number(row.quantity || 1)).toFixed(2)
                          : row.discount,
                        reason: "",
                      });
                    }}
                    required={index === 0}
                  >
                    <option value={0}>Choose a product</option>
                    {branchProducts.map(p => (
                      <option key={p.id} value={p.id}>
                        {p.name} — {p.sku}
                        {!p.active ? " (inactive)" : ""}
                      </option>
                    ))}
                  </select>
                </label>

                {product?.tiers && (product.tiers.p4 != null || product.tiers.p10 != null) && (
                  <p className={styles.stock}>
                    Quantity price:
                    {product.tiers.p4 != null ? ` 4 or more ₹${amount(product.tiers.p4)} each` : ""}
                    {product.tiers.p10 != null ? `${product.tiers.p4 != null ? "," : ""} 10 or more ₹${amount(product.tiers.p10)} each` : ""}.
                  </p>
                )}

                {product?.offer && (
                  <p className={styles.stock}>
                    Offer: {product.offer.name} (₹{product.offer.offPerUnit.toFixed(2)} off each) is in the discount below.
                  </p>
                )}

                {product && (
                  <p className={insufficient ? styles.bad : styles.stock}>
                    {insufficient
                      ? `Not enough stock: only ${product.available} ${product.unit} available`
                      : `In stock: ${product.available} ${product.unit}`}
                  </p>
                )}

                <div className={styles.itemNums}>
                  <label className={styles.field}>
                    Quantity
                    <input
                      type="number"
                      inputMode="decimal"
                      min={fractionalQuantity ? "0.001" : "1"}
                      step={fractionalQuantity ? "0.001" : "1"}
                      value={row.quantity}
                      onChange={e => {
                        const nextQty = e.target.value;
                        const autoBefore = product?.offer
                          ? (product.offer.offPerUnit * Number(row.quantity || 0)).toFixed(2)
                          : null;
                        // Keep the offer discount in step with the quantity, unless staff typed their own.
                        // The price follows the quantity (4 or more, 10 or more), unless staff typed their own.
                        const usualPrice = product?.suggestedPrice ?? null;
                        const priceBefore = priceForQuantity(usualPrice, product?.tiers, Number(row.quantity || 0));
                        const priceAfter = priceForQuantity(usualPrice, product?.tiers, Number(nextQty || 0));
                        const followPrice = usualPrice != null && priceBefore != null && priceAfter != null
                          && Number(row.price) === priceBefore && priceAfter !== priceBefore;
                        updateRow(row.key, {
                          quantity: nextQty,
                          ...(followPrice ? { price: String(priceAfter) } : {}),
                          ...(product?.offer && autoBefore !== null && Number(row.discount).toFixed(2) === autoBefore
                            ? { discount: (product.offer.offPerUnit * Number(nextQty || 0)).toFixed(2) }
                            : {}),
                        });
                      }}
                    />
                  </label>
                  <label className={styles.field}>
                    Price ₹
                    <input
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="0.01"
                      value={row.price}
                      onChange={e => updateRow(row.key, { price: e.target.value })}
                    />
                  </label>
                  <label className={styles.field}>
                    Discount ₹
                    <input
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="0.01"
                      value={row.discount}
                      onChange={e => updateRow(row.key, { discount: e.target.value })}
                    />
                  </label>
                  <div className={styles.lineTotal}>
                    <span>Amount</span>
                    <strong>₹{amount(lineTotals[index])}</strong>
                  </div>
                </div>

                {product?.serials && (
                  <label className={styles.field}>
                    Piece code (this item is tracked piece by piece)
                    <input
                      value={row.serial}
                      maxLength={30}
                      list={`serials-${row.key}`}
                      placeholder="Pick or type the code on the piece, e.g. PC-00012"
                      onChange={e => updateRow(row.key, { serial: e.target.value.toUpperCase(), quantity: e.target.value ? "1" : row.quantity })}
                    />
                    <datalist id={`serials-${row.key}`}>
                      {product.serials.map(sn => <option key={sn} value={sn} />)}
                    </datalist>
                  </label>
                )}

                {row.variantId > 0 && (
                  <label className={styles.field}>
                    Lot or batch number (optional)
                    <input
                      value={row.lot}
                      maxLength={60}
                      list={`lots-${row.key}`}
                      placeholder="Pick or type the lot or batch, so a complaint can be traced"
                      onChange={e => updateRow(row.key, { lot: e.target.value })}
                    />
                    <datalist id={`lots-${row.key}`}>
                      {(product?.lots ?? []).map(l => <option key={l} value={l} />)}
                    </datalist>
                  </label>
                )}

                {belowMinimum && (
                  <>
                    <p className={styles.warn}>
                      Price is below the minimum ₹{amount(min)}. You may continue.
                    </p>
                    <label className={styles.field}>
                      Reason (optional)
                      <input
                        value={row.reason}
                        maxLength={300}
                        onChange={e => updateRow(row.key, { reason: e.target.value })}
                      />
                    </label>
                  </>
                )}

                {rows.length > 1 && (
                  <div className={styles.itemFoot}>
                    <span />
                    <button
                      type="button"
                      className={`${styles.btn} ${styles.btnDanger}`}
                      onClick={() =>
                        setRows(current => current.filter(r => r.key !== row.key))
                      }
                    >
                      Remove this item
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <button
          type="button"
          className={styles.btn}
          style={{ marginTop: 12 }}
          onClick={() => setRows(current => [...current, newSaleRow()])}
        >
          + Add another item
        </button>
      </section>

      {/* 3. Total and payment */}
      <section className={styles.card}>
        <h2 className={styles.cardTitle}>
          <span className={styles.step}>3</span> Total and payment
        </h2>

        <div className={styles.totals}>
          <div className={styles.totalRow}>
            <span>Items total</span>
            <strong>₹{amount(subtotal)}</strong>
          </div>
          <label className={`${styles.field}`}>
            Extra discount on the whole bill ₹
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              value={invoiceDiscount}
              onChange={e => setInvoiceDiscount(e.target.value)}
            />
            <input type="hidden" name="invoice_discount" value={String(Math.round(totalBillDiscount * 100) / 100)} />
          </label>
          {rewardsOn && (
            <div className={styles.field} style={{ border: "1px solid #e2e8f0", borderRadius: 8, padding: 12 }}>
              <strong>Points and coupon</strong>
              {offerOnBill && (
                <p role="alert" style={{ margin: "6px 0", color: "#b91c1c" }}>
                  A store offer is already on this bill, so a coupon or points cannot be used with it. Only one at a time.
                  To use a coupon or points instead, clear the offer discount on the items.
                </p>
              )}
              {digits.length === 10 && custType === "WHOLESALE" && (
                <p style={{ margin: "6px 0" }}>Wholesale customer: no points on this bill.</p>
              )}
              {digits.length === 10 && custType === "RETAIL" && (
                <>
                  <p style={{ margin: "6px 0" }}>
                    {rewards?.customerName ?? "This customer"} has <strong>{rewards?.retail ? rewards.balance : 0} points</strong>
                    {rewards?.retail && rewards.balance >= 200 ? ` (worth ₹${Math.floor(rewards.balance / 200) * 50})` : ""}
                    {!known ? " (new customer)" : ""}.
                  </p>
                  <p style={{ margin: "6px 0" }}>
                    This bill will earn <strong>{Math.floor(Math.max(0, subtotal - totalBillDiscount) / 200)} points</strong> (1 point for every ₹200, after discounts and without delivery).
                  </p>
                </>
              )}
              {digits.length !== 10 && <p style={{ margin: "6px 0", color: "#64748b" }}>Type the customer&rsquo;s mobile number to see their points.</p>}
              {rewards && rewards.maxPoints > 0 && (
                <label>
                  Use points
                  <select
                    value={pointsUsed}
                    onChange={e => setPointsUsed(Number(e.target.value))}
                    disabled={offerOnBill || couponCode.trim() !== ""}
                    style={{ display: "block", padding: 10, fontSize: 16, width: "100%", marginTop: 4 }}
                  >
                    <option value={0}>Do not use points</option>
                    {Array.from({ length: Math.max(rewards.maxPoints, pointsUsed) / 200 }, (_, i) => (i + 1) * 200).map(pts => (
                      <option key={pts} value={pts}>{pts} points = ₹{(pts / 200) * 50} off</option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                Coupon code (if the customer has one)
                <input
                  value={couponCode}
                  onChange={e => setCouponCode(e.target.value.toUpperCase())}
                  disabled={offerOnBill || pointsUsed > 0}
                  maxLength={30}
                  autoCapitalize="characters"
                  style={{ display: "block", padding: 10, fontSize: 16, width: "100%", marginTop: 4 }}
                />
              </label>
              <input type="hidden" name="points_used" value={rewardsActive ? pointsUsed : 0} />
              <input type="hidden" name="coupon_code" value={rewardsActive ? couponCode : ""} />
              {!offerOnBill && pointsUsed > 0 && <p style={{ margin: "4px 0", color: "#64748b", fontSize: 13 }}>Points are being used, so the coupon box is off. One at a time.</p>}
              {!offerOnBill && couponCode.trim() !== "" && pointsUsed === 0 && <p style={{ margin: "4px 0", color: "#64748b", fontSize: 13 }}>A coupon is being used, so points are off. One at a time.</p>}
              <RewardsGuide />
              {rewards && rewards.message && (
                <p role="status" style={{ margin: "6px 0", color: rewards.ok ? "#166534" : "#b91c1c" }}>{rewards.message}</p>
              )}
              {rewardsDiscount > 0 && <p style={{ margin: "6px 0" }}>Taken off this bill: <strong>₹{amount(rewardsDiscount)}</strong></p>}
            </div>
          )}
          <label className={`${styles.field}`}>
            Delivery charge ₹ (leave 0 if none)
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              name="shipping_charge"
              value={shipping}
              onChange={e => setShipping(e.target.value)}
            />
          </label>
          <div className={`${styles.totalRow} ${styles.grand}`}>
            <strong>Bill total</strong>
            <strong>₹{amount(grandTotal)}</strong>
          </div>
        </div>

        {estimateMode ? (
          <p style={{ color: "#475569", marginTop: 12 }}>
            An estimate is a quote. No stock moves and no payment is taken. Turn it into an invoice when the customer buys.
          </p>
        ) : editing && !editingDraft ? (
          <div style={{ marginTop: 18, padding: 14, border: "1px solid #cbd5e1", borderRadius: 10, background: "#f8fafc" }}>
            <h3 style={{ margin: "0 0 6px" }}>Payments on this bill</h3>
            {takenPayments.length === 0 && <p style={{ margin: "0 0 8px", color: "#475569" }}>No payment taken yet.</p>}
            {takenPayments.map(p => {
              const changeable = ["CASH", "UPI", "CARD", "BANK_TRANSFER"].includes(p.original.method);
              if (!changeable) {
                return (
                  <p key={p.id} style={{ margin: "0 0 8px" }}>
                    {p.original.method === "SET_OFF" ? "Set off against supplier bill" : p.original.method === "DISCOUNT" ? "Discount to close the bill" : p.original.method === "EXCHANGE" ? "Credit from returned items" : p.original.method}
                    {" "}<strong>₹{amount(Number(p.amount))}</strong> on {p.date} <span style={{ color: "#64748b" }}>(change it on the bill page)</span>
                  </p>
                );
              }
              return (
                <div key={p.id} className={styles.pay} style={p.remove ? { opacity: 0.6 } : undefined}>
                  <label className={styles.field}>
                    How
                    <select value={p.method} disabled={p.remove} onChange={e => updateTaken(p.id, { method: e.target.value, account: "" })}>
                      <option value="CASH">Cash</option>
                      <option value="UPI">UPI</option>
                      <option value="CARD">Card</option>
                      <option value="BANK_TRANSFER">Bank transfer</option>
                    </select>
                  </label>
                  <label className={styles.field}>
                    Money went into
                    <select value={p.account} disabled={p.remove} onChange={e => updateTaken(p.id, { account: e.target.value })} required={!p.remove}>
                      <option value="">Choose account</option>
                      {paymentAccounts
                        .filter(acc => (p.method === "CASH" ? acc.value.startsWith("CASH:") : acc.value.startsWith("BANK:")))
                        .map(acc => <option key={acc.value} value={acc.value}>{acc.label}</option>)}
                    </select>
                  </label>
                  <label className={styles.field}>
                    Amount ₹
                    <input type="number" inputMode="decimal" min="0.01" step="0.01" value={p.amount} disabled={p.remove}
                      onChange={e => updateTaken(p.id, { amount: e.target.value })} />
                  </label>
                  <label className={styles.field}>
                    Reference (optional)
                    <input value={p.reference} disabled={p.remove} onChange={e => updateTaken(p.id, { reference: e.target.value })} />
                  </label>
                  <p style={{ margin: 0, color: "#64748b", fontSize: 13 }}>Taken on {p.date}</p>
                  <button type="button" className={`${styles.btn} ${p.remove ? styles.btnQuiet : styles.btnDanger}`}
                    onClick={() => updateTaken(p.id, { remove: !p.remove })}>
                    {p.remove ? "Keep this payment" : "Remove this payment"}
                  </button>
                  {p.remove && <p role="status" style={{ margin: 0, color: "#b91c1c" }}>Will be removed when you save.</p>}
                </div>
              );
            })}

            {payments.map(payment => paymentFields(payment))}
            <button type="button" className={styles.btn} disabled={paymentAccounts.length === 0}
              onClick={() => setPayments(current => [...current, { ...newPaymentRow(), amount: grandTotal - receivedAfterEdit > 0.004 ? (grandTotal - receivedAfterEdit).toFixed(2) : "" }])}>
              Add a payment
            </button>

            <p style={{ margin: "12px 0 0" }}>
              Received after your changes: <strong>₹{amount(receivedAfterEdit)}</strong>
              {grandTotal - receivedAfterEdit > 0.004 ? <> · still due: <strong>₹{amount(grandTotal - receivedAfterEdit)}</strong></> : null}
              {receivedAfterEdit - grandTotal > 0.004 ? <> · <strong>₹{amount(receivedAfterEdit - grandTotal)}</strong> more than the bill: kept as credit for the customer</> : null}
              {Math.abs(receivedAfterEdit - grandTotal) <= 0.004 ? <> · <strong>fully paid</strong></> : null}
            </p>
          </div>
        ) : (
          <div style={{ marginTop: 18 }}>
            <h3 style={{ margin: "0 0 8px" }}>Did the customer pay now?</h3>
            {paymentAccounts.length === 0 && (
              <p role="status" className={styles.warn}>
                No bank or cash account is ready to receive money. Ask the owner to set one up.
              </p>
            )}

            <div className={styles.quick}>
              <button
                type="button"
                className={styles.btn}
                disabled={!firstCash || toPay <= 0}
                onClick={payFull}
              >
                Paid in full (cash)
              </button>
              <button
                type="button"
                className={styles.btn}
                disabled={paymentAccounts.length === 0}
                onClick={() => setPayments(current => [...current, newPaymentRow()])}
              >
                Add a payment (UPI, card, part payment)
              </button>
              <button
                type="button"
                className={`${styles.btn} ${styles.btnQuiet}`}
                disabled={payments.length === 0}
                onClick={() => setPayments([])}
              >
                Pay later (credit)
              </button>
            </div>

            {payments.map(payment => paymentFields(payment))}

            {prefill?.exchange && !initialInvoice && (
              <p style={{ background: "#ecfdf5", border: "1px solid #a7f3d0", padding: 10, borderRadius: 8 }}>
                Exchange credit from return {prefill.exchange.returnNo}: <strong>₹{amount(exchangeCredit)}</strong>.
                {" "}This is taken off the bill. The customer pays <strong>₹{amount(Math.max(toPay, 0))}</strong>
                {creditLeft > 0.004 ? (
                  <> and is still owed <strong>₹{amount(creditLeft)}</strong>. After you save, you can pay it back (cash, UPI or bank) or leave it as credit on the Returns page.</>
                ) : "."}
              </p>
            )}
            <div className={styles.balance}>
              <div>
                <div>Paid now</div>
                <strong>₹{amount(collected)}</strong>
              </div>
              <div>
                <div>Customer will owe</div>
                <strong style={{ color: outstanding > 0 ? "#b45309" : undefined }}>
                  ₹{amount(Math.max(outstanding, 0))}
                </strong>
              </div>
            </div>

            {outstanding < 0 && (
              <p className={styles.bad}>The payment is more than the bill total.</p>
            )}
          </div>
        )}

        <label className={styles.field} style={{ marginTop: 16 }}>
          Note (optional)
          <textarea
            name="remarks"
            maxLength={500}
            rows={2}
            defaultValue={initialInvoice?.remarks ?? ""}
          />
        </label>
      </section>

      <div className={styles.actions}>
        {estimateMode ? (
          <SubmitBtn
            type="submit"
            name="mode"
            value="ESTIMATE"
            className={`${styles.btn} ${styles.btnPrimary}`}
          >
            Save estimate
          </SubmitBtn>
        ) : editingDraft ? (
          <>
            <SubmitBtn
              type="submit"
              formAction={createSaleAction}
              name="mode"
              value="POSTED"
              className={`${styles.btn} ${styles.btnPrimary}`}
              disabled={outstanding < 0 || overStock}
            >
              {initialInvoice?.isEstimate ? "Convert to invoice" : "Confirm sale"}
            </SubmitBtn>
            <SubmitBtn
              type="submit"
              className={`${styles.btn} ${styles.btnQuiet}`}
              disabled={overStock || payments.length > 0}
              title="Keeps it unconfirmed. Cannot be used when a payment is entered."
            >
              {initialInvoice?.isEstimate ? "Save changes, still an estimate" : "Save changes, still a draft"}
            </SubmitBtn>
          </>
        ) : editing ? (
          <SubmitBtn
            type="submit"
            className={`${styles.btn} ${styles.btnPrimary}`}
            disabled={overStock}
          >
            Save changes to this bill
          </SubmitBtn>
        ) : (
          <>
            <SubmitBtn
              type="submit"
              name="mode"
              value="POSTED"
              className={`${styles.btn} ${styles.btnPrimary}`}
              disabled={outstanding < 0 || overStock}
            >
              Confirm sale
            </SubmitBtn>
            {!prefill?.exchange && <SubmitBtn
              type="submit"
              name="mode"
              value="DRAFT"
              className={`${styles.btn} ${styles.btnQuiet}`}
              disabled={payments.length > 0}
              title="Keeps the bill without changing stock. Cannot be used when a payment is entered."
            >
              Save for later
            </SubmitBtn>}
          </>
        )}
      </div>
    </form>
  );
}
