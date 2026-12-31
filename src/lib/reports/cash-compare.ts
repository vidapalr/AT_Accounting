export type CashTieRow = {
  key: string;
  name: string;
  /** Money in less money out worked out from the records (Account Balances page). */
  recordsNet: bigint;
  /** Movement since opening taken from posted journal entries (what Reports and the Dashboard use). */
  booksNet: bigint;
  difference: bigint;
};

/** Pure: pair each bank/cash account's records figure with its books figure. */
export function compareCashFlow(
  records: Array<{ key: string; name: string; net: bigint }>,
  books: Map<string, bigint>
): CashTieRow[] {
  return records.map((r) => {
    const booksNet = books.get(r.key) ?? 0n;
    return { key: r.key, name: r.name, recordsNet: r.net, booksNet, difference: r.net - booksNet };
  });
}


/**
 * Author: Ravi Shanker Vidapalapati
 * Created (31 Dec 2026, phase 1 financial integrity): one bank or cash account's records matched with its book
 * entries, record by record. Pure, so it is tested on its own.
 * - Book entries of a kind the records list (`listed`: journal kind → record kind) are matched with the record of
 *   the same kind and id; equal amounts are "matched"; anything else (different amount, or on one side only) is a doc.
 * - Book entries of every other kind are set aside by kind (`why`: the kinds the records do not list), named by
 *   `labels` or by their own kind.
 */
export type TracedDoc = { key: string; label: string; records: bigint; books: bigint };

export function traceCashDocs(
  records: Array<{ key: string; label: string; paise: bigint }>,
  books: Array<{ type: string; id: number; paise: bigint }>,
  listed: Record<string, string>,
  labels: Record<string, string>
): { docs: TracedDoc[]; why: Array<{ label: string; amount: bigint }>; matchedBooks: bigint } {
  const rec = new Map<string, { label: string; paise: bigint }>();
  for (const r of records) {
    const cur = rec.get(r.key);
    rec.set(r.key, { label: cur?.label ?? r.label, paise: (cur?.paise ?? 0n) + r.paise });
  }
  const bookByKey = new Map<string, bigint>();
  const why = new Map<string, bigint>();
  for (const b of books) {
    const kind = listed[b.type];
    if (kind) {
      const key = `${kind}:${b.id}`;
      bookByKey.set(key, (bookByKey.get(key) ?? 0n) + b.paise);
    } else if (b.paise !== 0n) {
      const label = labels[b.type] ?? b.type.toLowerCase().replace(/_/g, " ");
      why.set(label, (why.get(label) ?? 0n) + b.paise);
    }
  }
  const docs: TracedDoc[] = [];
  let matchedBooks = 0n;
  for (const key of new Set([...rec.keys(), ...bookByKey.keys()])) {
    const r = rec.get(key);
    const records = r?.paise ?? 0n;
    const booksPaise = bookByKey.get(key) ?? 0n;
    if (records === booksPaise) { matchedBooks += booksPaise; continue; }
    docs.push({ key, label: r?.label ?? key, records, books: booksPaise });
  }
  docs.sort((a, b) => a.key.localeCompare(b.key));
  return { docs, why: [...why.entries()].filter(([, v]) => v !== 0n).map(([label, amount]) => ({ label, amount })), matchedBooks };
}
