/**
 * Author: Ravi Shanker Vidapalapati
 * Created (22 Dec 2026, tracker 1.76, owner: "Upload Form 16 from the previous employer"): reads a Form 16 with the
 * assistant and returns its figures for the owner to check. Nothing is saved here; the owner sees every figure in a
 * form and saves only after checking it (the figures are checked again by checkForm16).
 * Change (22 Dec 2026 evening, owner's real Form 16 refused with "status 400"):
 * Before: one PDF; a refusal showed only its status number. Now: Part A and Part B can be sent together (employers
 * often issue them as two files: Part A has the TAN and tax deducted, Part B the salary figures); a refusal shows the
 * assistant service's own reason and is written to the server log; papers use AI_DOCUMENT_MODEL. Why: with one part
 * the figures can never all be found, and a bare number gave no way to tell what was wrong.
 */
import "server-only";
import { AI_API_KEY, AI_DOCUMENT_MODEL } from "@/lib/app-config";
import { aiRefusalReason as refusalReason, form16FromReading, type Form16Figures } from "@/lib/my-money-tax";

// Change (23 Dec 2026, review D33-03/04): tds is Part A's total tax deducted only (Part B's tax payable is a different
// figure and is never used for it); otherDeductions added (section 16 besides the standard deduction).
const ASK = `These are pages of one Indian Form 16 (salary TDS certificate). Part A and Part B may be in separate files;
read them together. Answer with ONLY one JSON object, no other words:
{"employerName": string, "employerTan": string, "periodFrom": "YYYY-MM-DD", "periodTo": "YYYY-MM-DD",
 "grossSalary": number, "exemptions": number, "standardDeduction": number, "otherDeductions": number,
 "taxableSalary": number, "tds": number}
periodFrom / periodTo: "Period with the Employer" (not the assessment year). grossSalary: Part B item 1(d) total gross
salary. exemptions: total exemption claimed under section 10 (item 2). standardDeduction: the standard deduction under
section 16(ia). otherDeductions: other deductions under section 16 (entertainment allowance 16(ii), tax on employment /
professional tax 16(iii)), 0 if none. taxableSalary: income chargeable under the head "Salaries". tds: the total amount
of tax deducted in Part A only; if Part A is not among these pages, use null (never the tax payable from Part B).
Amounts in rupees as plain numbers. Use null for anything not shown.`;

export async function readForm16Pdf(pdfs: Buffer[]): Promise<{ ok: true; figures: Form16Figures } | { ok: false; problem: string }> {
  if (!AI_API_KEY) return { ok: false, problem: "The assistant is not set up on the server; type the figures from Form 16 instead." };
  let res: Response;
  try {
    res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": AI_API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: AI_DOCUMENT_MODEL, max_tokens: 800,
        messages: [{ role: "user", content: [
          ...pdfs.map((pdf) => ({ type: "document", source: { type: "base64", media_type: "application/pdf", data: pdf.toString("base64") } })),
          { type: "text", text: ASK },
        ] }],
      }),
      signal: AbortSignal.timeout(90000),
    });
  } catch {
    return { ok: false, problem: "The assistant could not be reached. Try again, or type the figures from Form 16." };
  }
  if (!res.ok) {
    const reason = refusalReason(await res.json().catch(() => null));
    console.error(`Form 16 reading refused: status ${res.status}, model ${AI_DOCUMENT_MODEL}: ${reason || "(no reason given)"}`);
    return { ok: false, problem: `The assistant could not read it (status ${res.status}${reason ? `: ${reason}` : ""}). Type the figures from Form 16 instead, and send this message to your developer.` };
  }
  const data = (await res.json().catch(() => null)) as { content?: Array<{ type: string; text?: string }> } | null;
  const text = (data?.content ?? []).filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
  const json = /\{[\s\S]*\}/.exec(text)?.[0];
  if (!json) return { ok: false, problem: "The assistant could not find the Form 16 figures in these PDFs. Type them instead." };
  try {
    return { ok: true, figures: form16FromReading(JSON.parse(json)) };
  } catch {
    return { ok: false, problem: "The assistant's answer could not be read. Type the figures from Form 16." };
  }
}
