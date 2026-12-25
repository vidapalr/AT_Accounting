/**
 * Author: Ravi Shanker Vidapalapati
 * Created (25 Dec 2026, review D36-04): who paid for the stock in each branch, traced lot by lot. Pure (no database).
 *
 * Before (24 Dec): each branch had one average mix of who paid; a move to another branch took a share of that
 * average, so moving only the silk dress (paid by the investor) from a branch that also held a cotton dress (paid by
 * the group) showed group 50 / investor 50; a move could use stock that arrived later the same day; and rounding could
 * leave a negative "still owed". Now:
 *  - every piece of stock is a lot: its item, its supplier bill, its cost and who paid for it (group, investor, you,
 *    still owed), the parts always adding up exactly to the cost;
 *  - every movement at every place is taken in its true order (date, then the order it was saved);
 *  - a transfer, sale, loss or return to the supplier takes the oldest lots of that item at that place; a correction
 *    to a bill takes that bill's own lots; a piece taken from a lot takes its exact share, rounded so no part is ever
 *    negative and the rest of the lot still adds up;
 *  - stock reaching a branch from any other place adds exactly the lots that arrived to that branch; stock leaving a
 *    branch for another place takes exactly those lots off it. Stock bought straight into a branch counts for it too.
 *  - a transfer arrives with its lots at dispatch (as before); its receipt adds nothing again; pieces found missing and
 *    written off leave the receiving place through the loss movement the app records for them.
 * Stock with no supplier bill behind it (opening stock, found in a count) is a lot with nothing traced: it moves and
 * sells like any other, adds nothing to anyone's investment, and its cost is reported per branch ("untraced") so it
 * is never left out silently (review D37, 25 Dec 2026). A sale remembers the lots it took, so a customer return or a
 * cancelled invoice brings back the same lots with who paid for them; a return to the supplier takes that bill's own
 * lots first. This is only about who paid for the stock; it never changes an investor agreement.
 */
import type { StockFunding } from "@/lib/branch-investment";

export type LotMove = {
  date: string; seq: number; locationId: number; variantId: number;
  /** PURCHASE: a receipt on a bill; IN: any other stock coming in (opening, count); TRANSFER_OUT / TRANSFER_IN;
   *  OUT: sale, loss, adjustment, return to the supplier; CORRECTION: a bill's received quantity lowered. */
  kind: "PURCHASE" | "IN" | "TRANSFER_OUT" | "TRANSFER_IN" | "OUT" | "CORRECTION";
  qtyMilli: bigint; costPaise: bigint;
  billRef?: string; transferId?: number; toLocationId?: number | null;
  /** Review D37 (25 Dec 2026): the invoice a sale took stock for, or that stock came back from (return, cancel). */
  saleId?: number;
};

type Parts = { group: bigint; investor: bigint; owner: bigint; owed: bigint };
type Lot = { variantId: number; billRef: string | null; qty: bigint; cost: bigint; f: Parts; traced: boolean };

const ZERO: Parts = { group: 0n, investor: 0n, owner: 0n, owed: 0n };
const KEYS = ["group", "investor", "owner", "owed"] as const;

/**
 * The share of `whole` that `part` of `qty` takes: each part rounded down, then the units left over go to the parts
 * with the largest remainders (never above what that part holds), so the shares add up to the cost share exactly and
 * nothing is negative, in what is taken or in what is left.
 */
export function shareOf(f: Parts, cost: bigint, part: bigint, qty: bigint): { cost: bigint; f: Parts } {
  if (part >= qty) return { cost, f: { ...f } };
  if (part <= 0n || qty <= 0n) return { cost: 0n, f: { ...ZERO } };
  const takeCost = (cost * part) / qty;
  const out: Parts = { ...ZERO };
  const rest: Array<{ k: (typeof KEYS)[number]; r: bigint }> = [];
  let sum = 0n;
  for (const k of KEYS) {
    const exact = f[k] * part;
    out[k] = exact / qty;
    sum += out[k];
    rest.push({ k, r: exact % qty });
  }
  let left = takeCost - sum;
  rest.sort((a, b) => (b.r > a.r ? 1 : b.r < a.r ? -1 : 0));
  for (const { k, r } of rest) {
    if (left <= 0n) break;
    if (r > 0n && out[k] < f[k]) { out[k] += 1n; left -= 1n; }
  }
  // Any unit still left (only when every part is already whole) goes to whichever part still has room.
  for (const k of KEYS) { while (left > 0n && out[k] < f[k]) { out[k] += 1n; left -= 1n; } }
  // The cost share is always exact. For a traced lot (parts adding up to its cost) the parts add up to it too; a lot
  // with nothing traced keeps all-zero parts.
  return { cost: takeCost, f: out };
}

