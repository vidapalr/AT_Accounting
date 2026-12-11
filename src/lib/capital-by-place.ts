/**
 * Money in each place (owner, 11 Dec 2026): how much the owner and each investor put into the group, each
 * division and each branch, how much they took back, and what is still in. Pure: the page, the investor's own
 * screen and the tests share it.
 *
 * Rules:
 * - A movement at a branch counts for that branch, its division and the group; at a division, for the division
 *   and the group; with no place, for the group only ("group level").
 * - A branch movement with no division takes the branch's division. A place that no longer exists is shown by
 *   its number so nothing is lost.
 * - Still in = put in − taken back. Profit paid out is shown on its own line: it is a return on the money, not
 *   money taken back.
 */

export type Who = { kind: "OWNER" } | { kind: "INVESTOR"; partyId: number; name: string };

export type Movement = {
  who: Who;
  kind: "IN" | "BACK" | "PROFIT";
  amount: bigint; // always positive
  divisionId: number | null;
  branchId: number | null;
  date: string;
  /** Where it came from, in plain words ("Owner money page", "Supplier bill paid from investor's bank"). */
  source: string;
  ref: string;
  /** Their bank account the money went to ("Axis ••1234"), when recorded (migration 130). */
  paidTo?: string | null;
  /** One bank transfer that paid several things carries one number (TRF-0001). */
  transferNo?: string | null;
};

export type Places = {
  divisions: { id: number; name: string }[];
  branches: { id: number; name: string; divisionId: number | null }[];
};

export type Totals = { ownerIn: bigint; ownerBack: bigint; investorsIn: bigint; investorsBack: bigint; profitPaid: bigint };
export type PersonLine = { key: string; name: string; isOwner: boolean; putIn: bigint; back: bigint; profit: bigint; stillIn: bigint };

export type PlaceNode = {
  key: string; // "G", "D3", "B7"
  label: string;
  level: 0 | 1 | 2;
  divisionId: number | null;
  branchId: number | null;
  totals: Totals;
  stillIn: bigint;
  people: PersonLine[];
  /** Movements booked exactly at this place (not at the places under it). */
  own: Movement[];
};

const zero = (): Totals => ({ ownerIn: 0n, ownerBack: 0n, investorsIn: 0n, investorsBack: 0n, profitPaid: 0n });

export const stillIn = (t: Totals) => t.ownerIn - t.ownerBack + t.investorsIn - t.investorsBack;

function add(t: Totals, m: Movement) {
  if (m.who.kind === "OWNER") {
    if (m.kind === "IN") t.ownerIn += m.amount;
    else if (m.kind === "BACK") t.ownerBack += m.amount;
  } else if (m.kind === "IN") t.investorsIn += m.amount;
  else if (m.kind === "BACK") t.investorsBack += m.amount;
  else t.profitPaid += m.amount;
}

const personKey = (w: Who) => (w.kind === "OWNER" ? "owner" : `p${w.partyId}`);

function people(list: Movement[], ownerName: string): PersonLine[] {
  const map = new Map<string, PersonLine>();
  for (const m of list) {
    const key = personKey(m.who);
    const line = map.get(key) ?? { key, name: m.who.kind === "OWNER" ? ownerName : m.who.name, isOwner: m.who.kind === "OWNER", putIn: 0n, back: 0n, profit: 0n, stillIn: 0n };
    if (m.kind === "IN") line.putIn += m.amount;
    else if (m.kind === "BACK") line.back += m.amount;
    else line.profit += m.amount;
    line.stillIn = line.putIn - line.back;
    map.set(key, line);
  }
  // Owner first, then the most money still in; ties by name.
  return [...map.values()].sort((a, b) => (a.isOwner !== b.isOwner ? (a.isOwner ? -1 : 1) : b.stillIn !== a.stillIn ? (b.stillIn > a.stillIn ? 1 : -1) : a.name.localeCompare(b.name)));
}

/** Fills a branch movement's division from the branch. */
export function placed(m: Movement, places: Places): Movement {
  if (m.branchId === null || m.divisionId !== null) return m;
  const b = places.branches.find((x) => x.id === m.branchId);
  return { ...m, divisionId: b?.divisionId ?? null };
}

/**
 * The tree: group first, then each division with its branches under it. Places with no money are left out,
 * except that every division and branch with money is shown under the right parent.
 */
