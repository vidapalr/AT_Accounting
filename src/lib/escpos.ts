/**
 * Bills and price stickers for small thermal printers (58 mm, ESC/POS, e.g. J58BT over Bluetooth / COM port).
 * Pure: layouts are lists of steps; `encode` turns them into the printer's bytes, `toText` into plain text
 * (for a preview and the tests). QR codes are drawn as a picture (works on every ESC/POS printer).
 */

/** Characters per line at the normal font on 58 mm paper (384 dots, font A 12 dots). */
export const LINE = 32;
/** Dots across the paper on 58 mm printers. */
export const DOTS = 384;

export type Step =
  | { t: "text"; s: string; align?: "left" | "center" | "right"; bold?: boolean; big?: boolean }
  | { t: "pair"; left: string; right: string; bold?: boolean }
  | { t: "rule" }
  | { t: "qr"; data: string; dots?: number }
  | { t: "feed"; n: number };

/** The square of dark / light boxes of a QR code (from the qrcode package in the browser). */
export type QrMatrix = { size: number; dark: (x: number, y: number) => boolean };

/** The printer has no ₹ or other non-English letters: write them as plain English text. */
export function plain(s: string): string {
  return String(s ?? "")
    .replace(/₹\s?/g, "Rs.")
    .replace(/[–—]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .normalize("NFKD")
    .replace(/[^\x20-\x7E\n]/g, "");
}

/** Break text into lines of at most `width` characters, at spaces where possible. */
export function wrap(s: string, width = LINE): string[] {
  const out: string[] = [];
  for (const para of plain(s).split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      if (word.length > width) {
        if (line) { out.push(line); line = ""; }
        for (let i = 0; i < word.length; i += width) out.push(word.slice(i, i + width));
        continue;
      }
      if (!line) line = word;
      else if (line.length + 1 + word.length <= width) line += ` ${word}`;
      else { out.push(line); line = word; }
    }
    out.push(line);
  }
  return out;
}

/** Left text and right text on one line (the left side is cut short if both do not fit). */
export function pair(left: string, right: string, width = LINE): string {
  const r = plain(right);
  const l = plain(left).slice(0, Math.max(0, width - r.length - 1));
  return l + " ".repeat(Math.max(1, width - l.length - r.length)) + r;
}

const money = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** The page as plain lines, as the printer would show it (QR codes as a marker). */
export function toText(steps: Step[]): string {
  const lines: string[] = [];
  for (const s of steps) {
    if (s.t === "text") {
      const width = s.big ? LINE / 2 : LINE;
      for (const l of wrap(s.s, width)) {
        const pad = s.align === "center" ? Math.floor((width - l.length) / 2) : s.align === "right" ? width - l.length : 0;
        lines.push(" ".repeat(Math.max(0, pad)) + l);
      }
    } else if (s.t === "pair") lines.push(pair(s.left, s.right));
    else if (s.t === "rule") lines.push("-".repeat(LINE));
    else if (s.t === "qr") lines.push(`[QR ${s.data}]`);
    else for (let i = 0; i < s.n; i++) lines.push("");
  }
  return lines.join("\n");
}

/** A QR code as an ESC/POS raster picture (GS v 0), centred on the paper. */
export function qrRaster(m: QrMatrix, dots = 200): number[] {
  const quiet = 2;
  const cells = m.size + quiet * 2;
  const scale = Math.max(2, Math.floor(Math.min(dots, DOTS) / cells));
  const width = cells * scale;
  const left = Math.floor((DOTS - width) / 2);
  const bytesPerRow = DOTS / 8;
  const out: number[] = [0x1d, 0x76, 0x30, 0x00, bytesPerRow & 0xff, bytesPerRow >> 8, width & 0xff, width >> 8];
  for (let y = 0; y < width; y++) {
    const cy = Math.floor(y / scale) - quiet;
    const row = new Array(bytesPerRow).fill(0);
    for (let x = 0; x < width; x++) {
      const cx = Math.floor(x / scale) - quiet;
      if (cx >= 0 && cy >= 0 && cx < m.size && cy < m.size && m.dark(cx, cy)) {
        const px = left + x;
        row[px >> 3] |= 0x80 >> (px & 7);
      }
    }
    out.push(...row);
  }
  return out;
}

/** The printer's bytes for a page. `qr` makes the QR matrix for a text (left out: QR steps print the text). */
export function encode(steps: Step[], qr?: (data: string) => QrMatrix): Uint8Array {
  const b: number[] = [0x1b, 0x40]; // start fresh
  const text = (s: string) => { for (const ch of plain(s)) b.push(ch.charCodeAt(0)); };
  const align = (a?: string) => b.push(0x1b, 0x61, a === "center" ? 1 : a === "right" ? 2 : 0);
  for (const s of steps) {
    if (s.t === "text") {
      align(s.align);
      b.push(0x1b, 0x45, s.bold ? 1 : 0, 0x1d, 0x21, s.big ? 0x11 : 0x00);
      for (const l of wrap(s.s, s.big ? LINE / 2 : LINE)) { text(l); b.push(0x0a); }
      b.push(0x1b, 0x45, 0, 0x1d, 0x21, 0);
    } else if (s.t === "pair") {
      align("left");
      b.push(0x1b, 0x45, s.bold ? 1 : 0);
      text(pair(s.left, s.right)); b.push(0x0a, 0x1b, 0x45, 0);
    } else if (s.t === "rule") {
      align("left"); text("-".repeat(LINE)); b.push(0x0a);
    } else if (s.t === "qr") {
      if (qr) { align("left"); b.push(...qrRaster(qr(s.data), s.dots)); b.push(0x0a); }
      else { align("center"); text(s.data); b.push(0x0a); }
    } else {
      b.push(0x1b, 0x64, Math.max(0, Math.min(10, s.n)));
    }
  }
  align("left");
  return Uint8Array.from(b);
}

