/**
 * Author: Ravi Shanker Vidapalapati
 * Created (20 Dec 2026, tracker 1.80, owner 20 Dec 18:53 "show from where this stock moved: to the central warehouse
 * and from there to which branch"): where the pieces of each supplier bill went. Pure, no database.
 *
 * Stock moves do not carry the bill they came from, so pieces are matched oldest first, item by item, at the place the
 * bill was received: the first pieces of an item to arrive are the first to leave (sent to a branch, sold, returned
 * to the supplier or adjusted). What has not left yet is still there. One step only: a branch sending pieces on to
 * another branch is shown on that branch's own trail, not here.
 */
export type TrailIn = { billRef: string; date: string; seq: number; variantId: number; qtyMilli: bigint; costPaise: bigint };
export type TrailOut = {
  date: string; seq: number; variantId: number; qtyMilli: bigint; kind: "SENT" | "SOLD" | "RETURNED" | "ADJUSTED" | "CORRECTED"; to: string | null; ref: string;
  /** Review D25-F04: a correction that lowers a bill's received quantity comes off that bill's own pieces only. */
  billRef?: string;
};
export type TrailStep = { kind: TrailOut["kind"]; to: string | null; ref: string; date: string; qtyMilli: bigint; costPaise: bigint };
export type BillTrail = { billRef: string; receivedQtyMilli: bigint; receivedCostPaise: bigint; steps: TrailStep[]; leftQtyMilli: bigint; leftCostPaise: bigint };
/** Pieces that left before any recorded receipt could cover them: shown as a warning, never put on a bill. */
export type Unmatched = { kind: TrailOut["kind"]; to: string | null; ref: string; date: string; variantId: number; qtyMilli: bigint };

/** Cost of `part` of a receipt line, in paise, rounded so the parts of one line add up exactly (the last part takes the rest). */
const share = (cost: bigint, part: bigint, whole: bigint) => (whole === 0n ? 0n : (cost * part) / whole);

/**
 * `ins`: every receipt at the place (this supplier's bills and any others, so other suppliers' pieces take their turn);
 * `outs`: every piece leaving the place. Returns the trail of the bills named in `bills` (others are only used to
 * keep the order right).
 */
export function billTrails(ins: TrailIn[], outs: TrailOut[], bills: ReadonlySet<string>): BillTrail[] {
  return traceBills(ins, outs, bills).trails;
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Change (21 Dec 2026, review D25-F04): every receipt and every move is taken in the order it happened, and what cannot
 * be matched is returned, not hidden. Before: receipts of the same bill and item were added together at the time of
 * the first one (stock-funding-data.ts), so a later correction (+1) was counted as if it had arrived in the morning and
 * an earlier dispatch took it; a dispatch larger than the stock then on hand was quietly cut short. Now: each receipt
 * is its own lot at its own time; a correction lowering a bill's quantity comes off that bill's own pieces (newest
 * first); pieces leaving with no earlier receipt to cover them are listed in `unmatched` (for one of these bills'
 * items), so the statement can flag them. Bills are put together only in the result.
 */
export function traceBills(ins: TrailIn[], outs: TrailOut[], bills: ReadonlySet<string>): { trails: BillTrail[]; unmatched: Unmatched[] } {
  type Lot = TrailIn & { left: bigint; costLeft: bigint };
  const lots = new Map<number, Lot[]>();
  for (const i of [...ins].sort((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq)) {
    const l = lots.get(i.variantId) ?? [];
    l.push({ ...i, left: i.qtyMilli, costLeft: i.costPaise });
    lots.set(i.variantId, l);
  }
  const trails = new Map<string, BillTrail>();
  const trail = (ref: string) => {
    let t = trails.get(ref);
    if (!t) { t = { billRef: ref, receivedQtyMilli: 0n, receivedCostPaise: 0n, steps: [], leftQtyMilli: 0n, leftCostPaise: 0n }; trails.set(ref, t); }
    return t;
  };
  for (const i of ins) if (bills.has(i.billRef)) { const t = trail(i.billRef); t.receivedQtyMilli += i.qtyMilli; t.receivedCostPaise += i.costPaise; }
  const unmatched: Unmatched[] = [];
  const billItems = new Set(ins.filter((i) => bills.has(i.billRef)).map((i) => i.variantId));
  for (const o of [...outs].sort((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq)) {
    let need = o.qtyMilli;
    const own = lots.get(o.variantId) ?? [];
    // A correction comes off its own bill, newest pieces first; anything else takes the oldest pieces first.
    const order = o.billRef !== undefined ? own.filter((l) => l.billRef === o.billRef).reverse() : own;
    for (const lot of order) {
      if (need <= 0n) break;
      /*
       * Author: Ravi Shanker Vidapalapati
       * Change (20 Dec 2026, review D25: STOCK-01): a piece can only leave after it arrived: same date counts only when
       * the receipt was recorded before the move (its sequence is lower). Before: on the same date a receipt recorded
       * after a sale or transfer was used up by it, so the bill looked moved when it was not.
       */
      if (lot.left <= 0n || lot.date > o.date || (lot.date === o.date && lot.seq > o.seq)) continue;
      const take = need < lot.left ? need : lot.left;
      const cost = take === lot.left ? lot.costLeft : share(lot.costPaise, take, lot.qtyMilli);
      lot.left -= take; lot.costLeft -= cost; need -= take;
      if (!bills.has(lot.billRef)) continue;
      const t = trail(lot.billRef);
      const same = t.steps.find((s) => s.kind === o.kind && s.to === o.to && s.ref === o.ref);
      if (same) { same.qtyMilli += take; same.costPaise += cost; }
      else t.steps.push({ kind: o.kind, to: o.to, ref: o.ref, date: o.date, qtyMilli: take, costPaise: cost });
    }
    if (need > 0n && billItems.has(o.variantId)) unmatched.push({ kind: o.kind, to: o.to, ref: o.ref, date: o.date, variantId: o.variantId, qtyMilli: need });
  }
  for (const l of lots.values()) for (const lot of l) if (bills.has(lot.billRef)) { const t = trail(lot.billRef); t.leftQtyMilli += lot.left; t.leftCostPaise += lot.costLeft; }
  return { trails: [...trails.values()], unmatched };
}