const add = (a: Parts, b: Parts): Parts => ({ group: a.group + b.group, investor: a.investor + b.investor, owner: a.owner + b.owner, owed: a.owed + b.owed });
const sub = (a: Parts, b: Parts): Parts => ({ group: a.group - b.group, investor: a.investor - b.investor, owner: a.owner - b.owner, owed: a.owed - b.owed });

/** Takes `qty` of an item from a place's lots, oldest first (or only one bill's lots); returns what was taken. */
function take(lots: Lot[], variantId: number, qty: bigint, billRef?: string): Lot[] {
  const taken: Lot[] = [];
  let need = qty;
  for (const lot of lots) {
    if (need <= 0n) break;
    if (lot.variantId !== variantId || lot.qty <= 0n || (billRef !== undefined && lot.billRef !== billRef)) continue;
    const q = need < lot.qty ? need : lot.qty;
    const s = shareOf(lot.f, lot.cost, q, lot.qty);
    taken.push({ variantId, billRef: lot.billRef, qty: q, cost: s.cost, f: s.f, traced: lot.traced });
    lot.qty -= q; lot.cost -= s.cost; lot.f = sub(lot.f, s.f);
    need -= q;
  }
  for (let i = lots.length - 1; i >= 0; i--) if (lots[i].qty <= 0n) lots.splice(i, 1);
  return taken;
}

/**
 * Who paid for the stock each branch got, following every lot. `branchOf` maps a place to its branch (null for a
 * warehouse); `split` gives who paid for `cost` of a bill (null when the bill is not known).
 */
