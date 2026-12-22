"use client";

import { useState, useTransition } from "react";
import Link from "next/link";

import QuickSupplierSelect from "@/components/accounting/quick-supplier-select";
import {
  createPurchaseDraftAction,
  updatePurchaseDraftAction,
  editReceivedPurchaseAction,
} from "@/lib/purchase-actions";
import { quickCreateItemAction, type GridResult } from "@/lib/quick-item-actions";
import { createOpeningStockAction } from "@/lib/opening-stock-actions";
import SizeGridEntry from "./SizeGridEntry";

import styles from "./purchases.module.css";

type Supplier = {
  id: number;
  supplier_code: string;
  supplier_name: string;
};

type Location = {
  id: number;
  location_code: string;
  location_name: string;
};

type SKU = {
  id: number;
  sku: string;
  product_name: string;
  size_label: string | null;
  color_name: string | null;
  unit_of_measure: string;
};

export type PurchaseDraft = {
  id: number;
  purchase_no: string;
  supplier_id: number;
  supplier_invoice_no: string | null;
  invoice_date: string;
  location_id: number;
  remarks: string | null;
  /** Goods already received: saving reverses the old entry and posts again. */
  received?: boolean;
  /** GST total printed on the supplier's bill (optional). */
  billTax?: string;
  lines: Array<{
    variant_id: number;
    quantity: string;
    unit_cost: string;
    lot_no?: string;
    expiry?: string | null;
    mrp?: string | null;
  }>;
};

export type Prefill = {
  locationId: number | null;
  reportIds: number[];
  lines: Array<{ variant_id: number; quantity: string }>;
};

type Props = {
  prefill?: Prefill;
  suppliers: Supplier[];
  locations: Location[];
  skus: SKU[];
  /** Product groups, for New item. */
  categories?: Array<{ id: number; name: string }>;
  /** The item's current usual selling price (variant id -> rupees), shown on the line. */
  prices?: Record<number, string>;
  draft?: PurchaseDraft;
  /** The business charges GST: costs are as on the supplier's bill, GST included. */
  gstOn?: boolean;
  /** Words for New item that follow what the division sells (clothing: Size and Colour). */
  words?: { sizeWord: string; sizeHint: string; colourWord: string | null; colourHint: string };
  /** The division buys by size and colour (footwear): show the size-colour grid. */
  grid?: boolean;
  /** Medicine and the like: each line asks for the pack's batch number, expiry and MRP (tracker 3.17). */
  batches?: boolean;
  /** Opening stock (no supplier bill): whose stock it is, instead of the supplier and bill number. */
  opening?: { owners: Array<{ value: string; label: string }> };
};

const MAX_LINE_COUNT = 100;

