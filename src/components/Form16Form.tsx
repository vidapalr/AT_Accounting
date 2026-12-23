"use client";
/**
 * Author: Ravi Shanker Vidapalapati
 * Created (22 Dec 2026, tracker 1.76): add or change a Form 16 in My money > Business and tax. Choose the PDF and press
 * "Read it for me": the assistant reads the figures into the boxes (nothing is saved). Check every figure, change any
 * that are wrong, then Save; the PDF is kept privately with it. The figures can also be typed without a PDF.
 * Change (22 Dec 2026 evening, owner's Form 16 came as Part A and Part B): Before: one PDF. Now: one or two PDFs are
 * chosen together and read together; after reading, the screen says which tax year the Form 16 will be saved under
 * (from its period), when that is not the year open on screen.
 */
import { useRef, useState } from "react";

import { taxYearLabel } from "@/lib/tax/tax-year";

import SubmitButton from "@/components/SubmitButton";
import { Field } from "@/components/ui";
import { readForm16Action, saveForm16Action, type Form16Text } from "@/lib/my-money-tax-actions";
import { fieldFull as field, formGrid, muted } from "@/lib/ui/styles";

const EMPTY: Form16Text = { employerName: "", employerTan: "", periodFrom: "", periodTo: "", grossSalary: "", exemptions: "", standardDeduction: "", otherDeductions: "", taxableSalary: "", tds: "" };

export default function Form16Form({ taxYear, id, start }: { taxYear: number; id?: number; start?: Form16Text }) {
  const [v, setV] = useState<Form16Text>(start ?? EMPTY);
  const [reading, setReading] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [read, setRead] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const set = (k: keyof Form16Text) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value });

  async function readIt() {
    const files = Array.from(fileRef.current?.files ?? []);
    if (!files.length) { setMessage({ tone: "error", text: "Choose the Form 16 PDF first (Part A and Part B together if they are two files)." }); return; }
    setReading(true); setMessage(null);
    try {
      const fd = new FormData(); for (const f of files) fd.append("file", f);
      const r = await readForm16Action(fd);
      if (r.ok) {
        setV(r.figures); setRead(true);
        const where = !id && r.year !== null && r.year !== taxYear
          ? ` This Form 16 is for ${taxYearLabel(r.year)} (from its period), so it will be saved under ${taxYearLabel(r.year)}.` : "";
        // Review D33-03 (23 Dec 2026): tax deducted comes only from Part A; when it is not found the box stays empty.
        // Review D34-03 (23 Dec 2026): every figure not found is named, so nothing missing passes unnoticed.
        const notFound = r.missing.length ? ` Not found, so type them from the PDF: ${r.missing.join(", ")}.` : "";
        setMessage({ tone: r.missing.length ? "error" : "ok", text: `Read. Check every figure against the PDF and change any that are wrong, then press Save.${where}${notFound}` });
      } else setMessage({ tone: "error", text: r.problem });
    } catch {
      setMessage({ tone: "error", text: "Could not read it just now. Try again, or type the figures." });
    } finally {
      setReading(false);
    }
  }

  return (
    <form action={saveForm16Action} style={{ display: "grid", gap: 12 }}>
      <input type="hidden" name="tax_year" value={taxYear} />
      {id ? <input type="hidden" name="id" value={id} /> : null}
      <input type="hidden" name="read_by_assistant" value={read ? "1" : "0"} />
      <Field label="Form 16 PDF" hint={id ? "Choose PDFs only to replace the one kept." : "If Part A and Part B are two files, choose both together. Up to 5 MB each. Kept privately; only you can open it."}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <input ref={fileRef} type="file" name="file" accept="application/pdf" multiple />
          <button type="button" className="btn-link" onClick={readIt} disabled={reading}>{reading ? "Reading…" : "Read it for me"}</button>
        </div>
      </Field>
      {message && <p role="status" style={{ margin: 0, color: message.tone === "error" ? "#b91c1c" : "#166534" }}>{message.text}</p>}
      <div style={formGrid}>
        <Field label="Employer"><input name="employer_name" required value={v.employerName} onChange={set("employerName")} style={field} /></Field>
        <Field label="Employer TAN" hint="10 letters and numbers, from Part A"><input name="employer_tan" value={v.employerTan} onChange={set("employerTan")} style={field} maxLength={10} /></Field>
        <Field label="Worked there from"><input type="date" name="period_from" value={v.periodFrom} onChange={set("periodFrom")} style={field} /></Field>
        <Field label="Worked there until"><input type="date" name="period_to" value={v.periodTo} onChange={set("periodTo")} style={field} /></Field>
        <Field label="Gross salary (₹)"><input name="gross_salary" required inputMode="decimal" value={v.grossSalary} onChange={set("grossSalary")} style={field} /></Field>
        <Field label="Exempt allowances (₹)"><input name="exemptions" inputMode="decimal" value={v.exemptions} onChange={set("exemptions")} style={field} /></Field>
        <Field label="Standard deduction (₹)"><input name="standard_deduction" inputMode="decimal" value={v.standardDeduction} onChange={set("standardDeduction")} style={field} /></Field>
        <Field label="Other deductions (₹)" hint="Section 16, besides the standard deduction: professional tax"><input name="other_deductions" inputMode="decimal" value={v.otherDeductions} onChange={set("otherDeductions")} style={field} /></Field>
        <Field label="Taxable salary (₹)" hint="Income under the head Salaries"><input name="taxable_salary" required inputMode="decimal" value={v.taxableSalary} onChange={set("taxableSalary")} style={field} /></Field>
        <Field label="Tax deducted (TDS) (₹)" hint="Part A total"><input name="tds" required inputMode="decimal" value={v.tds} onChange={set("tds")} style={field} /></Field>
      </div>
      <p style={{ ...muted, margin: 0 }}>Gross salary − exempt allowances − standard deduction − other deductions should equal taxable salary. If it does not, the save stops and says so.</p>
      <div><SubmitButton label={id ? "Save changes" : "Save Form 16"} /></div>
    </form>
  );
}
