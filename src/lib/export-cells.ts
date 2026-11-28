/**
 * Turning what a page shows into spreadsheet cells (pure). "₹1,234.50" becomes the number 1234.5 with a money
 * format; codes, phone numbers, dates and words stay text. Used by the Download buttons on every page.
 */
export type ExportCell = { value: string | number; money?: boolean };

export function exportCell(raw: string): ExportCell {
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text) return { value: "" };
  const money = /₹|Rs\.?/i.test(text);
  let t = text.replace(/₹|Rs\.?/gi, "").replace(/,/g, "").trim();
  let negative = false;
  if (/^[−-]/.test(t)) { negative = true; t = t.slice(1).trim(); }
  if (/^\(.*\)$/.test(t)) { negative = true; t = t.slice(1, -1).trim(); }
  // Plain numbers only: no leading zero (codes, PINs), not too long (phone, account numbers).
  if (/^\d{1,13}(\.\d{1,4})?$/.test(t) && !(/^0\d/.test(t)) && (money || t.length <= 9)) {
    const n = Number(t);
    return { value: negative ? -n : n, money: money || undefined };
  }
  return { value: text };
}

/** A safe file name from the page title: "Invoices" -> "Invoices-2026-11-28". */
export function exportFileName(title: string, today: string): string {
  const base = title.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "Page";
  return `${base}-${today}`;
}
