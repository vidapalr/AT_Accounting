/** Pure parts of the shop's "Paid from" choice (shared by shop spending and supplier payments). */

export type ShopInvestor = { partyId: number; name: string; agreementId: number; agreementNo: string; banks: Array<{ id: number; label: string }> };
export type ShopMoney = { drawers: Array<{ id: number; name: string }>; investors: ShopInvestor[] };

/** Reads a "Paid from" choice: CASH:<drawer>, IBANK:<bank>:<party>, IDIRECT:<party>. */
export type PaidFrom = { kind: "CASH"; drawerId: number } | { kind: "INVESTOR_BANK"; bankId: number; partyId: number } | { kind: "INVESTOR_DIRECT"; partyId: number };

export function parsePaidFrom(raw: string): PaidFrom | null {
  const [k, a, b] = raw.split(":");
  const n = (x: string | undefined) => (x && /^[1-9]\d*$/.test(x) ? Number(x) : null);
  if (k === "CASH" && n(a)) return { kind: "CASH", drawerId: n(a)! };
  if (k === "IBANK" && n(a) && n(b)) return { kind: "INVESTOR_BANK", bankId: n(a)!, partyId: n(b)! };
  if (k === "IDIRECT" && n(a)) return { kind: "INVESTOR_DIRECT", partyId: n(a)! };
  return null;
}

/** Is this choice one of the sources offered to the shop? (Checked on the server before saving.) */
export function paidFromAllowed(money: ShopMoney, p: PaidFrom): boolean {
  if (p.kind === "CASH") return money.drawers.some((d) => d.id === p.drawerId);
  const inv = money.investors.find((i) => i.partyId === p.partyId);
  if (!inv) return false;
  return p.kind === "INVESTOR_DIRECT" || inv.banks.some((b) => b.id === p.bankId);
}
