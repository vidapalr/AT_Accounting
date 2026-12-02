"use client";

import QRCode from "qrcode";

import { ean13Bars, encode, isEan13, toText, type QrMatrix, type Step } from "@/lib/escpos";

/**
 * Printing to a small Bluetooth / USB thermal printer from Chrome or Edge on a computer, through its COM port
 * (Web Serial). The first time, the browser asks which port (the printer's COM port, e.g. COM8); after that it
 * prints straight away. Without Web Serial (phones, Firefox) a 58 mm page opens for the normal print window.
 */

type SerialPortLike = { open: (o: { baudRate: number }) => Promise<void>; close: () => Promise<void>; writable: WritableStream<Uint8Array> | null; readable: unknown };
type SerialLike = { getPorts: () => Promise<SerialPortLike[]>; requestPort: () => Promise<SerialPortLike> };

const serial = (): SerialLike | null => (typeof navigator !== "undefined" && "serial" in navigator ? (navigator as unknown as { serial: SerialLike }).serial : null);

export const canPrintDirect = () => Boolean(serial());

let port: SerialPortLike | null = null;

/** The printer's port this browser was already allowed to use (no question asked), or null. */
export async function knownPrinter(): Promise<SerialPortLike | null> {
  const s = serial();
  if (!s) return null;
  if (port) return port;
  const ports = await s.getPorts();
  port = ports[0] ?? null;
  return port;
}

/** Ask the person to choose the printer's port (needs a button press). */
export async function choosePrinter(): Promise<SerialPortLike | null> {
  const s = serial();
  if (!s) return null;
  port = await s.requestPort();
  return port;
}

const matrix = (data: string): QrMatrix => {
  const m = QRCode.create(data, { errorCorrectionLevel: "M" }).modules;
  return { size: m.size, dark: (x, y) => Boolean(m.get(y, x)) };
};

/** Send a page to the printer. Throws a plain message when the printer cannot be reached. */
export async function printSteps(steps: Step[], p?: SerialPortLike | null): Promise<void> {
  const target = p ?? (await knownPrinter());
  if (!target) throw new Error("Choose the printer first.");
  const bytes = encode(steps, matrix);
  try {
    if (!target.writable) await target.open({ baudRate: 9600 });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (!/already open/i.test(msg)) throw new Error("The printer did not answer. Check it is on and paired, then try again.");
  }
  const writer = target.writable!.getWriter();
  try {
    // Small pieces: some Bluetooth printers drop data that comes too fast.
    for (let i = 0; i < bytes.length; i += 512) await writer.write(bytes.slice(i, i + 512));
  } finally {
    writer.releaseLock();
  }
}

/** Phones and other browsers: a 58 mm page with the same text and QR codes, for the normal print window. */
export async function printInWindow(pages: Step[][], title: string): Promise<void> {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const parts: string[] = [];
  for (const steps of pages) {
    let pre: Step[] = [];
    const flush = () => { if (pre.length) parts.push(`<pre>${esc(toText(pre))}</pre>`); pre = []; };
    for (const s of steps) {
      if (s.t === "qr") { flush(); parts.push(`<div class="qr"><img src="${await QRCode.toDataURL(s.data, { margin: 1, width: 160 })}" alt=""></div>`); }
      else if (s.t === "ean13" && isEan13(s.code)) {
        flush();
        const bars = ean13Bars(s.code);
        const rects = [...bars].map((b, i) => (b === "1" ? `<rect x="${i}" y="0" width="1" height="40"/>` : "")).join("");
        parts.push(`<div class="qr"><svg viewBox="-6 0 107 40" width="46mm" height="16mm" preserveAspectRatio="none">${rects}</svg></div>`);
      }
      else pre.push(s);
    }
    flush();
    parts.push('<div class="cut"></div>');
  }
  const w = window.open("", "_blank", "width=420,height=700");
  if (!w) throw new Error("Allow pop-ups for this site to print.");
  w.document.write(`<!doctype html><title>${esc(title)}</title><style>
    @page { size: 58mm auto; margin: 2mm } body { margin: 0; width: 54mm; font: 11px/1.25 monospace }
    pre { margin: 0; white-space: pre-wrap } .qr { text-align: center } .qr img { width: 30mm } .cut { height: 6mm; page-break-after: always }
  </style>${parts.join("")}<script>window.onload=()=>{window.print();}</script>`);
  w.document.close();
}

/** This computer prints every bill as soon as it is saved (a choice kept in this browser only). */
export const AUTO_PRINT_KEY = "abhicore.autoPrintBills";
export function autoPrintOn(): boolean {
  try { return localStorage.getItem(AUTO_PRINT_KEY) === "1"; } catch { return false; }
}
export function setAutoPrint(on: boolean) {
  try { localStorage.setItem(AUTO_PRINT_KEY, on ? "1" : "0"); } catch { /* storage blocked */ }
}
