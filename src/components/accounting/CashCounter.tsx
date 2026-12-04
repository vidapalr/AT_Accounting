"use client";

import { useEffect, useRef, useState } from "react";

import { NOTE_KINDS, notesValue, type NoteCounts } from "@/lib/cash-notes";
import { checkHandover, type Direction, type Handover } from "@/lib/cash-handover";

type CashWhen = { field: string; prefix?: string; equals?: string; nonEmpty?: boolean };
type Props = {
  direction: Direction;
  banks: Array<{ id: number; label: string }>;
  /** Who hands over notes on the other side: "customer", "supplier", "person". */
  person?: string;
  /** Inside a plain form: the amount box's name, when this payment is cash, and the hidden field to fill. */
  amountField?: string;
  cashWhen?: CashWhen;
  name?: string;
  /** Inside a form that keeps its own state (billing): the amount, and where the counted notes go. */
  amount?: string;
  onChange?: (json: string) => void;
};

const inr = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const noteBtn: React.CSSProperties = { minWidth: 64, minHeight: 48, fontSize: 16, fontWeight: 600, borderRadius: 10, border: "1px solid #cbd5e1", background: "#fff", cursor: "pointer", position: "relative" };
const badge: React.CSSProperties = { position: "absolute", top: -8, right: -8, background: "#2563eb", color: "#fff", borderRadius: 999, fontSize: 12, minWidth: 22, height: 22, display: "grid", placeItems: "center", padding: "0 6px" };

