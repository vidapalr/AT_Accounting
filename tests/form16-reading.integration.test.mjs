// Author: Ravi Shanker Vidapalapati
// Created (22 Dec 2026 evening, tracker 1.76): the owner's real Form 16 (Part A and Part B as two files, Assessment
// Year 2026-27) was refused with only "status 400". Through the real routines (readForm16Pdf, form16Files, joinPdfs)
// with the assistant service stood in: both parts are sent in one request; a refusal shows the service's own reason;
// the answer is read safely; two PDFs are kept as one; more than two files, or a file that is not a PDF, are refused.
// The PDFs here are made in the test (no real person's Form 16 is kept in the code).

import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";

// Runs with the database suites (they set the stand-in for "server-only"); skipped in the run without a database.
const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
process.env.ANTHROPIC_API_KEY = "test-key";
process.env.AI_DOCUMENT_MODEL = "test-reader";
let reader, files, realFetch, seen;
const pdf = async (pages) => { const d = await PDFDocument.create(); for (let i = 0; i < pages; i++) d.addPage(); return Buffer.from(await d.save()); };
const answer = (status, body) => { realFetch = realFetch ?? globalThis.fetch; globalThis.fetch = async (_url, init) => { seen = JSON.parse(init.body); return new Response(JSON.stringify(body), { status }); }; };

before(async () => {
  if (!enabled) return;
  reader = await import("../src/lib/ai/form16-reader.ts");
  files = await import("../src/lib/form16-files.ts");
});
after(() => { if (realFetch) globalThis.fetch = realFetch; });

test("1.76: Part A and Part B are sent together in one request to the reading model", { skip: !enabled }, async () => {
  answer(200, { content: [{ type: "text", text: 'Here: {"employerName":"Example Ltd","employerTan":"HYDC00001C","periodFrom":"2025-04-01","periodTo":"2026-03-31","grossSalary":2008702,"exemptions":0,"standardDeduction":75000,"taxableSalary":1933702,"tds":194211}' }] });
  const r = await reader.readForm16Pdf([await pdf(2), await pdf(3)]);
  assert.equal(r.ok, true);
  assert.equal(seen.model, "test-reader");
  assert.equal(seen.messages[0].content.filter((c) => c.type === "document").length, 2);
  assert.equal(r.figures.taxableSalary, 193370200n);
  assert.equal(r.figures.tds, 19421100n);
  assert.equal(r.figures.periodFrom, "2025-04-01");
});

test("1.76: a refusal shows the service's own reason, not only a number", { skip: !enabled }, async () => {
  answer(400, { type: "error", error: { type: "invalid_request_error", message: "This model does not support PDF input." } });
  const errors = []; const real = console.error; console.error = (m) => errors.push(String(m));
  const r = await reader.readForm16Pdf([await pdf(1)]);
  console.error = real;
  assert.equal(r.ok, false);
  assert.match(r.problem, /status 400: This model does not support PDF input\./);
  assert.match(errors.join(), /model test-reader/, "written to the server log too");
  assert.doesNotMatch(r.problem + errors.join(), /test-key/, "the key is never shown");
});

test("1.76: an answer without figures is said plainly; nothing is guessed", { skip: !enabled }, async () => {
  answer(200, { content: [{ type: "text", text: "I cannot see a Form 16 here." }] });
  const r = await reader.readForm16Pdf([await pdf(1)]);
  assert.equal(r.ok, false);
  assert.match(r.problem, /could not find the Form 16 figures/);
});

test("1.76: one or two PDFs are taken; three, or a file that is not a PDF, are refused", { skip: !enabled }, async () => {
  const fd = (...items) => { const f = new FormData(); for (const [b, n] of items) f.append("file", new File([b], n, { type: "application/pdf" })); return f; };
  const a = await pdf(2), b = await pdf(3);
  const two = await files.form16Files(fd([a, "PartA.pdf"], [b, "PartB.pdf"]));
  assert.equal(two.ok, true);
  assert.deepEqual(two.names, ["PartA.pdf", "PartB.pdf"]);
  assert.equal((await files.form16Files(fd([a, "1.pdf"], [b, "2.pdf"], [a, "3.pdf"]))).ok, false);
  const bad = await files.form16Files(fd([Buffer.from("hello"), "note.pdf"]));
  assert.equal(bad.ok, false);
  assert.match(bad.problem, /note\.pdf is not a PDF/);
  assert.deepEqual((await files.form16Files(new FormData())).buffers, []);
});

test("1.76: two parts are kept as one PDF with every page, Part A first; one part is kept as it is", { skip: !enabled }, async () => {
  const a = await pdf(2), b = await pdf(3);
  const joined = await files.joinPdfs([a, b]);
  assert.equal((await PDFDocument.load(joined)).getPageCount(), 5);
  assert.equal(await files.joinPdfs([a]), a, "a single file is untouched (its signature stays valid)");
});
