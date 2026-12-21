// Author: Ravi Shanker Vidapalapati
// Created (21 Dec 2026, owner 17:02 contacts import): reading phone contacts files (.vcf from Android / iPhone, .csv
// from Google Contacts or a sheet): names, every number, folded and quoted-printable lines, only Indian mobiles,
// one person per number, and the server's own re-check of what the browser sends.

import test from "node:test";
import assert from "node:assert/strict";
import { readContactsFile, indianMobile, csvRows } from "../src/lib/contacts-import.ts";

test("Indian mobiles only, however they are written; foreign numbers and landlines left out (never guessed)", () => {
  for (const ok of ["9876543210", "+91 98765 43210", "+91-98765-43210", "098765 43210", "0091 9876543210", "(+91) 98765-43210", "919876543210"]) {
    assert.equal(indianMobile(ok), "9876543210", ok);
  }
  for (const bad of ["+44 7911 123456", "+1 650 555 0199", "040 2345 6789", "12345", "", "5876543210", "+971 50 123 4567", "98765432101"]) {
    assert.equal(indianMobile(bad), null, bad);
  }
});

test(".vcf from Android: folded lines, quoted-printable Telugu name, item1.TEL, several numbers, a landline-only contact", () => {
  const vcf = [
    "BEGIN:VCARD", "VERSION:2.1",
    "N;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:;=E0=B0=B0=E0=B0=B5=E0=B0=BF;;;",
    "FN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:=E0=B0=B0=E0=B0=B5=E0=B0=BF",
    "TEL;CELL:+91 98480 12345", "TEL;HOME:040 2345 6789", "END:VCARD",
    "BEGIN:VCARD", "VERSION:3.0", "FN:Lakshmi", " Devi", "item1.TEL;type=CELL:09849012345", "END:VCARD",
    "BEGIN:VCARD", "VERSION:3.0", "N:Rao;Srinivas;K;;", "TEL;TYPE=WORK:040 2222 3333", "END:VCARD",
    "BEGIN:VCARD", "VERSION:3.0", "N:Kumar;Anil;;;", "TEL:+919000000001", "TEL:+919000000002", "END:VCARD",
    "BEGIN:VCARD", "VERSION:3.0", "FN:Anil again", "TEL:9000000001", "END:VCARD",
    "BEGIN:VCARD", "VERSION:3.0", "FN:Shop\\, Main road", "TEL:7000000003", "END:VCARD",
  ].join("\r\n");
  const r = readContactsFile("contacts.vcf", vcf);
  assert.equal(r.problem, null);
  assert.deepEqual(r.contacts, [
    { name: "రవి", phone: "9848012345" },
    { name: "LakshmiDevi", phone: "9849012345" },
    { name: "Anil Kumar", phone: "9000000001" },
    { name: "Shop, Main road", phone: "7000000003" },
  ]);
  assert.equal(r.noMobile, 1, "Srinivas has only a landline");
  assert.equal(r.repeats, 1, "'Anil again' has only Anil's number, already taken");
});

test("the same number twice: the first contact keeps it, the repeat is counted", () => {
  const vcf = "BEGIN:VCARD\nFN:A\nTEL:9000000001\nEND:VCARD\nBEGIN:VCARD\nFN:B\nTEL:+91 90000 00001\nEND:VCARD\n";
  const r = readContactsFile("x.vcf", vcf);
  assert.deepEqual(r.contacts, [{ name: "A", phone: "9000000001" }]);
  assert.equal(r.repeats, 1);
});

test(".csv from Google Contacts: First/Middle/Last name, 'Phone 1 - Value' with ':::' between numbers, quoted commas", () => {
  const csv = [
    "First Name,Middle Name,Last Name,Phone 1 - Label,Phone 1 - Value,Phone 2 - Label,Phone 2 - Value",
    "Ravi,,Shanker,Mobile,+91 98480 11111 ::: +91 98480 22222,,",
    '"Sai, Silks",,,Work,,Mobile,98480 33333',
    "Nobody,,,Home,040 1234 5678,,",
  ].join("\n");
  const r = readContactsFile("google.csv", csv);
  assert.equal(r.problem, null);
  assert.deepEqual(r.contacts, [{ name: "Ravi Shanker", phone: "9848011111" }, { name: "Sai, Silks", phone: "9848033333" }]);
  assert.equal(r.noMobile, 1);
  assert.deepEqual(csvRows('a,"b ""c"" d",e\r\n1,2,3'), [["a", 'b "c" d', "e"], ["1", "2", "3"]]);
});

test("a sheet with Name and Mobile columns works; a file without them, or of another kind, says what is wrong", () => {
  assert.deepEqual(readContactsFile("list.csv", "Name,Mobile\nPadma,9989012345\n").contacts, [{ name: "Padma", phone: "9989012345" }]);
  assert.match(readContactsFile("list.csv", "Item,Price\nSaree,100\n").problem, /Name column and a Phone column/);
  assert.match(readContactsFile("photo.jpg", "xx").problem, /\.vcf or \.csv/);
  assert.match(readContactsFile("empty.vcf", "BEGIN:VCARD\n").problem, /No contacts/);
});

// Added 21 Dec 2026 (review D30-05): on d70aa87 an "Order Number" column was read as a phone number.
test("D30-05: an Order Number (or Invoice / Customer number) column is not taken for a phone; phone-named columns are", () => {
  const r = readContactsFile("orders.csv", "Name,Order Number,Mobile\nPadma,9876543210,9989012345\nRavi,9123456780,\n");
  assert.deepEqual(r.contacts, [{ name: "Padma", phone: "9989012345" }]);
  assert.equal(r.noMobile, 1, "Ravi has only an order number");
  assert.match(readContactsFile("o.csv", "Name,Order Number\nPadma,9876543210\n").problem, /Phone column/);
  assert.deepEqual(readContactsFile("c.csv", "Name,Contact No\nSita,9000000009\n").contacts, [{ name: "Sita", phone: "9000000009" }]);
  assert.deepEqual(readContactsFile("c.csv", "Name,Cell\nSita,9000000009\n").contacts, [{ name: "Sita", phone: "9000000009" }]);
});
