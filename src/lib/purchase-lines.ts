import { parseExpiry } from "./batches-core.ts";

/**
 * Reading the item lines of a purchase form (also used by Opening stock). Pure: no database.
 * Quantities have 3 decimals, unit costs 4, amounts are paise; never floating point.
 */
const MAX_LINE_COUNT = 100;

export function field(form: FormData, key: string): string {
  const value = form.get(key);
  return typeof value === "string" ? value.trim() : "";
}

export function positiveId(value: string): number | null {
  if (!/^[1-9]\d*$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}

export function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));

  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() + 1 === month &&
    date.getUTCDate() === day
  );
}

// Strict decimal parser. Never use floating point
// for inventory cost or quantity calculations.
export function decimalScaled(
  value: string,
  scale: number,
  maxWholeDigits: number
): bigint | null {
  const pattern = new RegExp(
    `^\\d{1,${maxWholeDigits}}(?:\\.\\d{1,${scale}})?$`
  );

  if (!pattern.test(value)) return null;

  const [whole, fraction = ""] = value.split(".");
  return (
    BigInt(whole) * 10n ** BigInt(scale) +
    BigInt(fraction.padEnd(scale, "0"))
  );
}

export function scaledString(value: bigint, scale: number): string {
  const unit = 10n ** BigInt(scale);

  return (
    `${value / unit}.` +
    String(value % unit).padStart(scale, "0")
  );
}

export type PurchaseLine = {
  variantId: number;
  quantity: string;
  unitCost: string;
  lineAmount: string;
  /** Lot, or for items with batch and expiry, the batch number on the pack. */
  lot: string;
  /** Expiry on the pack (YYYY-MM-DD; a month alone = its last day) and MRP (rupees text), or null. */
  expiry: string | null;
  mrp: string | null;
  /** Selling price typed on the line (paise), or null to leave the item's price as it is. */
  pricePaise: bigint | null;
};

export function parseLines(form: FormData): PurchaseLine[] | null {
  const lines: PurchaseLine[] = [];
  // The same item may come twice only as two different batches (or lots).
  const seen = new Set<string>();

  for (let i = 0; i < MAX_LINE_COUNT; i++) {
    const variantText = field(form, `line_${i}_variant`);
    const qtyText = field(form, `line_${i}_quantity`);
    const costText = field(form, `line_${i}_cost`);
    const lot = field(form, `line_${i}_lot`).slice(0, 60);
    const priceText = field(form, `line_${i}_price`).replaceAll(",", "");
    const expiryText = field(form, `line_${i}_expiry`);
    const mrpText = field(form, `line_${i}_mrp`).replaceAll(",", "");
    const expiry = expiryText ? parseExpiry(expiryText) : null;
    const mrp = mrpText ? decimalScaled(mrpText, 2, 12) : null;

    if (!variantText && !qtyText && !costText) {
      continue;
    }

    const variantId = positiveId(variantText);
    const quantity = decimalScaled(qtyText, 3, 11);
    const cost = decimalScaled(costText, 4, 14);

    if (
      variantId === null ||
      quantity === null ||
      quantity <= 0n ||
      cost === null ||
      seen.has(`${variantId}|${lot.toUpperCase()}|${expiry ?? ""}`) ||
      (priceText !== "" && decimalScaled(priceText, 2, 12) === null) ||
      (expiryText !== "" && expiry === null) ||
      (mrpText !== "" && (mrp === null || mrp <= 0n))
    ) {
      return null;
    }

    seen.add(`${variantId}|${lot.toUpperCase()}|${expiry ?? ""}`);

    // Quantity scale = 3; unit-cost scale = 4.
    // Product scale = 7. Convert to paise by
    // dividing by 100000, rounding half up.
    const linePaise =
      (quantity * cost + 50000n) / 100000n;

    if (linePaise > 999999999999999999n) {
      return null;
    }

    lines.push({
      variantId,
      quantity: scaledString(quantity, 3),
      unitCost: scaledString(cost, 4),
      lineAmount: scaledString(linePaise, 2),
      lot,
      expiry,
      mrp: mrp === null ? null : scaledString(mrp, 2),
      pricePaise: priceText === "" ? null : decimalScaled(priceText, 2, 12),
    });
  }

  return lines.length > 0 ? lines : null;
}