export type ReceiptData = {
  group: string; shop: string; address: string; phone: string; gstin: string | null;
  title: string; billNo: string; date: string; customer: string | null; customerPhone: string | null;
  lines: Array<{ name: string; qty: number; unit: string; rate: number; discount: number; amount: number }>;
  subtotal: number; discount: number; delivery: number; tax: number; total: number;
  payments: Array<{ how: string; amount: number }>; paid: number; due: number;
  terms: string; link: string | null;
};

/** A bill on 58 mm paper: name, bill number, items, totals, payments, terms and a QR code to the bill online. */
export function receiptSteps(r: ReceiptData): Step[] {
  const steps: Step[] = [];
  if (r.group && r.group !== r.shop) steps.push({ t: "text", s: r.group.toUpperCase(), align: "center", bold: true });
  steps.push({ t: "text", s: r.shop, align: "center", bold: true, big: !r.group || r.group === r.shop });
  if (r.address) steps.push({ t: "text", s: r.address, align: "center" });
  if (r.phone) steps.push({ t: "text", s: `Ph: ${r.phone}`, align: "center" });
  if (r.gstin) steps.push({ t: "text", s: `GSTIN: ${r.gstin}`, align: "center" });
  steps.push({ t: "rule" }, { t: "text", s: r.title, align: "center", bold: true });
  // Bill number and date on one line when they fit, otherwise one under the other (never cut the number short).
  if (`No: ${r.billNo}`.length + r.date.length + 1 <= LINE) steps.push({ t: "pair", left: `No: ${r.billNo}`, right: r.date });
  else steps.push({ t: "text", s: `No: ${r.billNo}` }, { t: "text", s: `Date: ${r.date}` });
  if (r.customer || r.customerPhone) steps.push({ t: "text", s: [r.customer, r.customerPhone].filter(Boolean).join("  ") });
  steps.push({ t: "rule" }, { t: "pair", left: "Item", right: "Amount", bold: true }, { t: "rule" });
  for (const l of r.lines) {
    steps.push({ t: "text", s: l.name });
    const qty = Number.isInteger(l.qty) ? String(l.qty) : l.qty.toFixed(3).replace(/0+$/, "");
    steps.push({ t: "pair", left: `  ${qty} x ${money(l.rate)}`, right: money(l.amount + l.discount) });
    if (l.discount > 0) steps.push({ t: "pair", left: "  Discount", right: `-${money(l.discount)}` });
  }
  steps.push({ t: "rule" }, { t: "pair", left: "Items total", right: money(r.subtotal) });
  if (r.discount > 0) steps.push({ t: "pair", left: "Discount", right: `-${money(r.discount)}` });
  if (r.delivery > 0) steps.push({ t: "pair", left: "Delivery", right: money(r.delivery) });
  if (r.tax > 0) steps.push({ t: "pair", left: "GST (included)", right: money(r.tax) });
  steps.push({ t: "pair", left: "TOTAL", right: `Rs.${money(r.total)}`, bold: true });
  for (const p of r.payments) steps.push({ t: "pair", left: `Paid by ${p.how}`, right: money(p.amount) });
  steps.push({ t: "pair", left: r.due > 0 ? "Balance due" : "Paid in full", right: r.due > 0 ? money(r.due) : "", bold: r.due > 0 });
  if (r.terms) steps.push({ t: "rule" }, ...r.terms.split("\n").filter((x) => x.trim()).slice(0, 6).map((x): Step => ({ t: "text", s: x.trim() })));
  if (r.link) steps.push({ t: "feed", n: 1 }, { t: "qr", data: r.link, dots: 180 }, { t: "text", s: "Scan to see this bill", align: "center" });
  steps.push({ t: "text", s: "Thank you! Visit again.", align: "center", bold: true }, { t: "feed", n: 4 });
  return steps;
}

export type StickerData = { shop: string; name: string; detail: string; price: number | null; sku: string; code: string; link: string };

/**
 * A price sticker: shop, item, size / colour, price in big letters, a QR code and the SKU. The QR code holds a web
 * address ending in the item's code: phones open the item's page, and the billing screen's scan box adds the item.
 */
export function stickerSteps(s: StickerData): Step[] {
  return [
    { t: "text", s: s.shop.toUpperCase(), align: "center" },
    { t: "text", s: s.name, align: "center", bold: true },
    ...(s.detail ? [{ t: "text", s: s.detail, align: "center" } as Step] : []),
    ...(s.price !== null ? [{ t: "text", s: `Rs.${money(s.price)}`, align: "center", bold: true, big: true } as Step] : []),
    { t: "qr", data: s.link, dots: 160 },
    { t: "text", s: s.sku, align: "center" },
    { t: "feed", n: 3 },
  ];
}

/** The item code inside a scanned text: a sticker's web address (…/i/CODE), or the code itself. */
export function scannedCode(text: string): string {
  const t = String(text ?? "").trim();
  const m = t.match(/\/i\/([A-Za-z0-9._-]+)\/?(?:[?#].*)?$/);
  return (m ? m[1] : t).trim();
}
