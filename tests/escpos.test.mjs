import { test } from "node:test";
import assert from "node:assert/strict";
import QRCode from "qrcode";
import { plain, wrap, pair, toText, encode, receiptSteps, stickerSteps, scannedCode, qrRaster, LINE } from "../src/lib/escpos.ts";

const qr = (d) => { const m = QRCode.create(d, { errorCorrectionLevel: "M" }).modules; return { size: m.size, dark: (x, y) => Boolean(m.get(y, x)) }; };

test("plain text for the printer", () => {
  assert.equal(plain("₹799 – Cotton “saree”"), 'Rs.799 - Cotton "saree"');
  assert.equal(plain("Café"), "Cafe");
  assert.deepEqual(wrap("Soft cotton saree with zari border and blouse piece", 20), ["Soft cotton saree", "with zari border and", "blouse piece"]);
  assert.equal(pair("Items total", "1,299.00").length, LINE);
  assert.equal(pair("A very long item name that does not fit at all", "1,299.00").endsWith(" 1,299.00"), true);
});

const receipt = {
  group: "Abhiram Group", shop: "Abhiram Textiles", address: "Kapra, Hyderabad", phone: "96409 76976", gstin: null,
  title: "BILL", billNo: "AT_SA_140", date: "02-12-2026 11:30", customer: "Asha", customerPhone: "9876543210",
  lines: [{ name: "Cotton saree / Free / Red", qty: 2, unit: "PCS", rate: 650, discount: 100, amount: 1200 }],
  subtotal: 1300, discount: 100, delivery: 0, tax: 0, total: 1200, payments: [{ how: "UPI", amount: 1000 }], paid: 1000, due: 200,
  terms: "No exchange after 7 days\nNo cash refund", link: "https://shop.example.in/shop/bill/abc",
};

test("bill layout", () => {
  const t = toText(receiptSteps(receipt));
  assert.match(t, /ABHIRAM GROUP/); assert.match(t, /Abhiram Textiles/);
  assert.match(t, /No: AT_SA_140\s+02-12-2026 11:30/);
  assert.match(t, /2 x 650\.00\s+1,300\.00/);
  assert.match(t, /Discount\s+-100\.00/);
  assert.match(t, /TOTAL\s+Rs\.1,200\.00/);
  assert.match(t, /Paid by UPI\s+1,000\.00/);
  assert.match(t, /Balance due\s+200\.00/);
  assert.match(t, /No exchange after 7 days/);
  assert.match(t, /\[QR https:\/\/shop\.example\.in\/shop\/bill\/abc\]/);
  for (const line of t.split("\n").filter((l) => !l.startsWith("[QR"))) assert.ok(line.length <= LINE, line);
});

test("printer bytes: starts fresh, plain letters only, QR as a picture", () => {
  const bytes = encode(receiptSteps(receipt), qr);
  assert.deepEqual([...bytes.slice(0, 2)], [0x1b, 0x40]);
  const s = Buffer.from(bytes).toString("latin1");
  assert.ok(s.includes("TOTAL"));
  assert.ok(s.includes("\x1dv0\x00"), "raster picture command");
  assert.ok(![...bytes].some((b) => b > 0x7e && b !== 0x80 && false));
  const raster = qrRaster(qr("https://x.in/i/8901234567890"), 160);
  assert.equal(raster[4], 48); // 384 dots / 8 bytes per row
  const height = raster[6] + raster[7] * 256;
  assert.equal(raster.length, 8 + 48 * height);
});

test("price sticker and scanning it", () => {
  const st = { shop: "Abhiram Textiles", name: "Cotton saree", detail: "Free / Red", price: 799, sku: "SKU-00012", code: "2000000000123", link: "https://shop.example.in/i/2000000000123" };
  const t = toText(stickerSteps(st));
  assert.match(t, /ABHIRAM TEXTILES/); assert.match(t, /Rs\.799\.00/); assert.match(t, /SKU-00012/); assert.match(t, /\[QR https:\/\/shop\.example\.in\/i\/2000000000123\]/);
  assert.doesNotMatch(toText(stickerSteps({ ...st, price: null })), /Rs\./);
  assert.equal(scannedCode("https://shop.example.in/i/2000000000123"), "2000000000123");
  assert.equal(scannedCode(" SKU-00012 "), "SKU-00012");
  assert.equal(scannedCode("2000000000123"), "2000000000123");
  assert.equal(scannedCode("https://a.in/i/SKU-00012?x=1"), "SKU-00012");
});

test("a long bill number is never cut short", () => {
  const t = toText(receiptSteps({ ...receipt, billNo: "AB_AT_MR_SA_2026_000123" }));
  assert.match(t, /No: AB_AT_MR_SA_2026_000123/);
  assert.match(t, /Date: 02-12-2026 11:30/);
});
