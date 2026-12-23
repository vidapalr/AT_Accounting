// Author: Ravi Shanker Vidapalapati
// Created (23 Dec 2026, tracker 1.84, owner 23 Dec 14:01: free models for internal use): the app on its own AI server
// (AI_PROVIDER=ollama) through the real routines, with a stand-in Ollama server: the assistant (askAssistant) sends the
// tools in Ollama's format with the key, runs a real lookup tool the model asks for on the test database, sends the
// result back as a "tool" message and gives the model's answer; a tool the person may not use is refused; a photo goes
// to the model that can see; a server that does not answer is said plainly. The Form 16 reader (readForm16Pdf) sends
// the PDF's text (Ollama cannot read PDFs) and asks for JSON; a PDF with no text is refused, never guessed.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument, StandardFonts } from "pdf-lib";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
process.env.AI_PROVIDER = "ollama";
process.env.OLLAMA_URL = "https://ai.example.test/";
process.env.OLLAMA_KEY = "secret-key";
const B = 990000 + Math.floor(Math.random() * 4000) * 2;
let pool, assistant, reader, calls = [], replies = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (!String(url).startsWith("https://ai.example.test")) return realFetch(url, init);
  calls.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) });
  const r = replies.shift();
  if (r === "lost") throw new Error("socket hang up");
  if (r && r.status) return new Response(JSON.stringify({ error: r.error }), { status: r.status });
  return new Response(JSON.stringify({ model: "x", message: r ?? { role: "assistant", content: "ok" }, done: true }), { status: 200 });
};

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 4 });
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [B, `AI ${B}`]);
  assistant = await import("../src/lib/ai/assistant.ts");
  reader = await import("../src/lib/ai/form16-reader.ts");
});
after(async () => {
  globalThis.fetch = realFetch;
  if (!enabled) return;
  await pool.query("DELETE FROM acct_legal_businesses WHERE id = ?", [B]);
  await pool.end();
  (await import("../src/lib/db.ts")).db.end?.();
});

const ask = (question, extra = {}) => assistant.askAssistant(pool, { businessId: B, shop: "Test Shop", today: "2026-12-23", question, history: [], canSee: () => true, ...extra });

test("1.84: a question is answered on the own AI server: tools in its format, a real lookup run, the result sent back", { skip: !enabled }, async () => {
  calls = [];
  replies = [
    { role: "assistant", content: "", tool_calls: [{ function: { name: "profit", arguments: { from: "2026-12-01", to: "2026-12-23" } } }] },
    { role: "assistant", content: "Profit this month is ₹0." },
  ];
  const answer = await ask("What is my profit this month?");
  assert.equal(answer, "Profit this month is ₹0.");
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, "https://ai.example.test/api/chat", "the address without a doubled slash");
  assert.equal(calls[0].headers.authorization, "Bearer secret-key", "the key protects the server");
  const first = calls[0].body;
  assert.equal(first.model, "granite4:micro", "questions go to the model that is good with tools");
  assert.equal(first.stream, false);
  assert.equal(first.options.temperature, 0);
  assert.equal(first.messages[0].role, "system");
  assert.ok(first.tools.some((t) => t.type === "function" && t.function.name === "profit" && t.function.parameters), "tools in Ollama's format");
  const second = calls[1].body.messages;
  const toolMsg = second.find((m) => m.role === "tool");
  assert.equal(toolMsg.tool_name, "profit");
  assert.ok(!/That lookup failed|Not allowed/.test(toolMsg.content), `the real lookup ran: ${toolMsg.content.slice(0, 120)}`);
  assert.ok(second.some((m) => m.role === "assistant" && m.tool_calls?.[0]?.function?.name === "profit"), "the model's own call is in the history");
});

test("1.84: a tool the person may not use is refused, whatever the model asks", { skip: !enabled }, async () => {
  calls = [];
  replies = [
    { role: "assistant", content: "", tool_calls: [{ function: { name: "profit", arguments: '{"from":"2026-12-01","to":"2026-12-23"}' } }] },
    { role: "assistant", content: "I cannot see that." },
  ];
  const answer = await ask("Profit?", { canSee: () => false });
  assert.equal(answer, "I cannot see that.");
  assert.ok(!(calls[0].body.tools ?? []).some((t) => t.function.name === "profit"), "the tool is not even offered");
  assert.match(calls[1].body.messages.find((m) => m.role === "tool").content, /Not allowed/);
});

test("1.84: staff messages and photos go to the model that reads Indian languages and pictures", { skip: !enabled }, async () => {
  calls = [];
  replies = [{ role: "assistant", content: "Noted." }];
  await ask("200 auto ki diya", { staffName: "Ravi", work: { userId: 1, source: "WHATSAPP" } }).catch(() => undefined);
  assert.equal(calls[0].body.model, "gemma4:e2b");
  calls = [];
  replies = [{ role: "assistant", content: "A bill from Ravi Silks." }];
  await ask("", { image: { mediaType: "image/jpeg", base64: "QUJD" } });
  assert.equal(calls[0].body.model, "gemma4:e2b", "a photo always goes to the model that can see");
  const user = calls[0].body.messages.find((m) => m.role === "user");
  assert.deepEqual(user.images, ["QUJD"]);
});

test("1.84: an AI server that does not answer, or refuses, is said plainly; nothing is guessed", { skip: !enabled }, async () => {
  replies = ["lost"];
  assert.match(await ask("Sales today?"), /AI server did not answer/);
  replies = [{ status: 404, error: 'model "granite4:micro" not found, try pulling it first' }];
  assert.match(await ask("Sales today?"), /not found, try pulling it first/);
  replies = ["lost"];
  await assert.rejects(ask("x", { throwOnFailure: true }), /could not be reached \(no answer: socket hang up\)/, "the underlying error is kept");
});

test("1.84: Form 16 on the own server: the PDF's text is sent and JSON asked for; a scan is refused", { skip: !enabled }, async () => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage();
  const lines = ["FORM NO. 16", "Certificate under section 203 of the Income-tax Act", "Name and address of the Employer: Example Software Ltd",
    "TAN of the Deductor: HYDA12345B", "Period with the Employer: 01-Apr-2025 to 31-Mar-2026", "Gross Salary 900000", "Standard deduction 75000",
    "Income chargeable under the head Salaries 825000", "Total tax deducted 40000"];
  lines.forEach((l, i) => page.drawText(l, { x: 40, y: 780 - i * 20, size: 11, font }));
  const pdf = Buffer.from(await doc.save());
  calls = [];
  replies = [{ role: "assistant", content: '{"employerName":"Example Software Ltd","employerTan":"HYDA12345B","periodFrom":"2025-04-01","periodTo":"2026-03-31","grossSalary":900000,"exemptions":0,"standardDeduction":75000,"otherDeductions":0,"taxableSalary":825000,"tds":40000}' }];
  const r = await reader.readForm16Pdf([pdf]);
  assert.equal(r.ok, true, r.problem);
  assert.equal(r.figures.taxableSalary, 82500000n);
  const body = calls[0].body;
  assert.equal(body.format, "json");
  assert.equal(body.model, "gemma4:e2b");
  assert.match(body.messages[0].content, /Total tax deducted 40000/, "the PDF's own text is sent");
  assert.ok(!JSON.stringify(body).includes('"document"'), "no PDF is sent to Ollama");

  const scan = await PDFDocument.create();
  scan.addPage();
  calls = [];
  const s = await reader.readForm16Pdf([Buffer.from(await scan.save())]);
  assert.equal(s.ok, false);
  assert.match(s.problem, /no readable text/);
  assert.equal(calls.length, 0, "nothing sent for a scan");
});
