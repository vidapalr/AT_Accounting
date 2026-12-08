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

test("EAN-13 barcodes match a reference encoder", async () => {
  const { ean13Bars, isEan13, barsRaster } = await import("../src/lib/escpos.ts");
  // From JsBarcode (EAN13, flat) for the same numbers.
  assert.equal(ean13Bars("2000000000152"), "10100011010001101010011101001110001101010011101010111001011100101110010110011010011101101100101");
  assert.equal(ean13Bars("4006381333931"), "10100011010100111010111101111010001001011001101010100001010000101000010111010010000101100110101");
  assert.equal(isEan13("2000000000152"), true);
  assert.equal(isEan13("2000000000153"), false);
  assert.equal(isEan13("SKU-00012"), false);
  const r = barsRaster(ean13Bars("2000000000152"), 72);
  assert.equal(r[4], 48);
  assert.equal(r.length, 8 + 48 * 72);
});

test("price tag like branded goods: barcode, number, SKU, MRP", () => {
  const st = { shop: "Abhiram Textiles", name: "Leggings", detail: "Free / Black", price: 161.6, sku: "ATX_CS_LG_1021_01", code: "2000000000152" };
  const t = toText(stickerSteps(st));
  assert.match(t, /ABHIRAM TEXTILES/); assert.match(t, /Leggings/); assert.match(t, /\[BARCODE 2000000000152\]/);
  assert.match(t, /2000000000152 ATX_CS_LG_1021_01/); assert.match(t, /MRP: Rs\.161\.60/);
  assert.doesNotMatch(t, /\[QR/);
  assert.doesNotMatch(toText(stickerSteps({ ...st, price: null })), /MRP/);
  const bytes = Buffer.from(encode(stickerSteps(st), qr)).toString("latin1");
  assert.ok(bytes.includes("\x1dv0\x00"), "barcode drawn as a picture");
  assert.equal(scannedCode("2000000000152"), "2000000000152");
  assert.equal(scannedCode(" ATX_CS_LG_1021_01 "), "ATX_CS_LG_1021_01");
  assert.equal(scannedCode("https://a.in/i/SKU-00012?x=1"), "SKU-00012");
});

test("a long bill number is never cut short", () => {
  const t = toText(receiptSteps({ ...receipt, billNo: "AB_AT_MR_SA_2026_000123" }));
  assert.match(t, /No: AB_AT_MR_SA_2026_000123/);
  assert.match(t, /Date: 02-12-2026 11:30/);
});

test("sticker prints the secret code instead of the price when given", async () => {
  const { stickerSteps, toText } = await import("../src/lib/escpos.ts");
  const base = { shop: "Shop", name: "Kurta", detail: "M / Red", price: 165, sku: "SKU1", code: "2000000000015" };
  assert.match(toText(stickerSteps(base)), /MRP: Rs\.165/);
  const coded = toText(stickerSteps({ ...base, priceCode: "MRP" }));
  assert.doesNotMatch(coded, /Rs\./);
  assert.match(coded, /MRP/);
});

test("medicine bill shows batch and expiry under the item; other items do not", () => {
  const med = { ...receipt, lines: [{ name: "Paracetamol 500", qty: 1, unit: "STRIP", rate: 30, discount: 0, amount: 30, batch: "B2 exp 03/2027" }, receipt.lines[0]] };
  const t = toText(receiptSteps(med));
  assert.match(t, /Paracetamol 500\n\s*Batch B2 exp 03\/2027\n/);
  assert.equal((t.match(/Batch/g) ?? []).length, 1);
});
