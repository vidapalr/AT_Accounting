"use client";

import { useState } from "react";

import { scannedCode } from "@/lib/escpos";

/**
 * Count by scanning: each scan of a sticker's barcode (or a typed SKU) adds 1 to that item's "You counted" box on
 * this form. Nothing is saved until Save count is pressed.
 */
export default function CountScanBox({ codes }: { codes: Record<string, { id: number; name: string }> }) {
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const add = () => {
    const code = scannedCode(text).toLowerCase();
    setText("");
    if (!code) return;
    const hit = codes[code];
    const box = hit ? (document.querySelector(`input[name="counted_${hit.id}"]`) as HTMLInputElement | null) : null;
    if (hit && !box && document.querySelector(`input[data-item="${hit.id}"]`)) {
      setNote(`${hit.name} is counted by batch: type the number in the row of its batch.`);
      return;
    }
    if (!hit || !box) { setNote(`No item with code ${code} in this list. Search for it above, then scan again.`); return; }
    const now = (Number(box.value) || 0) + 1;
    box.value = String(now);
    box.style.background = "#ecfdf5";
    setNote(`${hit.name}: ${now} counted.`);
  };
  return (
    <label style={{ display: "grid", gap: 4, margin: "0 0 12px", maxWidth: 520 }}>
      Scan to count (each scan adds 1)
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
        placeholder="Scan the sticker's barcode or type the SKU, then Enter"
        autoComplete="off"
        style={{ fontSize: 16, padding: "10px 12px", minHeight: 44 }}
      />
      {note && <span role="status" style={{ color: note.startsWith("No item") ? "#b91c1c" : "#166534" }}>{note}</span>}
    </label>
  );
}