export default function PurchaseDraftForm({
  suppliers,
  locations,
  skus: initialSkus,
  categories = [],
  prices = {},
  draft,
  prefill,
  gstOn = false,
  words = { sizeWord: "Size", sizeHint: "Free / L / 42", colourWord: "Colour", colourHint: "Maroon" },
  grid = false,
  opening,
  batches = false,
}: Props) {
  const [lineCount, setLineCount] = useState(
    Math.max(draft?.lines.length ?? prefill?.lines.length ?? 0, 1)
  );
  // Items can be added while typing the purchase (New item), so the list lives in state.
  const [skus, setSkus] = useState<SKU[]>(initialSkus);
  const startLine = (i: number) => String(draft?.lines[i]?.variant_id ?? prefill?.lines[i]?.variant_id ?? "");
  const [chosen, setChosen] = useState<string[]>(() => Array.from({ length: MAX_LINE_COUNT }, (_, i) => startLine(i)));
  const [priceText, setPriceText] = useState<string[]>(() => Array.from({ length: MAX_LINE_COUNT }, (_, i) => prices[Number(startLine(i))] ?? ""));
  // Quantity and cost are kept here so the size-colour grid can fill lines in.
  const [qtyText, setQtyText] = useState<string[]>(() => Array.from({ length: MAX_LINE_COUNT }, (_, i) => draft?.lines[i]?.quantity ?? prefill?.lines[i]?.quantity ?? ""));
  const [costText, setCostText] = useState<string[]>(() => Array.from({ length: MAX_LINE_COUNT }, (_, i) => draft?.lines[i]?.unit_cost ?? ""));
  const [newFor, setNewFor] = useState<number | null>(null);
  const [newItem, setNewItem] = useState({ productName: "", categoryId: categories[0]?.id ?? 0, size: "", color: "", unit: "PCS" as "PCS" | "SET" | "METER" });
  const [newError, setNewError] = useState("");
  // Review D16b (16 Dec 2026), Ravi Shanker Vidapalapati: one-time reference for a new purchase, so a double tap
  // makes one draft (before: only an assistant draft had a reference).
  const [submitToken] = useState(() => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : ""));
  const [saving, startSaving] = useTransition();
  const pick = (index: number, id: string) => {
    setChosen((c) => c.map((v, i) => (i === index ? id : v)));
    setPriceText((c) => c.map((v, i) => (i === index && !v ? (prices[Number(id)] ?? "") : v)));
  };
  /** The supplier chosen at the top of this purchase (its short code ends the new item's SKU). */
  const chosenSupplierId = () => Number((document.querySelector('[name="supplier_id"]') as HTMLInputElement | HTMLSelectElement | null)?.value) || null;
  const saveNewItem = (index: number) => {
    setNewError("");
    startSaving(async () => {
      const r = await quickCreateItemAction({ ...newItem, supplierId: chosenSupplierId() });
      if (!r.ok) { setNewError(r.message); return; }
      setSkus((list) => (list.some((x) => x.id === r.item.id) ? list : [...list, r.item]));
      pick(index, String(r.item.id));
      setNewFor(null);
      setNewItem((n) => ({ ...n, productName: "", size: "", color: "" }));
    });
  };

  /** Lines from the size-colour grid go into the empty lines first, then new lines below. */
  const addGridLines = (lines: Extract<GridResult, { ok: true }>["lines"], cost: string, price: string) => {
    setSkus((list) => [...list, ...lines.map((l) => l.item).filter((it) => !list.some((x) => x.id === it.id))]);
    const free: number[] = [];
    for (let i = 0; i < MAX_LINE_COUNT && free.length < lines.length; i++) if (!chosen[i] && (i >= lineCount || !qtyText[i])) free.push(i);
    const take = free.slice(0, lines.length);
    const set = (arr: string[], vals: string[]) => arr.map((v, i) => { const k = take.indexOf(i); return k >= 0 ? vals[k] : v; });
    setChosen((c) => set(c, lines.map((l) => String(l.item.id))));
    setQtyText((c) => set(c, lines.map((l) => String(l.qty))));
    setCostText((c) => set(c, lines.map(() => cost)));
    setPriceText((c) => set(c, lines.map((l) => price || prices[l.item.id] || "")));
    setLineCount((n) => Math.min(MAX_LINE_COUNT, Math.max(n, (take[take.length - 1] ?? -1) + 1)));
  };

  return (
    <form
      action={
        opening
          ? createOpeningStockAction
          : draft
          ? (draft.received ? editReceivedPurchaseAction : updatePurchaseDraftAction)
          : createPurchaseDraftAction
      }
      className={styles.purchaseForm}
    >
      {!draft && !opening && submitToken ? <input type="hidden" name="submit_token" value={submitToken} /> : null}
      {prefill && (
        <>
          <input type="hidden" name="report_ids" value={prefill.reportIds.join(",")} />
          <p className={styles.muted}>
            Filled from what your staff reported on WhatsApp. Choose the supplier and
            enter the cost of each item, then save.
          </p>
        </>
      )}

      {draft && (
        <input
          type="hidden"
          name="purchase_id"
          value={draft.id}
        />
      )}

      <div className={styles.formGrid}>
        {opening ? (
          <label className={styles.field}>
            Whose stock is this?
            <select name="brought_by" required defaultValue="OWNER" className={styles.control}>
              {opening.owners.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <span style={{ color: "#64748b", fontSize: 13 }}>Its value counts as money this person put into the business. No supplier is owed.</span>
          </label>
        ) : (
          <>
        <QuickSupplierSelect
              initialSuppliers={suppliers}
              selectedSupplierId={
                draft ? String(draft.supplier_id) : ""
              }
            />

            <label className={styles.field}>
              Supplier Invoice Number
              <input
                name="supplier_invoice_no"
                maxLength={100}
                defaultValue={draft?.supplier_invoice_no ?? ""}
                placeholder="Supplier bill number"
                className={styles.control}
              />
            </label>

          </>
        )}

        {gstOn && !opening ? (
          <label className={styles.field}>
            GST on the supplier&apos;s bill (₹, optional)
            <input
              name="bill_tax_total"
              inputMode="decimal"
              defaultValue={draft?.billTax ?? ""}
              placeholder="Total CGST + SGST or IGST printed on the bill"
              className={styles.control}
            />
            <span style={{ color: "#64748b", fontSize: 13 }}>
              Type the cost per piece including GST. If the supplier has a GSTIN, the GST comes back as input credit;
              this box makes it match the bill to the paisa. Leave empty to work it out from the product rates.
            </span>
          </label>
        ) : null}

        <label className={styles.field}>
          {opening ? "Date the stock was counted" : "Original Invoice Date"}
          <input
            type="date"
            name="invoice_date"
            required
            defaultValue={draft?.invoice_date ?? ""}
            className={styles.control}
          />
        </label>

        <label className={styles.field}>
          {/* Tracker 1.79 (22 Dec 2026): plain words; a shop can receive its own goods straight away. */}
          Where the goods arrive (main store, or straight into a shop)
          <select
            name="location_id"
            required
            defaultValue={
              draft
                ? String(draft.location_id)
                : prefill?.locationId
                  ? String(prefill.locationId)
                  : locations.length === 1
                  ? String(locations[0].id)
                  : ""
            }
            className={styles.control}
          >
            <option value="">Choose the place</option>
            {locations.map((location) => (
              <option
                key={location.id}
                value={location.id}
              >
                {location.location_code} —{" "}
                {location.location_name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className={styles.itemsHeading}>
        <div>
          <h3>{opening ? "Items on the shelf" : "Purchase Items"}</h3>
          <p className={styles.muted}>
            Add up to {MAX_LINE_COUNT} different SKUs.
            Quantities for pieces and sets must be whole
            numbers; metres can use up to three decimals.
          </p>
        </div>

        <button
          type="button"
          className={styles.secondaryButton}
          onClick={() =>
            setLineCount((count) =>
              Math.min(count + 1, MAX_LINE_COUNT)
            )
          }
          disabled={lineCount >= MAX_LINE_COUNT}
        >
          + Add Item
        </button>
      </div>

      <p className={styles.muted} style={{ margin: "4px 0 8px" }}>
        Not in the list? Press <strong>+ New item</strong> on the line. The <strong>selling price</strong> is typed only here: bills,
        stock moves and the website use it, with the lowest and highest price worked out from the cost (change them any time on Selling prices).
        Leave it empty to keep the item&apos;s current price.
      </p>
      {grid && categories.length > 0 && <SizeGridEntry categories={categories} words={words} onAdd={addGridLines} />}
      <div className={styles.tableWrap}>
        <table className={styles.itemsTable}>
          <thead>
            <tr>
              <th>#</th>
              <th>Product / SKU</th>
              <th>Quantity</th>
              <th>{opening ? "What one piece cost, roughly (₹)" : gstOn ? "Cost per piece incl. GST (₹)" : "Unit Cost (₹)"}</th>
              <th>Selling price (₹)</th>
              <th>{batches ? "Batch, expiry and MRP (from the pack)" : "Lot or batch number (optional)"}</th>
              <th aria-label="Remove item" />
            </tr>
          </thead>

          <tbody>
            {Array.from({ length: lineCount }, (_, index) => {
              const saved = draft?.lines[index];

              return (
                <tr key={index}>
                  <td className={styles.rowNumber}>
                    {index + 1}
                  </td>

                  <td className={styles.skuCell}>
                    <select
                      name={`line_${index}_variant`}
                      value={chosen[index]}
                      onChange={(e) => pick(index, e.target.value)}
                      className={styles.control}
                    >
                      <option value="">Select item</option>
                      {skus.map((sku) => (
                        <option
                          key={sku.id}
                          value={sku.id}
                        >
                          {sku.sku} — {sku.product_name}
                          {sku.size_label
                            ? ` / ${sku.size_label}`
                            : ""}
                          {sku.color_name
                            ? ` / ${sku.color_name}`
                            : ""}
                          {` (${sku.unit_of_measure})`}
                        </option>
                      ))}
                    </select>
                    {categories.length > 0 && (
                      <button type="button" className={styles.secondaryButton} style={{ marginTop: 6 }} onClick={() => { setNewFor(newFor === index ? null : index); setNewError(""); }}>
                        {newFor === index ? "Close" : "+ New item"}
                      </button>
                    )}
                    {newFor === index && (
                      <div style={{ marginTop: 8, padding: 10, border: "1px solid #cbd5e1", borderRadius: 8, background: "#f8fafc", display: "grid", gap: 8, minWidth: 260 }}>
                        <strong>New item</strong>
                        <label className={styles.field}>Name<input value={newItem.productName} onChange={(e) => setNewItem({ ...newItem, productName: e.target.value })} placeholder="e.g. Banaras silk saree" className={styles.control} /></label>
                        <label className={styles.field}>Group
                          <select value={newItem.categoryId} onChange={(e) => setNewItem({ ...newItem, categoryId: Number(e.target.value) })} className={styles.control}>
                            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                          </select>
                        </label>
                        <div style={{ display: "flex", gap: 8 }}>
                          <label className={styles.field} style={{ flex: 1 }}>{words.sizeWord}<input value={newItem.size} onChange={(e) => setNewItem({ ...newItem, size: e.target.value })} placeholder={words.sizeHint} className={styles.control} /></label>
                          {words.colourWord && <label className={styles.field} style={{ flex: 1 }}>{words.colourWord}<input value={newItem.color} onChange={(e) => setNewItem({ ...newItem, color: e.target.value })} placeholder={words.colourHint || "Maroon"} className={styles.control} /></label>}
                        </div>
                        <label className={styles.field}>Counted in
                          <select value={newItem.unit} onChange={(e) => setNewItem({ ...newItem, unit: e.target.value as "PCS" | "SET" | "METER" })} className={styles.control}>
                            <option value="PCS">Pieces</option><option value="SET">Sets</option><option value="METER">Metres</option>
                          </select>
                        </label>
                        {newError && <p role="alert" style={{ color: "#b91c1c", margin: 0 }}>{newError}</p>}
                        <button type="button" className={styles.primaryButton} disabled={saving} onClick={() => saveNewItem(index)}>
                          {saving ? "Adding…" : "Add item and use it here"}
                        </button>
                        <small style={{ color: "#64748b" }}>Code and barcode are given automatically. If the item already exists, it is reused.</small>
                      </div>
                    )}
                  </td>

                  <td>
                    <input
                      name={`line_${index}_quantity`}
                      type="text"
                      inputMode="decimal"
                      placeholder="10"
                      value={qtyText[index]}
                      onChange={(e) => setQtyText((c) => c.map((v, i) => (i === index ? e.target.value : v)))}
                      className={styles.control}
                    />
                  </td>

                  <td>
                    <input
                      name={`line_${index}_cost`}
                      type="text"
                      inputMode="decimal"
                      placeholder="650.00"
                      value={costText[index]}
                      onChange={(e) => setCostText((c) => c.map((v, i) => (i === index ? e.target.value : v)))}
                      className={styles.control}
                    />
                  </td>

                  <td>
                    <input
                      name={`line_${index}_price`}
                      type="text"
                      inputMode="decimal"
                      placeholder="Selling price"
                      value={priceText[index]}
                      onChange={(e) => setPriceText((c) => c.map((v, i) => (i === index ? e.target.value : v)))}
                      className={styles.control}
                    />
                  </td>

                  <td>
                    <input
                      name={`line_${index}_lot`}
                      type="text"
                      maxLength={60}
                      placeholder={batches ? "Batch no." : "Lot 12"}
                      aria-label={batches ? `Batch number ${index + 1}` : `Lot ${index + 1}`}
                      defaultValue={saved?.lot_no ?? ""}
                      className={styles.control}
                    />
                    {batches && (
                      <>
                        <input
                          name={`line_${index}_expiry`}
                          type="text"
                          maxLength={10}
                          placeholder="Expiry 03/2027"
                          aria-label={`Expiry ${index + 1}`}
                          defaultValue={saved?.expiry ? `${saved.expiry.slice(5, 7)}/${saved.expiry.slice(0, 4)}` : ""}
                          className={styles.control}
                          style={{ marginTop: 4 }}
                        />
                        <input
                          name={`line_${index}_mrp`}
                          type="text"
                          inputMode="decimal"
                          placeholder="MRP ₹"
                          aria-label={`MRP ${index + 1}`}
                          defaultValue={saved?.mrp ?? ""}
                          className={styles.control}
                          style={{ marginTop: 4 }}
                        />
                      </>
                    )}
                  </td>

                  <td className={styles.removeCell}>
                    {lineCount > 1 && index === lineCount - 1 && (
                      <button
                        type="button"
                        className={styles.removeButton}
                        onClick={() => {
                          // Clear the removed line so it comes back empty if added again.
                          const clear = (c: string[]) => c.map((v, i) => (i === index ? "" : v));
                          setChosen(clear); setQtyText(clear); setCostText(clear); setPriceText(clear);
                          setLineCount((count) => Math.max(count - 1, 1));
                        }}
                        aria-label={`Remove item ${index + 1}`}
                      >
                        Remove
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <label className={styles.field}>
        {opening ? "Notes" : "Purchase Remarks"}
        <textarea
          name="remarks"
          rows={3}
          maxLength={500}
          defaultValue={draft?.remarks ?? ""}
          placeholder={opening ? "e.g. counted by Ravi, front shelves" : "Transport details or supplier notes"}
          className={styles.control}
        />
      </label>

      <div className={styles.formActions}>
        <button
          type="submit"
          disabled={
            (!opening && suppliers.length === 0) ||
            locations.length === 0 ||
            (skus.length === 0 && categories.length === 0)
          }
          className={styles.primaryButton}
        >
          {opening ? "Add to stock" : draft ? (draft.received ? "Save changes to this purchase" : "Update Purchase Draft") : "Save Purchase Draft"}
        </button>

        {draft && (
          <Link
            href="/accounting/purchases"
            className={styles.cancelLink}
          >
            Cancel editing
          </Link>
        )}
      </div>
    </form>
  );
}
