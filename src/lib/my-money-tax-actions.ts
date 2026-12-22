"use server";
/**
 * Author: Ravi Shanker Vidapalapati
 * Created (22 Dec 2026, tracker 1.76): My money > Business and tax: read a Form 16 PDF with the assistant (nothing
 * saved), save a checked Form 16 (with its PDF), take one off. Owner only (requireGroupOwner, on the server); every row
 * is the owner's own.
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { db } from "@/lib/db";
import { requireGroupOwner } from "@/lib/auth";
import { parseRupees } from "@/lib/reports/money";
import { MAX_DOCUMENT_SIZE } from "@/lib/document-storage";
import { checkForm16, type Form16Figures } from "@/lib/my-money-tax";
import { removeForm16, saveForm16 } from "@/lib/my-money-business-data";
import { readForm16Pdf } from "@/lib/ai/form16-reader";

const PAGE = "/accounting/my-money";

/** What the client shows in the form: rupees as text ("" when the assistant found nothing). */
export type Form16Text = { employerName: string; employerTan: string; periodFrom: string; periodTo: string; grossSalary: string; exemptions: string; standardDeduction: string; taxableSalary: string; tds: string };
const rupeeText = (p: bigint) => (p === 0n ? "" : `${p / 100n}${p % 100n ? `.${String(p % 100n).padStart(2, "0")}` : ""}`);

export async function readForm16Action(form: FormData): Promise<{ ok: true; figures: Form16Text } | { ok: false; problem: string }> {
  await requireGroupOwner();
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, problem: "Choose the Form 16 PDF first." };
  if (file.size > MAX_DOCUMENT_SIZE) return { ok: false, problem: "The PDF is bigger than 5 MB." };
  const buffer = Buffer.from(await file.arrayBuffer());
  if (buffer.subarray(0, 5).toString("ascii") !== "%PDF-") return { ok: false, problem: "That file is not a PDF." };
  const r = await readForm16Pdf(buffer);
  if (!r.ok) return r;
  const f = r.figures;
  return { ok: true, figures: {
    employerName: f.employerName, employerTan: f.employerTan ?? "", periodFrom: f.periodFrom ?? "", periodTo: f.periodTo ?? "",
    grossSalary: rupeeText(f.grossSalary), exemptions: rupeeText(f.exemptions), standardDeduction: rupeeText(f.standardDeduction),
    taxableSalary: rupeeText(f.taxableSalary), tds: rupeeText(f.tds),
  } };
}

export async function saveForm16Action(form: FormData): Promise<void> {
  const user = await requireGroupOwner();
  const year = Number(form.get("tax_year"));
  const back = `${PAGE}?tab=tax&year=${year}`;
  if (!Number.isInteger(year) || year < 2020 || year > 2100) redirect(`${PAGE}?tab=tax`);
  const text = (k: string, n = 150) => String(form.get(k) ?? "").replace(/\s+/g, " ").trim().slice(0, n);
  const money = (k: string): bigint | null => { const t = text(k, 20); if (t === "") return 0n; const p = parseRupees(t); return p === null ? null : p; };
  // Missing is never zero: the three figures every Form 16 has must be typed (0 if truly nil).
  const blank = ["gross_salary", "taxable_salary", "tds"].filter((k) => text(k, 20) === "");
  if (blank.length) redirect(`${back}&f16=${encodeURIComponent("Fill in gross salary, taxable salary and tax deducted (type 0 if there was none).")}`);
  const amounts = ["gross_salary", "exemptions", "standard_deduction", "taxable_salary", "tds"].map(money);
  if (amounts.some((a) => a === null)) redirect(`${back}&f16=${encodeURIComponent("Amounts must be numbers, like 850000 or 8,50,000.")}`);
  const [grossSalary, exemptions, standardDeduction, taxableSalary, tds] = amounts as bigint[];
  const f: Form16Figures = {
    employerName: text("employer_name"), employerTan: text("employer_tan", 10).toUpperCase() || null,
    periodFrom: text("period_from", 10) || null, periodTo: text("period_to", 10) || null,
    grossSalary, exemptions, standardDeduction, taxableSalary, tds,
  };
  const problems = checkForm16(f, year);
  if (problems.length) redirect(`${back}&f16=${encodeURIComponent(problems.join(" "))}`);
  const file = form.get("file");
  let upload: { buffer: Buffer; name: string } | null = null;
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_DOCUMENT_SIZE) redirect(`${back}&f16=${encodeURIComponent("The PDF is bigger than 5 MB.")}`);
    upload = { buffer: Buffer.from(await file.arrayBuffer()), name: file.name };
  }
  const id = Number(form.get("id")) || null;
  const r = await saveForm16(db, { businessId: user.legal_business_id, ownerId: user.id, taxYear: year, id, f, readByAssistant: form.get("read_by_assistant") === "1", file: upload });
  if (!r.ok) redirect(`${back}&f16=${encodeURIComponent(r.problem)}`);
  revalidatePath(PAGE);
  redirect(`${back}&f16=saved`);
}

export async function removeForm16Action(form: FormData): Promise<void> {
  const user = await requireGroupOwner();
  const year = Number(form.get("tax_year"));
  await removeForm16(db, user.legal_business_id, user.id, Number(form.get("id")));
  revalidatePath(PAGE);
  redirect(`${PAGE}?tab=tax&year=${Number.isInteger(year) ? year : ""}&f16=removed`);
}
