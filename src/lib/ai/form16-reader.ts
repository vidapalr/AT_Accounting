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
import { form16FromReading, missingForm16Fields, type Form16Figures } from "@/lib/my-money-tax";
import { aiNotReadyWords, aiProvider, aiReady, aiTurn, modelFor, type AiBlock } from "./llm";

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

/**
 * Change (23 Dec 2026, tracker 1.84): through aiTurn (llm.ts). Claude reads the PDFs themselves; Ollama cannot read a
 * PDF, so the text of the PDFs is taken out here (pdfToText) and sent instead, with the answer asked as JSON.
 * Change (23 Dec 2026, review D34-03): Before: the files' text was joined and only the total checked, so one unreadable
 * file (a scan, or not a real PDF) among two was accepted, and long text was cut silently at 40,000 letters. Now: every
 * file must open as a PDF (both services); on Ollama every file must hold text, and the one that does not is named;
 * text too long is refused, never cut; and the figures the assistant did not find are named for the owner.
 */
export const FORM16_TEXT_LIMIT = 60000;

export async function readForm16Pdf(pdfs: Buffer[]): Promise<{ ok: true; figures: Form16Figures; missing: string[] } | { ok: false; problem: string }> {
  if (!aiReady()) return { ok: false, problem: `${aiNotReadyWords()} Type the figures from Form 16 instead.` };
  const texts: string[] = [];
  for (const [i, pdf] of pdfs.entries()) {
    const which = pdfs.length > 1 ? `File ${i + 1} of ${pdfs.length}` : "The file";
    try {
      texts.push(await pdfToText(pdf));
    } catch {
      return { ok: false, problem: `${which} could not be opened as a PDF. Choose the Form 16 PDF again, or type the figures.` };
    }
  }
  let content: AiBlock[];
  if (aiProvider() === "ollama") {
    const empty = texts.map((t, i) => (t.replace(/\s+/g, "").length < 200 ? i + 1 : 0)).filter(Boolean);
    if (empty.length) {
      return { ok: false, problem: `${pdfs.length > 1 ? `File ${empty.join(" and ")} of ${pdfs.length}` : "This PDF"} has no readable text (it looks like a scan), so the AI server cannot read it. Type the figures from Form 16 instead.` };
    }
    const text = texts.map((t, i) => `--- File ${i + 1} ---\n${t}`).join("\n");
    if (text.length > FORM16_TEXT_LIMIT) return { ok: false, problem: "These PDFs hold more text than a Form 16 (perhaps another paper was chosen). Choose only Part A and Part B, or type the figures." };
    content = [{ type: "text", text: `${ASK}\n\nThe Form 16 text:\n${text}` }];
  } else {
    content = [
      ...pdfs.map((pdf) => ({ type: "document", source: { type: "base64", media_type: "application/pdf", data: pdf.toString("base64") } })),
      { type: "text", text: ASK },
    ];
  }
  const turn = await aiTurn({ job: "paper", messages: [{ role: "user", content }], maxTokens: 800, json: true, timeoutMs: 90000 });
  if (!turn.ok) {
    if (turn.unreachable) return { ok: false, problem: "The assistant could not be reached. Try again, or type the figures from Form 16." };
    console.error(`Form 16 reading refused: status ${turn.status}, ${aiProvider()} model ${modelFor("paper", [])}: ${turn.reason || "(no reason given)"}`);
    return { ok: false, problem: `The assistant could not read it (status ${turn.status}${turn.reason ? `: ${turn.reason}` : ""}). Type the figures from Form 16 instead, and send this message to your developer.` };
  }
  const json = /\{[\s\S]*\}/.exec(turn.text)?.[0];
  if (!json) return { ok: false, problem: "The assistant could not find the Form 16 figures in these PDFs. Type them instead." };
  try {
    const raw = JSON.parse(json);
    return { ok: true, figures: form16FromReading(raw), missing: missingForm16Fields(raw) };
  } catch {
    return { ok: false, problem: "The assistant's answer could not be read. Type the figures from Form 16." };
  }
}

/** The text of a PDF, every page (for a model that cannot read PDFs). */
export async function pdfToText(pdf: Buffer): Promise<string> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const doc = await getDocumentProxy(new Uint8Array(pdf));
  const { text } = await extractText(doc, { mergePages: true });
  return Array.isArray(text) ? text.join("\n") : text;
}
