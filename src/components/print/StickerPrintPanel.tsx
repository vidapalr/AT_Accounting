"use client";

import { useState } from "react";

import { stickerSteps, type StickerData } from "@/lib/escpos";
import ThermalPrintButton from "./ThermalPrintButton";

const MAX = 200;

/**
 * How many stickers of each item, then print. The numbers typed here are the ones printed (no extra button);
 * the total is shown before printing, and printing can be stopped.
 */
export default function StickerPrintPanel({ items }: { items: Array<StickerData & { variantId: number; count: number }> }) {
  const [counts, setCounts] = useState<Record<number, string>>(() => Object.fromEntries(items.map((i) => [i.variantId, String(i.count)])));
  const n = (id: number) => Math.max(0, Math.min(MAX, Math.floor(Number(counts[id]) || 0)));
  const pages = items.flatMap((i) => Array.from({ length: n(i.variantId) }, () => stickerSteps(i))).slice(0, MAX);
  return (
    <div style={{ display: "grid", gap: 12 }}>
      <table style={{ borderCollapse: "collapse", width: "100%" }}>
        <thead><tr>{["Item", "SKU", "Price", "Stickers"].map((h) => <th key={h} style={{ textAlign: "left", padding: 8, borderBottom: "1px solid #e2e8f0" }}>{h}</th>)}</tr></thead>
        <tbody>
          {items.map((it) => (
            <tr key={it.variantId}>
              <td style={{ padding: 8 }}>{it.name}{it.detail ? ` · ${it.detail}` : ""}</td>
              <td style={{ padding: 8 }}>{it.sku}</td>
              <td style={{ padding: 8 }}>{it.price !== null ? `₹${it.price.toLocaleString("en-IN", { minimumFractionDigits: 2 })}` : <span style={{ color: "#b91c1c" }}>No price yet</span>}{it.priceCode ? <strong style={{ marginLeft: 8 }}>prints {it.priceCode}</strong> : null}</td>
              <td style={{ padding: 8 }}>
                <input
                  aria-label={`Stickers for ${it.name}`}
                  value={counts[it.variantId] ?? ""}
                  onChange={(e) => setCounts((c) => ({ ...c, [it.variantId]: e.target.value.replace(/[^\d]/g, "") }))}
                  onFocus={(e) => e.target.select()}
                  inputMode="numeric"
                  style={{ width: 80, padding: 8, fontSize: 16 }}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {pages.length === 0 ? (
        <p>Type how many stickers you need.</p>
      ) : (
        <ThermalPrintButton pages={pages} label={`Print ${pages.length} sticker${pages.length === 1 ? "" : "s"}`} title="Price stickers" />
      )}
    </div>
  );
}
