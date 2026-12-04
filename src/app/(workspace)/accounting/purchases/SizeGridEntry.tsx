"use client";

import { useState, useTransition } from "react";

import { gridItemsAction, type GridResult } from "@/lib/quick-item-actions";
import { MAX_GRID_CELLS, parseList, sortSizes } from "@/lib/size-grid";

import styles from "./purchases.module.css";

type Lines = Extract<GridResult, { ok: true }>["lines"];

/**
 * Size-colour grid for buying (tracker 3.15): type the item once, its sizes and colours, then how many of each in
 * the boxes. "Put on the purchase" adds one line per box with a number, all at the same cost and selling price.
 */
export default function SizeGridEntry(props: {
  categories: Array<{ id: number; name: string }>;
  words: { sizeWord: string; sizeHint: string; colourWord: string | null; colourHint: string };
  onAdd: (lines: Lines, cost: string, price: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [categoryId, setCategoryId] = useState(props.categories[0]?.id ?? 0);
  const [sizesText, setSizesText] = useState("6, 7, 8, 9, 10");
  const [coloursText, setColoursText] = useState("");
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [cost, setCost] = useState("");
  const [price, setPrice] = useState("");
  const [message, setMessage] = useState("");
  const [busy, start] = useTransition();

  const sizes = sortSizes(parseList(sizesText));
  const colours = props.words.colourWord ? parseList(coloursText) : [];
  const rows = colours.length ? colours : [""];
  const total = Object.entries(typed).reduce((t, [k, v]) => {
    const [c, s] = k.split("|");
    return rows.includes(c) && sizes.includes(s) && /^\d+(\.\d+)?$/.test(v.trim()) ? t + Number(v) : t;
  }, 0);
  const tooMany = sizes.length * rows.length > MAX_GRID_CELLS;

  if (!open) {
    return (
      <button type="button" className={styles.secondaryButton} onClick={() => setOpen(true)} style={{ marginBottom: 10 }}>
        + Add by size and colour grid
      </button>
    );
  }

  const add = () => {
    setMessage("");
    start(async () => {
      // The supplier chosen on the purchase ends each new SKU (KURTA-M-RED-SR).
      const supplierId = Number((document.querySelector('[name="supplier_id"]') as HTMLInputElement | HTMLSelectElement | null)?.value) || null;
      const r = await gridItemsAction({ productName: name, categoryId, unit: "PCS", sizes: sizes.join(", "), colours: colours.join(", "), typed, supplierId });
      if (!r.ok) { setMessage(r.message); return; }
      props.onAdd(r.lines, cost, price);
      setTyped({});
      setName("");
      setOpen(false);
    });
  };

  return (
    <div style={{ border: "1px solid #cbd5e1", borderRadius: 10, padding: 14, margin: "0 0 14px", background: "#f8fafc", display: "grid", gap: 10 }}>
      <strong>Add by size and colour</strong>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <label className={styles.field} style={{ flex: "2 1 220px" }}>Item name
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Men's leather sandal" className={styles.control} />
        </label>
        <label className={styles.field} style={{ flex: "1 1 160px" }}>Group
          <select value={categoryId} onChange={(e) => setCategoryId(Number(e.target.value))} className={styles.control}>
            {props.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
      </div>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <label className={styles.field} style={{ flex: "1 1 200px" }}>{props.words.sizeWord}s (with commas)
          <input value={sizesText} onChange={(e) => setSizesText(e.target.value)} placeholder={props.words.sizeHint} className={styles.control} />
        </label>
        {props.words.colourWord && (
          <label className={styles.field} style={{ flex: "1 1 200px" }}>{props.words.colourWord}s (with commas)
            <input value={coloursText} onChange={(e) => setColoursText(e.target.value)} placeholder="Black, Brown, Tan" className={styles.control} />
          </label>
        )}
      </div>

      {sizes.length > 0 && !tooMany && (
        <div style={{ overflowX: "auto" }}>
          <table style={{ borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={{ textAlign: "left", padding: 6 }}>{colours.length ? props.words.colourWord : ""}</th>
                {sizes.map((s) => <th key={s} style={{ padding: 6, minWidth: 56 }}>{s}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c || "-"}>
                  <th style={{ textAlign: "left", padding: 6, whiteSpace: "nowrap" }}>{c || "How many"}</th>
                  {sizes.map((s) => (
                    <td key={s} style={{ padding: 3 }}>
                      <input
                        aria-label={`${c ? `${c}, ` : ""}${props.words.sizeWord} ${s}`}
                        inputMode="numeric"
                        value={typed[`${c}|${s}`] ?? ""}
                        onChange={(e) => setTyped((t) => ({ ...t, [`${c}|${s}`]: e.target.value }))}
                        className={styles.control}
                        style={{ width: 56, textAlign: "center" }}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {tooMany && <p role="alert" style={{ color: "#b91c1c", margin: 0 }}>Too many boxes (more than {MAX_GRID_CELLS}). Split it into two items.</p>}

      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "end" }}>
        <label className={styles.field} style={{ width: 160 }}>Cost per piece (₹)
          <input value={cost} onChange={(e) => setCost(e.target.value)} inputMode="decimal" placeholder="450.00" className={styles.control} />
        </label>
        <label className={styles.field} style={{ width: 160 }}>Selling price (₹)
          <input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" placeholder="Optional" className={styles.control} />
        </label>
        <span style={{ color: "#475569", paddingBottom: 10 }}>Total pieces: <strong>{total}</strong></span>
      </div>
      {message && <p role="alert" style={{ color: "#b91c1c", margin: 0 }}>{message}</p>}
      <div style={{ display: "flex", gap: 10 }}>
        <button type="button" className={styles.primaryButton} disabled={busy || tooMany} onClick={add}>
          {busy ? "Adding…" : "Put on the purchase"}
        </button>
        <button type="button" className={styles.secondaryButton} onClick={() => setOpen(false)}>Close</button>
      </div>
      <small style={{ color: "#64748b" }}>One line is added for each box with a number. New sizes and colours get their codes and barcodes automatically; ones that already exist are reused.</small>
    </div>
  );
}