export function fundingByLots(
  moves: LotMove[],
  branchOf: Map<number, number | null>,
  split: (billRef: string, cost: bigint) => StockFunding | null
): { got: Map<number, StockFunding>; untraced: Map<number, bigint> } {
  const sorted = [...moves].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.seq - b.seq));
  const at = new Map<number, Lot[]>();
  const lotsAt = (loc: number) => { let l = at.get(loc); if (!l) { l = []; at.set(loc, l); } return l; };
  const got = new Map<number, StockFunding>();
  const bump = (branch: number, sign: 1n | -1n, pieces: Lot[]) => {
    const traced = pieces.filter((p) => p.traced);
    if (!traced.length) return;
    const cur = got.get(branch) ?? { cost: 0n, group: 0n, investor: 0n, owner: 0n, owed: 0n };
    let f: Parts = { group: cur.group, investor: cur.investor, owner: cur.owner, owed: cur.owed };
    let cost = cur.cost;
    for (const p of traced) { f = sign === 1n ? add(f, p.f) : sub(f, p.f); cost += sign * p.cost; }
    got.set(branch, { cost, ...f });
  };
  const branchAt = (loc: number | null | undefined) => (loc === null || loc === undefined ? null : branchOf.get(loc) ?? null);
  const sent = new Set<string>(); // transfers whose dispatch has been seen
  const soldLots = new Map<string, Lot[]>(); // invoice + item -> the lots its sales took
  const untraced = new Map<number, bigint>(); // branch -> cost of stock it got with no supplier bill behind it

  for (const m of sorted) {
    const here = lotsAt(m.locationId);
    if (m.kind === "PURCHASE" && m.qtyMilli > 0n) {
      const s = m.billRef ? split(m.billRef, m.costPaise) : null;
      const lot: Lot = s
        ? { variantId: m.variantId, billRef: m.billRef ?? null, qty: m.qtyMilli, cost: s.cost, f: { group: s.group, investor: s.investor, owner: s.owner, owed: s.owed }, traced: true }
        : { variantId: m.variantId, billRef: m.billRef ?? null, qty: m.qtyMilli, cost: m.costPaise, f: { ...ZERO }, traced: false };
      here.push(lot);
      const b = branchAt(m.locationId);
      if (b !== null) bump(b, 1n, [lot]);
      if (b !== null && !lot.traced) untraced.set(b, (untraced.get(b) ?? 0n) + lot.cost);
    } else if (m.kind === "IN" && m.qtyMilli > 0n) {
      // Stock coming back on an invoice (return, cancel) brings back the lots that sale took, latest first; anything
      // more, or stock with no invoice and no bill (opening stock, found in a count), has nothing traced.
      let need = m.qtyMilli;
      const key = m.saleId !== undefined ? `${m.saleId}:${m.variantId}` : null;
      const list = key ? soldLots.get(key) ?? [] : [];
      while (need > 0n && list.length) {
        const lot = list[list.length - 1];
        const q = need < lot.qty ? need : lot.qty;
        const sh = shareOf(lot.f, lot.cost, q, lot.qty);
        here.push({ variantId: lot.variantId, billRef: lot.billRef, qty: q, cost: sh.cost, f: sh.f, traced: lot.traced });
        lot.qty -= q; lot.cost -= sh.cost; lot.f = sub(lot.f, sh.f);
        if (lot.qty <= 0n) list.pop();
        need -= q;
      }
      if (need > 0n) {
        const cost = (m.costPaise * need) / m.qtyMilli;
        here.push({ variantId: m.variantId, billRef: null, qty: need, cost, f: { ...ZERO }, traced: false });
        const b = branchAt(m.locationId);
        if (b !== null) untraced.set(b, (untraced.get(b) ?? 0n) + cost);
      }
    } else if (m.kind === "CORRECTION" && m.qtyMilli > 0n) {
      const taken = take(here, m.variantId, m.qtyMilli, m.billRef);
      const b = branchAt(m.locationId);
      if (b !== null) bump(b, -1n, taken);
    } else if (m.kind === "OUT" && m.qtyMilli > 0n) {
      // Sold or lost: still stock the branch was given. A sale remembers the very lots it took (so a return or a
      // cancelled invoice brings them back); a return to the supplier takes that bill's own lots first.
      const taken = m.billRef ? [...take(here, m.variantId, m.qtyMilli, m.billRef)] : take(here, m.variantId, m.qtyMilli);
      if (m.billRef) {
        const got1 = taken.reduce((a, t) => a + t.qty, 0n);
        if (got1 < m.qtyMilli) taken.push(...take(here, m.variantId, m.qtyMilli - got1));
      }
      if (m.saleId !== undefined) {
        const key = `${m.saleId}:${m.variantId}`;
        soldLots.set(key, [...(soldLots.get(key) ?? []), ...taken]);
      }
    } else if (m.kind === "TRANSFER_OUT" && m.qtyMilli > 0n) {
      const taken = take(here, m.variantId, m.qtyMilli);
      const dest = m.toLocationId ?? null;
      const from = branchAt(m.locationId), to = branchAt(dest);
      if (dest !== null) lotsAt(dest).push(...taken.map((t) => ({ ...t })));
      if (from !== to) {
        if (from !== null) bump(from, -1n, taken);
        if (to !== null) bump(to, 1n, taken);
        const loose = taken.filter((t) => !t.traced).reduce((a, t) => a + t.cost, 0n);
        if (loose > 0n) {
          if (from !== null) untraced.set(from, (untraced.get(from) ?? 0n) - loose);
          if (to !== null) untraced.set(to, (untraced.get(to) ?? 0n) + loose);
        }
      }
      if (m.transferId !== undefined) sent.add(String(m.transferId));
    } else if (m.kind === "TRANSFER_IN" && m.qtyMilli > 0n) {
      // The lots arrived at dispatch; the receipt (and a later "missing pieces found") adds nothing again. Pieces
      // written off as lost leave through their own loss movement. A receipt with no dispatch seen is untraced stock.
      if (m.transferId === undefined || !sent.has(String(m.transferId))) {
        here.push({ variantId: m.variantId, billRef: null, qty: m.qtyMilli, cost: m.costPaise, f: { ...ZERO }, traced: false });
        const b = branchAt(m.locationId);
        if (b !== null) untraced.set(b, (untraced.get(b) ?? 0n) + m.costPaise);
      }
    }
  }
  return { got, untraced };
}
