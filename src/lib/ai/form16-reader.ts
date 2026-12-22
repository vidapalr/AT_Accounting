/**
 * Author: Ravi Shanker Vidapalapati
 * Created (22 Dec 2026, tracker 1.76, owner: "Upload Form 16 from the previous employer"): reads a Form 16 PDF with
 * the assistant and returns its figures for the owner to check. Nothing is saved here; the owner sees every figure in
 * a form and saves only after checking it (the figures are checked again by checkForm16).
 */
import "server-only";
import { AI_API_KEY, AI_MODEL } from "@/lib/app-config";
import { form16FromReading, type Form16Figures } from "@/lib/my-money-tax";

const ASK = `This is an Indian Form 16 (salary TDS certificate). Read Part A and Part B and answer with ONLY one JSON object, no other words:
{"employerName": string, "employerTan": string, "periodFrom": "YYYY-MM-DD", "periodTo": "YYYY-MM-DD",
 "grossSalary": number, "exemptions": number, "standardDeduction": number, "taxableSalary": number, "tds": number}
grossSalary: gross salary (total of salary, perquisites and profits in lieu). exemptions: allowances exempt under the
Act. standardDeduction: the standard deduction. taxableSalary: income chargeable under the head Salaries. tds: total
tax deducted and deposited (Part A total). Amounts in rupees as plain numbers. Use null for anything not on the form.`;

export async function readForm16Pdf(pdf: Buffer): Promise<{ ok: true; figures: Form16Figures } | { ok: false; problem: string }> {
  if (!AI_API_KEY) return { ok: false, problem: "The assistant is not set up on the server; type the figures from Form 16 instead." };
  let res: Response;
  try {
    res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": AI_API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: AI_MODEL, max_tokens: 800,
        messages: [{ role: "user", content: [
          { type: "document", source: { type: "base64", media_type: "application/pdf", data: pdf.toString("base64") } },
          { type: "text", text: ASK },
        ] }],
      }),
      signal: AbortSignal.timeout(90000),
    });
  } catch {
    return { ok: false, problem: "The assistant could not be reached. Try again, or type the figures from Form 16." };
  }
  if (!res.ok) return { ok: false, problem: `The assistant could not read it just now (status ${res.status}). Try again, or type the figures.` };
  const data = (await res.json().catch(() => null)) as { content?: Array<{ type: string; text?: string }> } | null;
  const text = (data?.content ?? []).filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
  const json = /\{[\s\S]*\}/.exec(text)?.[0];
  if (!json) return { ok: false, problem: "The assistant could not find the Form 16 figures in this PDF. Type them instead." };
  try {
    return { ok: true, figures: form16FromReading(JSON.parse(json)) };
  } catch {
    return { ok: false, problem: "The assistant's answer could not be read. Type the figures from Form 16." };
  }
}
