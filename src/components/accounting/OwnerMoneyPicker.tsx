"use client";
/**
 * Author: Ravi Shanker Vidapalapati
 * Created (16 Dec 2026, tracker 1.61 review D16b "Owner money selection restricted to 500"): the "which Owner money
 * entry" list on Tax paid. It asks the database for withdrawals of exactly the date and amount in the same form
 * (all dates searched, not the latest 500) and says when none or too many are found. Left empty, the save itself
 * searches the same way and links the one match (or says why it cannot).
 * Fixed date and amount (an older payment's row): pass `date` and `amount`; otherwise it reads the form's
 * `paid_on` and `amount` fields as they are typed.
 */
import { useEffect, useRef, useState } from "react";

type Choice = { id: number; label: string };

export default function OwnerMoneyPicker({ date, amount, style }: { date?: string; amount?: string; style?: React.CSSProperties }) {
  const ref = useRef<HTMLSelectElement>(null);
  const [state, setState] = useState<{ choices: Choice[]; more: boolean; limit: number; asked: string }>({ choices: [], more: false, limit: 50, asked: "" });

  useEffect(() => {
    const form = ref.current?.form;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = () => {
      const d = date ?? (form?.elements.namedItem("paid_on") as HTMLInputElement | null)?.value ?? "";
      const a = amount ?? (form?.elements.namedItem("amount") as HTMLInputElement | null)?.value ?? "";
      if (!d || !a) { setState((s) => ({ ...s, choices: [], more: false, asked: "" })); return; }
      fetch(`/api/tax/owner-money?date=${encodeURIComponent(d)}&amount=${encodeURIComponent(a)}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
        .then((j) => setState({ choices: j.choices ?? [], more: !!j.more, limit: j.limit ?? 50, asked: `${a} on ${d}` }))
        .catch(() => setState({ choices: [], more: false, limit: 50, asked: "error" }));
    };
    const later = () => { clearTimeout(timer); timer = setTimeout(ask, 400); };
    ask();
    if (date === undefined) {
      form?.addEventListener("input", later);
      form?.addEventListener("change", later);
    }
    return () => { clearTimeout(timer); form?.removeEventListener("input", later); form?.removeEventListener("change", later); };
  }, [date, amount]);

  const note = state.asked === "error" ? "Could not look up Owner money just now; leave this empty and the save will search."
    : !state.asked ? "Type the date and amount; matching Owner money withdrawals are shown here."
    : state.choices.length === 0 ? `No unlinked Owner money withdrawal of ₹${state.asked} (all dates searched).`
    : state.more ? `Showing the first ${state.limit}; more match. Pick one, or leave empty to see them named.`
    : `${state.choices.length} found for ₹${state.asked}.`;
  return (
    <>
      <select ref={ref} name="owner_money_id" defaultValue="" style={style}>
        <option value="">{state.choices.length === 1 ? "Leave empty to link the one found" : "Choose…"}</option>
        {state.choices.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
      </select>
      <span style={{ display: "block", fontSize: 13, color: "#64748b" }}>{note}</span>
    </>
  );
}
