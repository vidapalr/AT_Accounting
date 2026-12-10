"use client";

import { useMemo, useState } from "react";

import { checkFacts, FACTS, unconfirmed, type Flag } from "@/lib/bank-report/facts";
import { saveBankFactsAction } from "@/lib/bank-report-actions";

type Props = {
  reportId: number;
  values: Record<string, string>;
  confirmed: Record<string, string>;
  refs: { thisYear: number; booksStartYear: number | null; averageBill: string | null; billCount: number };
  planFlags: Flag[];
  chapterTitles: Record<string, string>;
};

const box: React.CSSProperties = { border: "1px solid #e2e8f0", borderRadius: 10, padding: 12, background: "#fff" };

/**
 * Bank project report, beside the chapters: every fact only the owner knows, in one place. Figures are checked as
 * they are typed: red must be fixed before saving; amber shows the owner's figure and the books' figure and needs
 * "I have checked this figure". Saving puts the facts into every chapter that is still the app's draft.
 */
export default function BankFactsPanel({ reportId, values, confirmed, refs, planFlags, chapterTitles }: Props) {
  const [v, setV] = useState<Record<string, string>>(values);
  const [ticks, setTicks] = useState<Record<string, string>>(confirmed);
  const bookRefs = useMemo(() => ({ ...refs, averageBillPaise: refs.averageBill === null ? null : BigInt(refs.averageBill) }), [refs]);
  const flags = useMemo(() => checkFacts(v, bookRefs), [v, bookRefs]);
  const errors = flags.filter((f) => f.level === "error");
  const open = unconfirmed([...flags, ...planFlags], ticks);
  const gaps = FACTS.filter((f) => !f.optional && !(v[f.key] ?? "").trim()).length;
  const flagFor = (k: string) => flags.filter((f) => f.key === k);

  const tick = (f: Flag, on: boolean) => setTicks((t) => {
    const n = { ...t };
    if (on) n[f.key] = f.text; else delete n[f.key];
    return n;
  });
  const tickBox = (f: Flag) => (
    <label style={{ display: "block", fontSize: 13, marginTop: 4 }}>
      <input type="checkbox" checked={ticks[f.key] === f.text} onChange={(e) => tick(f, e.target.checked)} /> I have checked this figure
    </label>
  );

  return (
    <form action={saveBankFactsAction} style={{ display: "grid", gap: 10 }}>
      <input type="hidden" name="id" value={String(reportId)} />
      {[...flags, ...planFlags].filter((f) => f.level === "warn" && ticks[f.key] === f.text).map((f) => (
        <input key={f.key} type="hidden" name={`confirm_${f.key}`} value={f.text} />
      ))}
      <div style={{ ...box, background: "#f8fafc" }}>
        <strong>Facts for the report</strong>
        <div style={{ color: "#475569", fontSize: 14, marginTop: 4 }}>
          Type each fact once here; it goes into the chapters on the left. {gaps > 0 ? <><strong>{gaps}</strong> still empty.</> : "All filled."}
          {errors.length > 0 && <div style={{ color: "#b91c1c" }}>{errors.length} to fix before saving.</div>}
          {open.length > 0 && <div style={{ color: "#b45309" }}>{open.length} figure{open.length === 1 ? "" : "s"} to check.</div>}
        </div>
      </div>

      {planFlags.length > 0 && (
        <div style={{ ...box, borderColor: "#fcd34d", background: "#fffbeb" }}>
          <strong>Checks on the plan figures</strong>
          {planFlags.map((f) => (
            <div key={f.key} style={{ marginTop: 6, fontSize: 14 }}>{f.text}{tickBox(f)}</div>
          ))}
          <div style={{ fontSize: 13, color: "#64748b", marginTop: 6 }}>Change these in sections 1–5 above, or tick once you have checked them.</div>
        </div>
      )}

      {FACTS.map((f, i) => {
        const heading = i === 0 || FACTS[i - 1].chapter !== f.chapter ? chapterTitles[f.chapter] : null;
        const mine = flagFor(f.key);
        const border = mine.some((x) => x.level === "error") ? "#dc2626" : mine.length ? "#f59e0b" : "#cbd5e1";
        return (
          <div key={f.key}>
            {heading && <div style={{ fontWeight: 600, marginTop: 8, color: "#334155" }}>{heading}</div>}
            <label style={{ display: "block", fontSize: 14 }}>
              {f.label.charAt(0).toUpperCase() + f.label.slice(1)}{f.optional ? " (optional)" : ""}
              {f.kind === "text" ? (
                <textarea name={`fact_${f.key}`} value={v[f.key] ?? ""} rows={2} placeholder={f.hint} onChange={(e) => setV({ ...v, [f.key]: e.target.value })}
                  style={{ width: "100%", padding: 8, border: `1px solid ${border}`, borderRadius: 6 }} />
              ) : (
                <input name={`fact_${f.key}`} value={v[f.key] ?? ""} inputMode="decimal" placeholder={f.hint ?? (f.kind === "year" ? "e.g. 2019" : "")}
                  onChange={(e) => setV({ ...v, [f.key]: e.target.value })} style={{ width: "100%", padding: 8, border: `1px solid ${border}`, borderRadius: 6 }} />
              )}
            </label>
            {mine.map((x) => (
              <div key={x.text} role={x.level === "error" ? "alert" : "status"} style={{ fontSize: 13, color: x.level === "error" ? "#b91c1c" : "#b45309" }}>
                {x.text}{x.level === "warn" && tickBox(x)}
              </div>
            ))}
          </div>
        );
      })}
      <div style={{ position: "sticky", bottom: 0, background: "#fff", padding: "8px 0" }}>
        <button type="submit" className="btn-link btn-link-primary" disabled={errors.length > 0} style={{ width: "100%" }}>
          {errors.length > 0 ? "Fix the red fields to save" : "Save facts and update the chapters"}
        </button>
      </div>
    </form>
  );
}
