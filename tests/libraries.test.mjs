// Author: Ravi Shanker Vidapalapati
// Created (23 Dec 2026, review D34: a permanent regression test for the outside packages updated for security): the
// three jobs those packages do for the app, run for real after every update. Excel files (exceljs, which loads glob)
// are written and read back; pasted HTML is cleaned (sanitize-html with htmlparser2 / domutils) and a deeply nested
// document neither hangs nor overflows; an email is built with its addresses parsed (nodemailer).
import test from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import sanitizeHtml from "sanitize-html";
import nodemailer from "nodemailer";

test("Excel: a workbook is written and read back with the same figures", async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Sales");
  ws.addRow(["Item", "Amount"]);
  ws.addRow(["Kanchi saree", 12500.5]);
  const back = new ExcelJS.Workbook();
  await back.xlsx.load(await wb.xlsx.writeBuffer());
  assert.deepEqual(back.getWorksheet("Sales").getRow(2).values.slice(1), ["Kanchi saree", 12500.5]);
});

test("HTML cleaning: scripts and event handlers removed; a 5,000-deep document is cut short quickly, not followed", () => {
  assert.equal(sanitizeHtml('<b>Offer</b><script>alert(1)</script><img src=x onerror="alert(1)">'), "<b>Offer</b>");
  const deep = "<div>".repeat(5000) + "x" + "</div>".repeat(5000);
  const t = Date.now();
  const out = sanitizeHtml(deep);
  assert.ok(Date.now() - t < 2000, "no slow-down on deep nesting");
  assert.ok(out.length < 20000, `the patched library stops at a safe depth instead of following every level (${out.length} letters)`);
  assert.ok(sanitizeHtml("<div>".repeat(200) + "kept" + "</div>".repeat(200)).includes("kept"), "ordinary nesting keeps its text");
});

test("Email: the message is built and its addresses parsed; a tricky address does not swallow another", async () => {
  const t = nodemailer.createTransport({ jsonTransport: true });
  const info = await t.sendMail({ from: "shop@example.com", to: '"Padma" <padma@example.com>, ravi@example.com', subject: "Your bill", text: "Thank you" });
  const msg = JSON.parse(info.message);
  assert.deepEqual(msg.to.map((x) => x.address), ["padma@example.com", "ravi@example.com"]);
  const tricky = await t.sendMail({ from: "shop@example.com", to: 'a@example.com (comment <b@example.com>', subject: "x", text: "x" }).catch((e) => e);
  const addresses = tricky instanceof Error ? [] : JSON.parse(tricky.message).to.map((x) => x.address);
  assert.ok(!addresses.includes("b@example.com"), `an address inside an unclosed comment is not a recipient: ${addresses.join(",")}`);
});
