/**
 * Batch, expiry date and MRP (tracker 3.17). Pure: no database.
 *
 * Stock of an item that "has batch and expiry" is kept per batch. Selling takes the batch that expires first
 * (first expiry, first out), never an expired batch, and never above the MRP printed on the pack.
 * Quantities are thousandths (bigint), money is paise (bigint).
 */

export type Bucket = { batchId: number | null; expiry: string | null; qtyMilli: bigint; mrpPaise: bigint | null; batchNo?: string };
export type Part = { batchId: number | null; qtyMilli: bigint; expiry: string | null; mrpPaise: bigint | null; batchNo?: string };
export type Allocation = { parts: Part[]; shortMilli: bigint; expiredMilli: bigint };

/** A batch is expired on and after its expiry date. */
export function isExpired(expiry: string | null, today: string): boolean {
  return expiry !== null && expiry <= today;
}

/**
 * Which batches to take `wantMilli` from: unexpired batches by nearest expiry, then stock with no batch
 * (made before batches were switched on, or moved by a screen that does not know batches). Never more than
 * the item's total stock at the place, so a minus in one bucket (for example a damage entered without a batch)
 * still counts. Expired stock is never taken; how much of the shortfall is expired stock is reported.
 */
export function allocateFefo(buckets: Bucket[], wantMilli: bigint, today: string): Allocation {
  const total = buckets.reduce((s, b) => s + b.qtyMilli, 0n);
  const expired = buckets.filter((b) => b.qtyMilli > 0n && isExpired(b.expiry, today)).reduce((s, b) => s + b.qtyMilli, 0n);
  let usable = total - expired;
  if (usable < 0n) usable = 0n;
  const order = buckets
    .filter((b) => b.qtyMilli > 0n && !isExpired(b.expiry, today))
    .sort((a, b) => {
      if (a.batchId === null && b.batchId !== null) return 1;
      if (b.batchId === null && a.batchId !== null) return -1;
      const ea = a.expiry ?? "9999-12-31";
      const eb = b.expiry ?? "9999-12-31";
      return ea < eb ? -1 : ea > eb ? 1 : (a.batchId ?? 0) - (b.batchId ?? 0);
    });
  let left = wantMilli < usable ? wantMilli : usable;
  const parts: Part[] = [];
  for (const b of order) {
    if (left <= 0n) break;
    const take = b.qtyMilli < left ? b.qtyMilli : left;
    parts.push({ batchId: b.batchId, qtyMilli: take, expiry: b.expiry, mrpPaise: b.mrpPaise, batchNo: b.batchNo });
    left -= take;
  }
  const given = parts.reduce((s, p) => s + p.qtyMilli, 0n);
  const shortMilli = wantMilli - given;
  return { parts, shortMilli, expiredMilli: shortMilli > 0n ? (expired < shortMilli ? expired : shortMilli) : 0n };
}

/** Split a cost over parts in proportion to quantity; the last part takes the rounding, so the sum is exact. */
export function splitPaise(totalPaise: bigint, parts: Array<{ qtyMilli: bigint }>): bigint[] {
  const qty = parts.reduce((s, p) => s + p.qtyMilli, 0n);
  if (qty === 0n) return parts.map(() => 0n);
  const out: bigint[] = [];
  let used = 0n;
  parts.forEach((p, i) => {
    if (i === parts.length - 1) out.push(totalPaise - used);
    else {
      const share = (totalPaise * p.qtyMilli) / qty;
      out.push(share);
      used += share;
    }
  });
  return out;
}

/** The lowest MRP among the batches a line is sold from (the price may not be above it); null when none is known. */
export function lowestMrp(parts: Array<{ mrpPaise: bigint | null }>): bigint | null {
  let low: bigint | null = null;
  for (const p of parts) if (p.mrpPaise !== null && (low === null || p.mrpPaise < low)) low = p.mrpPaise;
  return low;
}