function NoteTaps({ notes, onChange, label }: { notes: NoteCounts; onChange: (n: NoteCounts) => void; label: string }) {
  const bump = (v: number, by: number) => {
    const n = Math.max(0, (notes[String(v)] ?? 0) + by);
    const next = { ...notes };
    if (n > 0) next[String(v)] = n; else delete next[String(v)];
    onChange(next);
  };
  return (
    <div>
      <div style={{ fontWeight: 600, marginBottom: 6 }}>{label}</div>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        {NOTE_KINDS.map((v) => (
          <div key={v} style={{ display: "grid", gap: 2, justifyItems: "center" }}>
            <button type="button" style={noteBtn} onClick={() => bump(v, 1)} aria-label={`${label}: add a Rs ${v} note`}>
              ₹{v}{notes[String(v)] ? <span style={badge}>{notes[String(v)]}</span> : null}
            </button>
            {notes[String(v)] ? <button type="button" onClick={() => bump(v, -1)} style={{ fontSize: 12, border: 0, background: "none", color: "#64748b", cursor: "pointer" }} aria-label={`${label}: take away a Rs ${v} note`}>− one</button> : <span style={{ height: 18 }} />}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Count the notes on a cash payment (bills, refunds, expenses, supplier payments, advances): tap a note for each one
 * handed over, see the change due, and give the change in notes or by UPI. Optional; it must add up when used.
 */
export default function CashCounter(props: Props) {
  const { direction, banks } = props;
  const person = props.person ?? (direction === "IN" ? "customer" : "person");
  const holder = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [isCash, setIsCash] = useState(!props.cashWhen);
  const [formAmount, setFormAmount] = useState("");
  const [given, setGiven] = useState<NoteCounts>({});
  const [givenCoins, setGivenCoins] = useState("");
  const [back, setBack] = useState<NoteCounts>({});
  const [backCoins, setBackCoins] = useState("");
  const [online, setOnline] = useState("");
  const [bankId, setBankId] = useState(banks.length === 1 ? String(banks[0].id) : "");

  // Plain form: follow the amount box and the "paid from / how" choice.
  useEffect(() => {
    if (!props.amountField && !props.cashWhen) return;
    const form = holder.current?.closest("form");
    if (!form) return;
    const read = () => {
      if (props.amountField) setFormAmount(String((form.elements.namedItem(props.amountField) as HTMLInputElement | null)?.value ?? ""));
      if (props.cashWhen) {
        const v = String((form.elements.namedItem(props.cashWhen.field) as HTMLInputElement | null)?.value ?? "");
        const w = props.cashWhen;
        setIsCash(w.equals !== undefined ? v === w.equals : w.prefix !== undefined ? v.startsWith(w.prefix) : w.nonEmpty ? v !== "" : false);
      }
    };
    // Hidden fields filled by other pickers change after their own render, so read again a moment later too.
    const later = () => { read(); setTimeout(read, 60); };
    read();
    form.addEventListener("input", later);
    form.addEventListener("change", later);
    return () => { form.removeEventListener("input", later); form.removeEventListener("change", later); };
  }, [props.amountField, props.cashWhen]);

  const amountRs = Number(props.amount ?? formAmount) || 0;
  const amountPaise = BigInt(Math.round(amountRs * 100));
  const h: Handover = {
    given, givenCoins: Math.max(0, Math.floor(Number(givenCoins) || 0)), back, backCoins: Math.max(0, Math.floor(Number(backCoins) || 0)),
    onlinePaise: BigInt(Math.round((Number(online) || 0) * 100)), onlineBankId: Number(bankId) || null,
  };
  const givenRs = notesValue(given) + h.givenCoins;
  const backRs = notesValue(back) + h.backCoins;
  const due = Math.max(0, givenRs - amountRs);
  const stillDue = Math.max(0, due - backRs - (Number(online) || 0));
  const check = checkHandover(h, direction, amountPaise);
  const json = givenRs > 0 || backRs > 0 || h.onlinePaise > 0n
    ? JSON.stringify({ given, givenCoins: h.givenCoins, back, backCoins: h.backCoins, onlineRs: Number(online) || 0, onlineBankId: Number(bankId) || null })
    : "";
  const report = props.onChange;
  useEffect(() => { report?.(json); }, [json, report]);

  const reset = () => { setGiven({}); setGivenCoins(""); setBack({}); setBackCoins(""); setOnline(""); };
  if (!isCash) return <div ref={holder} />;
  const whoGives = direction === "IN" ? `Notes the ${person} gave` : "Notes you gave";
  const whoBack = direction === "IN" ? "Change you gave back" : `Change the ${person} gave back`;

  return (
    <div ref={holder} style={{ flexBasis: "100%", border: "1px solid #e2e8f0", borderRadius: 10, padding: 12, background: "#f8fafc", display: "grid", gap: 10 }}>
      {props.name ? <input type="hidden" name={props.name} value={json} /> : null}
      <button type="button" onClick={() => setOpen(!open)} style={{ justifySelf: "start", cursor: "pointer", fontSize: 16, padding: "10px 14px", minHeight: 44, borderRadius: 8, border: "1px solid #cbd5e1", background: "#fff" }}>
        {open ? "Hide note counting" : json ? `Notes counted: ₹${inr(givenRs)} given, ₹${inr(backRs + (Number(online) || 0))} change` : "Count the notes (optional)"}
      </button>
      {open && (
        <>
          <NoteTaps label={whoGives} notes={given} onChange={setGiven} />
          <label style={{ display: "flex", gap: 8, alignItems: "center" }}>Coins (₹)<input inputMode="numeric" value={givenCoins} onChange={(e) => setGivenCoins(e.target.value.replace(/\D/g, ""))} style={{ width: 90, padding: 8, fontSize: 16 }} /></label>
          {givenRs > 0 && (
            <div style={{ fontSize: 18, fontWeight: 700, color: due > 0 ? "#92400e" : givenRs < amountRs ? "#b91c1c" : "#166534" }}>
              {due > 0 ? (direction === "IN" ? `Change to give back: ₹${inr(due)}` : `Change to get back from the ${person}: ₹${inr(due)}`) : givenRs < amountRs ? `₹${inr(amountRs - givenRs)} short` : "Exact amount, no change"}
            </div>
          )}
          {due > 0 && (
            <>
              <NoteTaps label={whoBack} notes={back} onChange={setBack} />
              <label style={{ display: "flex", gap: 8, alignItems: "center" }}>Coins back (₹)<input inputMode="numeric" value={backCoins} onChange={(e) => setBackCoins(e.target.value.replace(/\D/g, ""))} style={{ width: 90, padding: 8, fontSize: 16 }} /></label>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <button type="button" onClick={() => setOnline(String(Math.max(0, due - backRs)))} disabled={banks.length === 0} style={{ ...noteBtn, minWidth: 0, padding: "0 14px" }}>
                  {direction === "IN" ? "Rest of the change paid by UPI" : `Rest of the change sent to us by UPI`}
                </button>
                {Number(online) > 0 && (
                  <>
                    <label>₹<input inputMode="decimal" value={online} onChange={(e) => setOnline(e.target.value)} style={{ width: 90, padding: 8, fontSize: 16 }} /></label>
                    <select value={bankId} onChange={(e) => setBankId(e.target.value)} style={{ padding: 8, fontSize: 16 }} aria-label="Bank or UPI account">
                      <option value="">Which bank / UPI?</option>
                      {banks.map((b) => <option key={b.id} value={String(b.id)}>{b.label}</option>)}
                    </select>
                  </>
                )}
              </div>
              {stillDue > 0 && <div style={{ color: "#92400e" }}>₹{inr(stillDue)} of change not noted yet.</div>}
            </>
          )}
          {check.kind === "ERROR" && json ? <div role="alert" style={{ color: "#b91c1c" }}>{check.reason}</div> : null}
          {check.kind === "OK" ? <div style={{ color: "#166534" }}>The notes add up.</div> : null}
          <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
            <button type="button" onClick={reset} style={{ border: 0, background: "none", color: "#64748b", cursor: "pointer", textDecoration: "underline" }}>Clear</button>
            <span style={{ color: "#64748b", fontSize: 13 }}>For closing the day. The amount above is what is saved as paid; change by UPI is booked between the drawer and the bank.</span>
          </div>
        </>
      )}
    </div>
  );
}
