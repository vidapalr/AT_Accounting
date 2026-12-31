// Author: Ravi Shanker Vidapalapati
// Created (31 Dec 2026, security update: nodemailer 10.6.11 → 11.4.1, GitHub advisories GHSA-7pv9-32cg-2c45 and
// four more): what the stricter version 11 means for the app's emails, through nodemailer itself (a JSON transport,
// nothing is sent). A sender written as "Name <address>" (the MAIL_FROM format) still works; a badly written sender,
// which version 10 repaired, is now refused (EENVELOPE): sendMail() catches it and reports "not sent".
import test from "node:test";
import assert from "node:assert/strict";
import nodemailer from "nodemailer";

const t = nodemailer.createTransport({ jsonTransport: true });

test("the MAIL_FROM format 'Name <address>' is accepted", async () => {
  const info = await t.sendMail({ from: "AbhiCore <orders@abhiraminc.com>", to: "customer@example.com", subject: "Hi", text: "x" });
  assert.deepEqual(info.envelope, { from: "orders@abhiraminc.com", to: ["customer@example.com"] });
});

test("a badly written sender is refused, not repaired (version 11)", async () => {
  await assert.rejects(t.sendMail({ from: "orders@abhiraminc.com extra words", to: "customer@example.com", subject: "Hi", text: "x" }));
});
