"use client";

import { useEffect, useMemo, useState } from "react";

import { markupValue, parsePercent, totals, VALUE_WORDS, type ValueKind, type ValueRow } from "@/lib/stock-value-core";
import { emailStockValueAction } from "@/lib/stock-value-actions";

/** Rows as sent from the server (paise and quantities as strings, since bigint cannot cross). */
export type WireRow = {
  key: string; variantId: number; sku: string; name: string; place: string; qty: string; cost: string;
  unitCost: string | null; latest: string | null; selling: string | null; minus: boolean;
};

type Props = {
  rows: WireRow[];
  mode: "company" | "place";
  divisionId: number | null;
  placeId: number | null;
  where: string;
  company: string;
  asOn: string;
  bankEmail: string;
};

const toRow = (w: WireRow): ValueRow => ({
  key: w.key, variantId: w.variantId, sku: w.sku, name: w.name, place: w.place, qtyMilli: BigInt(w.qty), costPaise: BigInt(w.cost),
  unitCostPaise: w.unitCost === null ? null : BigInt(w.unitCost), latestPaise: w.latest === null ? null : BigInt(w.latest),
  sellingPaise: w.selling === null ? null : BigInt(w.selling), minus: w.minus,
});
const inr = (p: bigint | null) => (p === null ? "—" : `₹${(Number(p) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const qtyWords = (m: bigint) => (Number(m) / 1000).toLocaleString("en-IN", { maximumFractionDigits: 3 });
const rupeesToPaise = (s: string): bigint | null => (/^\d{1,13}(\.\d{1,2})?$/.test(s.trim()) ? BigInt(Math.round(Number(s.trim()) * 100)) : null);
const cell: React.CSSProperties = { padding: "6px 8px", borderBottom: "1px solid #e2e8f0", textAlign: "left", verticalAlign: "top" };
const num: React.CSSProperties = { ...cell, textAlign: "right", whiteSpace: "nowrap" };

/**
 * Stock > Stock value: the list with its values, search per column, the % added (for all or one item), and copies
 * (print, Excel, email, WhatsApp) that ask which values to show. The bank copy is always at cost.
 */
export default function StockValueList({ rows: wire, mode, divisionId, placeId, where, company, asOn, bankEmail }: Props) {
  const rows = useMemo(() => wire.map(toRow), [wire]);
  const [percent, setPercent] = useState("10");
  const [own, setOwn] = useState<Record<string, string>>({});
  const [find, setFind] = useState({ name: "", sku: "", place: "" });
  const [chooser, setChooser] = useState(false);
  const [pick, setPick] = useState<Record<ValueKind, boolean>>({ COST: true, LATEST: false, SELLING: false, MARKUP: false });
  const [forBank, setForBank] = useState(true);
  const [printing, setPrinting] = useState<ValueKind[] | null>(null);
  const [email, setEmail] = useState(bankEmail);
  const [phone, setPhone] = useState("");
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const bp = parsePercent(percent);
  const overrides = useMemo(() => {
    const o: Record<string, bigint> = {};
    for (const [k, v] of Object.entries(own)) { const p = rupeesToPaise(v); if (p !== null) o[k] = p; }
    return o;
  }, [own]);
  const shown = useMemo(() => {
    const has = (a: string, b: string) => a.toLowerCase().includes(b.trim().toLowerCase());
    return rows.filter((r) => has(r.name, find.name) && has(r.sku, find.sku) && has(r.place, find.place));
  }, [rows, find]);
  const sum = useMemo(() => totals(shown, bp ?? 1000, overrides), [shown, bp, overrides]);
  const pct = bp === null ? percent : (bp / 100).toFixed(bp % 100 ? 2 : 0);
  const label = (k: ValueKind) => (k === "MARKUP" ? `Cost + ${pct}% (not the stock value)` : VALUE_WORDS[k]);

  // The columns a copy shows: cost always on a bank copy; the marked-up figure never on it and never alone.
  const copyCols = (): ValueKind[] => {
    const set = new Set<ValueKind>((Object.keys(pick) as ValueKind[]).filter((k) => pick[k]));
    if (forBank) set.delete("MARKUP");
    if (forBank || set.has("MARKUP") || set.size === 0) set.add("COST");
    return (["COST", "LATEST", "SELLING", "MARKUP"] as ValueKind[]).filter((k) => set.has(k));
  };
  const payload = () => ({
    mode, divisionId, placeId, columns: copyCols(), forBank, percent,
    overrides: Object.fromEntries(Object.entries(own).filter(([, v]) => rupeesToPaise(v) !== null)),
  });

  useEffect(() => {
    if (!printing) return;
    const t = setTimeout(() => { window.print(); setPrinting(null); }, 50);
    return () => clearTimeout(t);
  }, [printing]);

  const valueOf = (r: ValueRow, k: ValueKind) =>
    r.minus ? null : k === "COST" ? r.costPaise : k === "LATEST" ? r.latestPaise : k === "SELLING" ? r.sellingPaise : markupValue(r, bp ?? 1000, overrides);
  const totalOf = (k: ValueKind) => (k === "COST" ? sum.cost : k === "LATEST" ? sum.latest : k === "SELLING" ? sum.selling : sum.markup);

  async function download() {
    setBusy(true); setNote(null);
    try {
      const res = await fetch("/api/stock-value/export", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload()) });
      if (!res.ok) throw new Error(await res.text());
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url; a.download = `stock-value-${asOn}.xlsx`; a.click();
      URL.revokeObjectURL(url);
    } catch {
      setNote({ ok: false, text: "The Excel file could not be made. Try again." });
    } finally { setBusy(false); }
  }
  async function sendEmail() {
    setBusy(true); setNote(null);
    try {
      const r = await emailStockValueAction(payload(), email);
      setNote({ ok: r.ok, text: r.message });
    } catch {
      setNote({ ok: false, text: "The email could not be sent. Try again." });
    } finally { setBusy(false); }
  }
  function whatsapp() {
    const digits = phone.replace(/\D/g, "");
    const to = digits.length === 10 ? `91${digits}` : digits;
    if (to.length < 11) { setNote({ ok: false, text: "Type the 10-digit mobile number." }); return; }
    const text = [`${company}: stock value as on ${asOn} (${where})`, ...copyCols().map((k) => `${label(k)}: ${inr(totalOf(k))}`),
      `Items: ${shown.length - sum.minusRows}`, "The full list follows as an Excel file."].join("\n");
    window.open(`https://wa.me/${to}?text=${encodeURIComponent(text)}`, "_blank", "noopener");
  }

  const cols: ValueKind[] = ["COST", "LATEST", "SELLING", "MARKUP"];
  return (
    <>
      <div className="no-print" style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "end", margin: "8px 0 12px" }}>
        <label>Search item<br /><input value={find.name} onChange={(e) => setFind({ ...find, name: e.target.value })} style={{ padding: 8, width: 200 }} /></label>
        <label>Code<br /><input value={find.sku} onChange={(e) => setFind({ ...find, sku: e.target.value })} style={{ padding: 8, width: 120 }} /></label>
        {mode === "place" && <label>Place<br /><input value={find.place} onChange={(e) => setFind({ ...find, place: e.target.value })} style={{ padding: 8, width: 160 }} /></label>}
        <label>% added to cost<br /><input value={percent} onChange={(e) => setPercent(e.target.value)} inputMode="decimal" style={{ padding: 8, width: 80, borderColor: bp === null ? "#dc2626" : undefined }} /></label>
        <button type="button" className="btn-link btn-link-primary" onClick={() => setChooser(!chooser)}>Print, Excel, email or WhatsApp</button>
      </div>
      {bp === null && <p className="no-print" style={{ color: "#b91c1c" }}>Type the % as a number from 0 to 100, for example 10 or 7.5.</p>}

      {chooser && (
        <div className="no-print" style={{ border: "1px solid #cbd5e1", borderRadius: 10, padding: 14, margin: "0 0 14px", background: "#f8fafc" }}>
          <strong>Which values should this copy show?</strong>
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap", margin: "8px 0" }}>
            <label><input type="checkbox" checked disabled={forBank} onChange={() => undefined} /> {VALUE_WORDS.COST}</label>
            <label><input type="checkbox" checked={pick.LATEST} onChange={(e) => setPick({ ...pick, LATEST: e.target.checked })} /> {VALUE_WORDS.LATEST}</label>
            <label><input type="checkbox" checked={pick.SELLING} onChange={(e) => setPick({ ...pick, SELLING: e.target.checked })} /> {VALUE_WORDS.SELLING}</label>
            <label style={{ color: forBank ? "#94a3b8" : undefined }}>
              <input type="checkbox" disabled={forBank} checked={pick.MARKUP && !forBank} onChange={(e) => setPick({ ...pick, MARKUP: e.target.checked })} /> {label("MARKUP")}
            </label>
          </div>
          <label><input type="checkbox" checked={forBank} onChange={(e) => setForBank(e.target.checked)} /> This copy is for the bank (stock at cost, as banks require)</label>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "end", marginTop: 12 }}>
            <button type="button" className="btn-link" disabled={busy} onClick={() => setPrinting(copyCols())}>Print or save as PDF</button>
            <button type="button" className="btn-link" disabled={busy} onClick={download}>Download Excel</button>
            <label>Email to<br /><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="manager@bank.com" style={{ padding: 8, width: 220 }} /></label>
            <button type="button" className="btn-link" disabled={busy || !email} onClick={sendEmail}>Send email</button>
            <label>WhatsApp to<br /><input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="10-digit mobile" style={{ padding: 8, width: 150 }} /></label>
            <button type="button" className="btn-link" disabled={busy} onClick={whatsapp}>Open WhatsApp</button>
          </div>
          <p style={{ color: "#64748b", margin: "8px 0 0", fontSize: 14 }}>WhatsApp sends the totals; attach the Excel file in the chat for the full list.</p>
          {note && <p role={note.ok ? "status" : "alert"} style={{ color: note.ok ? "#166534" : "#b91c1c", margin: "8px 0 0" }}>{note.text}</p>}
        </div>
      )}

      <div className="no-print" style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", marginBottom: 12 }}>
        {cols.map((k) => (
          <div key={k} style={{ border: "1px solid #e2e8f0", borderRadius: 10, padding: 12, background: "#fff" }}>
            <div style={{ color: "#64748b", fontSize: 14 }}>{label(k)}</div>
            <div style={{ fontSize: 22, fontWeight: 700 }}>{inr(totalOf(k))}</div>
            {k === "LATEST" && sum.noLatest > 0 && <div style={{ color: "#64748b", fontSize: 13 }}>{sum.noLatest} never bought on a bill: at cost</div>}
            {k === "SELLING" && sum.noSelling > 0 && <div style={{ color: "#64748b", fontSize: 13 }}>{sum.noSelling} without a selling price</div>}
          </div>
        ))}
      </div>
      {sum.minusRows > 0 && <p className="no-print" style={{ color: "#b45309" }}>{sum.minusRows} item{sum.minusRows === 1 ? " shows" : "s show"} below zero (sold before the purchase was entered). Shown in red, left out of the totals.</p>}

      <div className="no-print" style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", background: "#fff" }}>
          <thead>
            <tr>
              {["Item", "Code", ...(mode === "place" ? ["Place"] : []), "Quantity", "Cost per piece"].map((h) => <th key={h} style={cell}>{h}</th>)}
              {cols.map((k) => <th key={k} style={{ ...num, textAlign: "right" }}>{label(k)}</th>)}
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && <tr><td style={cell} colSpan={9}>{rows.length === 0 ? "No stock here yet." : "Nothing matches the search."}</td></tr>}
            {shown.map((r) => (
              <tr key={r.key} style={r.minus ? { color: "#b91c1c" } : undefined}>
                <td style={cell}>{r.name}</td>
                <td style={cell}>{r.sku}</td>
                {mode === "place" && <td style={cell}>{r.place}</td>}
                <td style={num}>{qtyWords(r.qtyMilli)}</td>
                <td style={num}>{inr(r.unitCostPaise)}</td>
                {cols.slice(0, 3).map((k) => <td key={k} style={num}>{inr(valueOf(r, k))}</td>)}
                <td style={num}>
                  {r.minus ? "—" : (
                    <input aria-label={`Figure for ${r.name}`} value={own[r.key] ?? ""} placeholder={(Number(markupValue(r, bp ?? 1000, {})) / 100).toFixed(2)}
                      onChange={(e) => setOwn({ ...own, [r.key]: e.target.value })} inputMode="decimal"
                      style={{ width: 110, padding: 4, textAlign: "right", borderColor: own[r.key] && rupeesToPaise(own[r.key]) === null ? "#dc2626" : undefined }} />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {printing && (
        <div className="print-only">
          <h2 style={{ margin: "0 0 4px" }}>{company}: stock value list</h2>
          <p style={{ margin: "0 0 10px" }}>{where}, as on {asOn}. Values shown: {printing.map(label).join("; ")}.</p>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
            <thead><tr>{["Item", "Code", ...(mode === "place" ? ["Place"] : []), "Quantity", "Cost per piece", ...printing.map(label)].map((h) => <th key={h} style={cell}>{h}</th>)}</tr></thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.key}>
                  <td style={cell}>{r.name}</td><td style={cell}>{r.sku}</td>{mode === "place" && <td style={cell}>{r.place}</td>}
                  <td style={num}>{qtyWords(r.qtyMilli)}</td><td style={num}>{inr(r.unitCostPaise)}</td>
                  {printing.map((k) => <td key={k} style={num}>{inr(valueOf(r, k))}</td>)}
                </tr>
              ))}
              <tr style={{ fontWeight: 700 }}>
                <td style={cell} colSpan={mode === "place" ? 3 : 2}>Total</td><td style={num}>{qtyWords(sum.qtyMilli)}</td><td style={num} />
                {printing.map((k) => <td key={k} style={num}>{inr(totalOf(k))}</td>)}
              </tr>
            </tbody>
          </table>
          {printing.includes("MARKUP") && <p>&ldquo;Cost + {pct}%&rdquo; is a planning figure, not the value of the stock.</p>}
          {sum.minusRows > 0 && <p>{sum.minusRows} item(s) below zero on the books are left out of the totals.</p>}
        </div>
      )}
    </>
  );
}
