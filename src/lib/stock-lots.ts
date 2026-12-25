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
 *
 * Change (25 Dec 2026, review D38, D36-04 / D37-01 residuals), Ravi Shanker Vidapalapati:
 *  - a movement that names a batch takes that batch's lots first (then the oldest), so the batch a person chose keeps
 *    its own payer; a transfer's receipt gives the arrived lots the receiving place's batch;
 *  - stock leaving a place with more than its history shows (a transfer with no matching receipt or purchase before
 *    it) is no longer dropped: the missing part arrives as stock with nothing traced and is shown as such;
 *  - stock returned to the supplier leaves the branch's figures (before: kept, so fully returned unpaid stock still
 *    showed as owed to the supplier);
 *  - the part of a bill settled by set-off is its own part (setoff), not the group's cash;
 *  - for each branch, the group's part of its stock that the branch's own money paid (paidHere) is worked out bill by
 *    bill, so the investment counts a bill paid from the branch exactly once.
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
  /** Review D38 (25 Dec 2026): the batch the movement names (null or missing: none named). */
  batchId?: number | null;
  /** Review D38: an OUT that is a return to the supplier (the stock leaves the branch's figures). */
  toSupplier?: boolean;
};

type Parts = { group: bigint; investor: bigint; owner: bigint; owed: bigint; setoff: bigint };
type Lot = { variantId: number; billRef: string | null; qty: bigint; cost: bigint; f: Parts; traced: boolean; batchId?: number | null; transferId?: number };

const ZERO: Parts = { group: 0n, investor: 0n, owner: 0n, owed: 0n, setoff: 0n };
const KEYS = ["group", "investor", "owner", "owed", "setoff"] as const;

/**
 * The share of `whole` that `part` of `qty` takes: each part rounded down, then the units left over go to the parts
 * with the largest remainders (never above what that part holds), so the shares add up to the cost share exactly and
 * nothing is negative, in what is taken or in what is left.
 */
export function shareOf(f: Parts, cost: bigint, part: bigint, qty: bigint): { cost: bigint; f: Parts } {
  if (part >= qty) return { cost, f: { ...ZERO, ...f } };
  if (part <= 0n || qty <= 0n) return { cost: 0n, f: { ...ZERO } };
  const takeCost = (cost * part) / qty;
  const out: Parts = { ...ZERO };
  const rest: Array<{ k: (typeof KEYS)[number]; r: bigint }> = [];
  let sum = 0n;
  for (const k of KEYS) {
    const exact = (f[k] ?? 0n) * part; // a part not given (older callers: no set-off) is none
    out[k] = exact / qty;
    sum += out[k];
    rest.push({ k, r: exact % qty });
  }
  let left = takeCost - sum;
  rest.sort((a, b) => (b.r > a.r ? 1 : b.r < a.r ? -1 : 0));
  for (const { k, r } of rest) {
    if (left <= 0n) break;
    if (r > 0n && out[k] < (f[k] ?? 0n)) { out[k] += 1n; left -= 1n; }
  }
  // Any unit still left (only when every part is already whole) goes to whichever part still has room.
  for (const k of KEYS) { while (left > 0n && out[k] < (f[k] ?? 0n)) { out[k] += 1n; left -= 1n; } }
  // The cost share is always exact. For a traced lot (parts adding up to its cost) the parts add up to it too; a lot
  // with nothing traced keeps all-zero parts.
  return { cost: takeCost, f: out };
}

const add = (a: Parts, b: Parts): Parts => ({ group: a.group + b.group, investor: a.investor + b.investor, owner: a.owner + b.owner, owed: a.owed + b.owed, setoff: a.setoff + b.setoff });
const sub = (a: Parts, b: Parts): Parts => ({ group: a.group - b.group, investor: a.investor - b.investor, owner: a.owner - b.owner, owed: a.owed - b.owed, setoff: a.setoff - b.setoff });
const qtyOf = (lots: Lot[]) => lots.reduce((a, t) => a + t.qty, 0n);

/**
 * Takes `qty` of an item from a place's lots, oldest first, or only the lots that `only` accepts; returns what was
 * taken (25 Dec 2026, review D38: any lot filter, so a batch or a bill can be taken first).
 */
function take(lots: Lot[], variantId: number, qty: bigint, only?: (l: Lot) => boolean): Lot[] {
  const taken: Lot[] = [];
  let need = qty;
  for (const lot of lots) {
    if (need <= 0n) break;
    if (lot.variantId !== variantId || lot.qty <= 0n || (only && !only(lot))) continue;
    const q = need < lot.qty ? need : lot.qty;
    const s = shareOf(lot.f, lot.cost, q, lot.qty);
    taken.push({ ...lot, qty: q, cost: s.cost, f: s.f });
    lot.qty -= q; lot.cost -= s.cost; lot.f = sub(lot.f, s.f);
    need -= q;
  }
  for (let i = lots.length - 1; i >= 0; i--) if (lots[i].qty <= 0n) lots.splice(i, 1);
  return taken;
}