export function rollUp(movements: Movement[], places: Places, ownerName: string): PlaceNode[] {
  const list = movements.filter((m) => m.amount > 0n).map((m) => placed(m, places));
  const divName = (id: number) => places.divisions.find((d) => d.id === id)?.name ?? `Division ${id}`;
  const brName = (id: number) => places.branches.find((b) => b.id === id)?.name ?? `Branch ${id}`;

  const node = (key: string, label: string, level: 0 | 1 | 2, divisionId: number | null, branchId: number | null, inside: Movement[], own: Movement[]): PlaceNode => {
    const totals = zero();
    for (const m of inside) add(totals, m);
    return { key, label, level, divisionId, branchId, totals, stillIn: stillIn(totals), people: people(inside, ownerName), own };
  };

  const out: PlaceNode[] = [node("G", "Whole group", 0, null, null, list, list.filter((m) => m.divisionId === null && m.branchId === null))];
  const divIds = [...new Set(list.filter((m) => m.divisionId !== null).map((m) => m.divisionId!))];
  divIds.sort((a, b) => divName(a).localeCompare(divName(b)));
  for (const d of divIds) {
    const inDiv = list.filter((m) => m.divisionId === d);
    out.push(node(`D${d}`, divName(d), 1, d, null, inDiv, inDiv.filter((m) => m.branchId === null)));
    const brIds = [...new Set(inDiv.filter((m) => m.branchId !== null).map((m) => m.branchId!))];
    brIds.sort((a, b) => brName(a).localeCompare(brName(b)));
    for (const b of brIds) {
      const inBr = inDiv.filter((m) => m.branchId === b);
      out.push(node(`B${b}`, brName(b), 2, d, b, inBr, inBr));
    }
  }
  // A branch with no division (or one that no longer exists) is shown on its own under the group.
  const loose = [...new Set(list.filter((m) => m.divisionId === null && m.branchId !== null).map((m) => m.branchId!))];
  for (const b of loose.sort((a, c) => brName(a).localeCompare(brName(c)))) {
    const inBr = list.filter((m) => m.divisionId === null && m.branchId === b);
    out.push(node(`B${b}`, brName(b), 1, null, b, inBr, inBr));
  }
  return out;
}

export type PersonPlaces = { key: string; name: string; isOwner: boolean; total: PersonLine; places: { key: string; label: string; line: PersonLine }[] };

/** Each person (owner first) with their money place by place, at the exact place it was booked. */
export function byPerson(movements: Movement[], places: Places, ownerName: string): PersonPlaces[] {
  const list = movements.filter((m) => m.amount > 0n).map((m) => placed(m, places));
  const label = (m: Movement) =>
    m.branchId !== null ? places.branches.find((b) => b.id === m.branchId)?.name ?? `Branch ${m.branchId}`
    : m.divisionId !== null ? places.divisions.find((d) => d.id === m.divisionId)?.name ?? `Division ${m.divisionId}`
    : "Group level";
  const placeKey = (m: Movement) => (m.branchId !== null ? `B${m.branchId}` : m.divisionId !== null ? `D${m.divisionId}` : "G");
  const keys = [...new Set(list.map((m) => personKey(m.who)))];
  return people(list, ownerName)
    .filter((p) => keys.includes(p.key))
    .map((total) => {
      const mine = list.filter((m) => personKey(m.who) === total.key);
      const pk = [...new Set(mine.map(placeKey))];
      return {
        key: total.key, name: total.name, isOwner: total.isOwner, total,
        places: pk.map((k) => {
          const at = mine.filter((m) => placeKey(m) === k);
          return { key: k, label: label(at[0]), line: people(at, ownerName)[0] };
        }).sort((a, b) => (a.key === "G" ? -1 : b.key === "G" ? 1 : a.label.localeCompare(b.label))),
      };
    });
}

/** Owner capital line in the books -> a movement. Credit to capital = money in; debit = money taken back. */
export function ownerLine(l: { credit: bigint; debit: bigint; divisionId: number | null; branchId: number | null; date: string; sourceType: string | null; ref: string }): Movement | null {
  const net = l.credit - l.debit;
  if (net === 0n) return null;
  return {
    who: { kind: "OWNER" }, kind: net > 0n ? "IN" : "BACK", amount: net > 0n ? net : -net,
    divisionId: l.divisionId, branchId: l.branchId, date: l.date, source: OWNER_SOURCE[l.sourceType ?? ""] ?? "Other entries in the books", ref: l.ref,
  };
}

const OWNER_SOURCE: Record<string, string> = {
  OPENING_BALANCE: "Your money when the books started",
  OWNER_MONEY: "Owner money in and out",
  CASH_TAKEN: "Cash you took from a drawer at closing",
  PURCHASE_PAYMENT: "Supplier bill you paid yourself",
  EXPENSE: "Shop bill you paid yourself",
  EXPENSE_PAYMENT: "Shop bill you paid yourself",
  OPENING_STOCK: "Stock you brought in",
  AUDITOR_ADJUSTMENT: "Accountant's correction",
  PARTY_SETOFF: "Set-off",
  JOURNAL_REVERSAL: "Correction (reversal)",
};

/** Where a movement was booked, in words. */
export function placeLabel(m: Movement, places: Places): string {
  if (m.branchId !== null) return places.branches.find((b) => b.id === m.branchId)?.name ?? `Branch ${m.branchId}`;
  if (m.divisionId !== null) return places.divisions.find((d) => d.id === m.divisionId)?.name ?? `Division ${m.divisionId}`;
  return "Group";
}

/** A place key ("G", "D3", "B7") keeps movements at that place and the places under it. */
export function inPlace(m: Movement, key: string | undefined): boolean {
  if (!key || key === "G") return true;
  if (key.startsWith("D")) return m.divisionId === Number(key.slice(1));
  if (key.startsWith("B")) return m.branchId === Number(key.slice(1));
  return true;
}

