/**
 * Where a purchase order stands, from the goods actually received (pure; quantities in thousandths).
 * Only posted receipts count: a purchase draft made from the order changes nothing until it is received.
 */
export type OrderLine = { variantId: number; ordered: bigint; received: bigint };
export type OrderStatus = "OPEN" | "PART_RECEIVED" | "RECEIVED";

export function orderStatus(lines: OrderLine[]): OrderStatus {
  if (lines.length === 0) return "OPEN";
  const anything = lines.some((l) => l.received > 0n);
  const all = lines.every((l) => l.received >= l.ordered);
  return all ? "RECEIVED" : anything ? "PART_RECEIVED" : "OPEN";
}

/** Still to come for each line (never below zero). */
export function stillToCome(lines: OrderLine[]): Array<OrderLine & { open: bigint }> {
  return lines.map((l) => ({ ...l, open: l.ordered > l.received ? l.ordered - l.received : 0n }));
}

/** Received per item spread over the order's lines in order (an item ordered on two lines fills the first first). */
export function spreadReceived(lines: Array<{ variantId: number; ordered: bigint }>, receivedByItem: Map<number, bigint>): OrderLine[] {
  const left = new Map(receivedByItem);
  return lines.map((l) => {
    const have = left.get(l.variantId) ?? 0n;
    const take = have < l.ordered ? have : l.ordered;
    left.set(l.variantId, have - take);
    return { ...l, received: take };
  });
}