/** Takes the named batch's lots first, then the named bill's, then the oldest (review D38). */
function takePreferring(lots: Lot[], m: LotMove): Lot[] {
  const taken: Lot[] = [];
  const more = (only?: (l: Lot) => boolean) => { const left = m.qtyMilli - qtyOf(taken); if (left > 0n) taken.push(...take(lots, m.variantId, left, only)); };
  if (m.batchId !== undefined && m.batchId !== null) more((l) => l.batchId === m.batchId);
  if (m.billRef) more((l) => l.billRef === m.billRef);
  more();
  return taken;
}

/**
 * Who paid for the stock each branch got, following every lot. `branchOf` maps a place to its branch (null for a
 * warehouse); `split` gives who paid for `cost` of a bill (null when the bill is not known).
 */
export function fundingByLots(
  moves: LotMove[],
  branchOf: Map<number, number | null>,
  split: (billRef: string, cost: bigint) => StockFunding | null,
  /** Review D38: of a bill's group payments, what was paid from a branch's own money, and the bill's group total. */
  paidFrom?: (billRef: string, branch: number) => { here: bigint; all: bigint } | null
): { got: Map<number, StockFunding>; untraced: Map<number, bigint> } {
  const sorted = [...moves].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.seq - b.seq));
  const at = new Map<number, Lot[]>();
  const lotsAt = (loc: number) => { let l = at.get(loc); if (!l) { l = []; at.set(loc, l); } return l; };
  const got = new Map<number, StockFunding>();
  const groupByBill = new Map<number, Map<string, bigint>>(); // branch -> bill -> group part of its stock now there
  const bump = (branch: number, sign: 1n | -1n, pieces: Lot[]) => {
    const traced = pieces.filter((p) => p.traced);
    if (!traced.length) return;
    const cur = got.get(branch) ?? { cost: 0n, group: 0n, investor: 0n, owner: 0n, owed: 0n, setoff: 0n };
    let f: Parts = { group: cur.group, investor: cur.investor, owner: cur.owner, owed: cur.owed, setoff: cur.setoff ?? 0n };
    let cost = cur.cost;
    const byBill = groupByBill.get(branch) ?? new Map<string, bigint>();
    groupByBill.set(branch, byBill);
    for (const p of traced) {
      f = sign === 1n ? add(f, p.f) : sub(f, p.f);
      cost += sign * p.cost;
      if (p.billRef) byBill.set(p.billRef, (byBill.get(p.billRef) ?? 0n) + sign * p.f.group);
    }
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
        ? { variantId: m.variantId, billRef: m.billRef ?? null, qty: m.qtyMilli, cost: s.cost, f: { group: s.group, investor: s.investor, owner: s.owner, owed: s.owed, setoff: s.setoff ?? 0n }, traced: true, batchId: m.batchId ?? null }
        : { variantId: m.variantId, billRef: m.billRef ?? null, qty: m.qtyMilli, cost: m.costPaise, f: { ...ZERO }, traced: false, batchId: m.batchId ?? null };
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
        here.push({ ...lot, qty: q, cost: sh.cost, f: sh.f, batchId: m.batchId ?? lot.batchId ?? null, transferId: undefined });
        lot.qty -= q; lot.cost -= sh.cost; lot.f = sub(lot.f, sh.f);
        if (lot.qty <= 0n) list.pop();
        need -= q;
      }
      if (need > 0n) {
        const cost = (m.costPaise * need) / m.qtyMilli;
        here.push({ variantId: m.variantId, billRef: null, qty: need, cost, f: { ...ZERO }, traced: false, batchId: m.batchId ?? null });
        const b = branchAt(m.locationId);
        if (b !== null) untraced.set(b, (untraced.get(b) ?? 0n) + cost);
      }
    } else if (m.kind === "CORRECTION" && m.qtyMilli > 0n) {
      const taken = take(here, m.variantId, m.qtyMilli, (l) => l.billRef === (m.billRef ?? null));
      const b = branchAt(m.locationId);
      if (b !== null) bump(b, -1n, taken);
    } else if (m.kind === "OUT" && m.qtyMilli > 0n) {
      // Sold or lost: still stock the branch was given. A sale remembers the very lots it took (so a return or a
      // cancelled invoice brings them back); a named batch, then a return's own bill, are taken first.
      const taken = takePreferring(here, m);
      if (m.saleId !== undefined) {
        const key = `${m.saleId}:${m.variantId}`;
        soldLots.set(key, [...(soldLots.get(key) ?? []), ...taken]);
      }
      // Review D38 (25 Dec 2026): a return to the supplier leaves the branch's figures (the bill is reduced by it).
      const b = branchAt(m.locationId);
      if (m.toSupplier && b !== null) bump(b, -1n, taken);
    } else if (m.kind === "TRANSFER_OUT" && m.qtyMilli > 0n) {
      const taken = takePreferring(here, m);
      // Review D38: more sent than this place's history shows (no receipt or purchase before it): the missing part
      // still arrives, as stock with nothing traced, and is shown as such at the receiving branch (never dropped).
      const short = m.qtyMilli - qtyOf(taken);
      const missing: Lot | null = short > 0n
        ? { variantId: m.variantId, billRef: null, qty: short, cost: (m.costPaise * short) / m.qtyMilli, f: { ...ZERO }, traced: false, batchId: m.batchId ?? null }
        : null;
      const dest = m.toLocationId ?? null;
      const from = branchAt(m.locationId), to = branchAt(dest);
      const arriving = missing ? [...taken, missing] : taken;
      if (dest !== null) lotsAt(dest).push(...arriving.map((t) => ({ ...t, transferId: m.transferId })));
      if (from !== to) {
        if (from !== null) bump(from, -1n, taken);
        if (to !== null) bump(to, 1n, taken);
        const loose = taken.filter((t) => !t.traced).reduce((a, t) => a + t.cost, 0n);
        if (loose > 0n) {
          if (from !== null) untraced.set(from, (untraced.get(from) ?? 0n) - loose);
          if (to !== null) untraced.set(to, (untraced.get(to) ?? 0n) + loose);
        }
      }
      if (missing && to !== null && from !== to) untraced.set(to, (untraced.get(to) ?? 0n) + missing.cost);
      if (missing && from !== null && from === to) untraced.set(from, (untraced.get(from) ?? 0n) + missing.cost);
      if (m.transferId !== undefined) sent.add(String(m.transferId));
    } else if (m.kind === "TRANSFER_IN" && m.qtyMilli > 0n) {
      // The lots arrived at dispatch; the receipt (and a later "missing pieces found") adds nothing again. Pieces
      // written off as lost leave through their own loss movement. A receipt with no dispatch seen is untraced stock.
      if (m.transferId === undefined || !sent.has(String(m.transferId))) {
        here.push({ variantId: m.variantId, billRef: null, qty: m.qtyMilli, cost: m.costPaise, f: { ...ZERO }, traced: false, batchId: m.batchId ?? null });
        const b = branchAt(m.locationId);
        if (b !== null) untraced.set(b, (untraced.get(b) ?? 0n) + m.costPaise);
      } else if (m.batchId !== undefined && m.batchId !== null) {
        // Review D38: the arrived lots take the batch they were received into here (split if only part of a lot).
        // Batches are the same across places, so lots already of that batch are matched first, then the others.
        let need = m.qtyMilli;
        const order = [...here.keys()].sort((a, b) => Number(here[b].batchId === m.batchId) - Number(here[a].batchId === m.batchId) || a - b);
        for (const i of order) {
          if (need <= 0n) break;
          const lot = here[i];
          if (lot.transferId !== m.transferId || lot.variantId !== m.variantId || lot.qty <= 0n) continue;
          if (lot.qty > need) {
            const sh = shareOf(lot.f, lot.cost, need, lot.qty);
            here.push({ ...lot, qty: lot.qty - need, cost: lot.cost - sh.cost, f: sub(lot.f, sh.f) }); // the rest stays unmatched
            lot.qty = need; lot.cost = sh.cost; lot.f = sh.f;
          }
          lot.batchId = m.batchId;
          lot.transferId = undefined;
          need -= lot.qty;
        }
      }
    }
  }
  // Review D38: the group's part of each branch's stock that the branch's own money paid, bill by bill (rounded down
  // once per bill, never above that bill's group part there).
  if (paidFrom) {
    for (const [branch, byBill] of groupByBill) {
      let here = 0n;
      for (const [bill, part] of byBill) {
        if (part <= 0n) continue;
        const p = paidFrom(bill, branch);
        if (!p || p.here <= 0n || p.all <= 0n) continue;
        const share = (part * (p.here < p.all ? p.here : p.all)) / p.all;
        here += share < part ? share : part;
      }
      const cur = got.get(branch);
      if (cur) got.set(branch, { ...cur, paidHere: here });
    }
  }
  return { got, untraced };
}