function lastDay(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Read an expiry date the way it is printed on packs: "03/2027", "3/27", "MAR 2027", or a full date.
 * A month alone means the last day of that month. Returns YYYY-MM-DD or null.
 */
export function parseExpiry(raw: string): string | null {
  const s = raw.trim().toUpperCase();
  if (!s) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  const fullYear = (y: number) => (y < 100 ? 2000 + y : y);
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return mo >= 1 && mo <= 12 && d >= 1 && d <= lastDay(y, mo) ? `${m[1]}-${m[2]}-${m[3]}` : null;
  }
  m = s.match(/^(\d{1,2})[/\-. ](\d{2}|\d{4})$/);
  if (m) {
    const mo = Number(m[1]);
    const y = fullYear(Number(m[2]));
    return mo >= 1 && mo <= 12 && y >= 2000 && y <= 2099 ? `${y}-${pad(mo)}-${pad(lastDay(y, mo))}` : null;
  }
  const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  m = s.match(/^([A-Z]{3})[A-Z]*[\s\-/.]*(\d{2}|\d{4})$/);
  if (m && months.includes(m[1])) {
    const mo = months.indexOf(m[1]) + 1;
    const y = fullYear(Number(m[2]));
    return y >= 2000 && y <= 2099 ? `${y}-${pad(mo)}-${pad(lastDay(y, mo))}` : null;
  }
  return null;
}

/** "03/2027" for a bill or a label. */
export function expiryShort(expiry: string | null): string {
  if (!expiry) return "—";
  return `${expiry.slice(5, 7)}/${expiry.slice(0, 4)}`;
}

/** Days from today to expiry (negative = already expired); null when no date. */
export function daysToExpiry(expiry: string | null, today: string): number | null {
  if (!expiry) return null;
  return Math.round((Date.parse(`${expiry}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

/** Which band a batch falls in on the Expiring soon page. */
export function expiryBand(expiry: string | null, today: string): "EXPIRED" | "30" | "60" | "90" | "LATER" | "NONE" {
  const d = daysToExpiry(expiry, today);
  if (d === null) return "NONE";
  if (d <= 0) return "EXPIRED";
  if (d <= 30) return "30";
  if (d <= 60) return "60";
  if (d <= 90) return "90";
  return "LATER";
}

/**
 * Which batches stock leaves from when it is not sold: a write-off (damaged, lost, expired) or goods going back
 * to the supplier. Expired stock may go here. With `onlyBatchId` only that batch is used. Otherwise the batches
 * in `prefer` first (for a return: the batches that purchase brought in), then expired batches (oldest first),
 * then the rest by nearest expiry, then stock with no batch. Never more than the item's total at the place.
 */
export function allocateRemoval(
  buckets: Bucket[],
  wantMilli: bigint,
  opts: { onlyBatchId?: number | null; prefer?: number[] } = {}
): { parts: Part[]; shortMilli: bigint } {
  const total = buckets.reduce((s, b) => s + b.qtyMilli, 0n);
  let cap = total < 0n ? 0n : total;
  const positive = buckets.filter((b) => b.qtyMilli > 0n);
  let order: Bucket[];
  if (opts.onlyBatchId !== undefined) {
    order = positive.filter((b) => b.batchId === opts.onlyBatchId);
    const one = order[0]?.qtyMilli ?? 0n;
    if (one < cap) cap = one;
  } else {
    const prefer = opts.prefer ?? [];
    const rank = (b: Bucket) => {
      const p = b.batchId === null ? -1 : prefer.indexOf(b.batchId);
      return p >= 0 ? p : prefer.length + (b.batchId === null ? 1 : 0);
    };
    order = [...positive].sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      if (ra !== rb) return ra - rb;
      const ea = a.expiry ?? "9999-12-31";
      const eb = b.expiry ?? "9999-12-31";
      return ea < eb ? -1 : ea > eb ? 1 : (a.batchId ?? 0) - (b.batchId ?? 0);
    });
  }
  let left = wantMilli < cap ? wantMilli : cap;
  const parts: Part[] = [];
  for (const b of order) {
    if (left <= 0n) break;
    const take = b.qtyMilli < left ? b.qtyMilli : left;
    parts.push({ batchId: b.batchId, qtyMilli: take, expiry: b.expiry, mrpPaise: b.mrpPaise, batchNo: b.batchNo });
    left -= take;
  }
  const given = parts.reduce((s, p) => s + p.qtyMilli, 0n);
  return { parts, shortMilli: wantMilli - given };
}
