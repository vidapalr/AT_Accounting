/**
 * Author: Ravi Shanker Vidapalapati
 * Created (16 Dec 2026, tracker 1.61, "Books integrity check"): the rules that say whether the books are sound, as
 * pure functions over rows already read from the database (integrity.ts reads them; the live SQL script
 * scripts/books-integrity-check.sql asks the same questions). Pure, so every rule is unit-tested and the screen, the
 * live script and the tests cannot disagree.
 *
 * What it checks (owner's direction 15 Dec 2026; analysis doc "1.61 Books integrity check"):
 *  - every posted entry has at least two lines and balances to the paisa; no line is negative, both debit and credit,
 *    or zero;
 *  - no live line is on a heading (non-posting) account or an account that does not exist (an account made inactive
 *    later is allowed: its older entries were right when posted);
 *  - every entry is dated inside its financial year and its month;
 *  - every reversal is the exact mirror of its original (same date; per account, division and branch the two add to
 *    zero);
 *  - no record has more than one live entry (posted and not reversed);
 *  - no draft entry is left behind for more than a day;
 *  - the year's journal counter is not behind the highest number used;
 *  - the trial balance totals zero and the balance sheet balances;
 *  - records waiting to be posted for more than WAIT_DAYS days, and records whose entry was reversed by hand and
 *    never posted again (owner's decisions Q2 and Q3, 16 Dec 2026).
 * Money is compared exactly in paise; nothing missing is ever taken as zero (a check that could not be read fails
 * the whole report instead).
 */

/** Owner's decision Q2 (16 Dec 2026): a record waiting longer than this many days is a problem. */
export const WAIT_DAYS = 3;
/** A system draft older than this many minutes (24 hours) is "left behind" (posting writes and posts in one
 *  transaction, so a system draft should never outlive it). The live SQL uses the same 1,440 minutes. */
export const DRAFT_MINUTES = 1440;

/** Entry kinds that are not a business record: they are never "orphans" or "duplicates". */
export const NOT_A_RECORD = ["JOURNAL_REVERSAL"] as const;

export type EntryRow = {
  id: number;
  journalNo: string;
  entryDate: string; // YYYY-MM-DD
  sourceType: string | null;
  sourceId: number | null;
  lines: number;
  debitPaise: bigint;
  creditPaise: bigint;
  badLines: number; // negative, both sides, or zero
  closedAccountLines: number; // on a heading account, or an account that does not exist
  yearStart: string | null;
  yearEnd: string | null;
  periodStart: string | null; // null when the entry names no month
  periodEnd: string | null;
  reversed: boolean; // this entry has been reversed
  /** The entry names a month that does not exist, or names none and no month of the company covers its date. */
  monthMissing?: boolean;
  /** For an entry that duplicates another of the same record: does it match the record's current figures? null: the
   *  record has no current entry to compare with (review D16-05B). */
  matchesRecord?: boolean | null;
};

/** why: "date" = the reversal is dated BEFORE its entry (a later date is allowed, as the Reverse screen allows);
 *  "lines" = its lines are not, line for line, the entry's lines with debit and credit swapped; "not-posted". */
export type MirrorProblem = { originalNo: string; reversalNo: string; why: "date" | "lines" | "not-posted" };
/** system: made by the app (has a record type); a draft a person saved (no record type) is never "left behind". */
export type DraftRow = { id: number; draftNo: string; entryDate: string; ageMinutes: number; description: string; system: boolean; periodOpen: boolean };
export type CounterRow = { yearLabel: string; counter: number; highest: number; missing?: number[]; noCounter?: boolean };
/** accountType from the chart (ASSET, LIABILITY, EQUITY, REVENUE, EXPENSE); null when the account is missing. */
export type AccountTotal = { accountCode: string; debit: bigint; credit: bigint; accountType?: string | null };
export type WaitingRow = { sourceType: string; sourceId: number; description: string; entryDate: string; reversedByHand: boolean };

/**
 * liveIds / recordSig (review D16c, 16 Dec 2026): for a finding on a record, every live entry the record had when the
 * check ran (the kept copy included) and the record's figures then (date, accounts, places, amounts; null = the
 * record could not be read into the books). The fix compares both again under the lock and stops on any change.
 */
export type Finding = { ref: string; date?: string; text: string; amountPaise?: bigint; fix?: FixKind; journalId?: number; journalIds?: number[]; sourceType?: string; sourceId?: number; liveIds?: number[]; recordSig?: string | null };
/** What a person may press to put a finding right (owner only; each one by reversal, never by editing). */
export type FixKind = "reverse-entry" | "reverse-and-repost" | "remove-draft" | "post-now" | "counter";

export type Check = {
  key: string;
  title: string; // plain words
  ok: boolean;
  findings: Finding[];
  note?: string; // what it means / what to do
};

export type IntegrityInput = {
  today: string; // YYYY-MM-DD, India
  entries: EntryRow[];
  mirrors: MirrorProblem[];
  drafts: DraftRow[];
  counters: CounterRow[];
  totals: AccountTotal[];
  waiting: WaitingRow[];
  /** From the existing record-by-record comparison (sync-status.ts): entries whose record changed or was cancelled. */
  stale?: Array<{ journalNo: string; sourceType: string; sourceId: number; changed: boolean; journalIds?: number[]; confirmed?: boolean }>;
  /** Records the books cannot take yet (no bank or cash account, account not mapped ...), with the reason. */
  problems?: string[];
  /** Income tax payments that do not say where they were paid from (part C), with a matching Owner money entry if any. */
  taxUnrecorded?: Array<{ id: number; paidOn: string; amountPaise: bigint; ownerMoneyEntry: string | null }>;
  /** Posted entries whose number is not "<prefix>-<its year>-NNNNNN" (review D16b): another year's label, or not the app's form. */
  badNumbers?: Array<{ id: number; journalNo: string; yearLabel: string; why: "year" | "format" }>;
  /**
   * Stock records against the books, sorted by kind of problem (review D16c, 16 Dec 2026; from stock-tieout.ts):
   *  unposted: stock moved, nothing in the books, and the record is not waiting to be posted;
   *  booksOnly: the books carry stock value with no stock movement (opening stock counted apart in openingCount);
   *  value: both exist with different amounts; cancelled: the stock movements cancel out but the books still carry it;
   *  division: same amount, different divisions; duplicates: one source line moved twice in the same direction.
   */
  stock?: {
    unposted: Array<{ kind: string; id: number; stockPaise: bigint }>;
    booksOnly: Array<{ kind: string; id: number; booksPaise: bigint }>;
    openingCount: number;
    value: Array<{ kind: string; id: number; stockPaise: bigint; booksPaise: bigint }>;
    cancelled: Array<{ kind: string; id: number; booksPaise: bigint }>;
    division: Array<{ kind: string; id: number; text: string }>;
    duplicates: Array<{ kind: string; id: number; line: number; times: number }>;
  };
};

export type IntegrityReport = {
  checks: Check[];
  allOk: boolean;
  empty: boolean; // nothing in the books yet
  trialBalance: { debit: bigint; credit: bigint };
  balanceSheet: { assets: bigint; liabilitiesCapitalProfit: bigint; difference: bigint };
};

const rupees = (p: bigint) => {
  const neg = p < 0n;
  const a = neg ? -p : p;
  return `${neg ? "−" : ""}₹${(a / 100n).toLocaleString("en-IN")}.${(a % 100n).toString().padStart(2, "0")}`;
};

/** Whole days from date a to date b (YYYY-MM-DD), b later is positive. Pure; no time zone involved. */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) - Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10))) / 86_400_000);
}

const isRecord = (t: string | null): t is string => t !== null && !(NOT_A_RECORD as readonly string[]).includes(t);
/** A sourced entry is put right by reversing it and posting the record again; a hand-made one is only reversed. */
const fixFor = (e: EntryRow): FixKind => (isRecord(e.sourceType) && e.sourceType !== "AUDITOR_ADJUSTMENT" ? "reverse-and-repost" : "reverse-entry");
const live = (e: EntryRow) => !e.reversed && e.sourceType !== "JOURNAL_REVERSAL";

/**
 * Balance sheet from account totals, by the standard code's first digit (1 assets, 2 liabilities, 3 capital, anything
 * else is profit or loss). The same rule as reports/profit-levels.ts balanceSheet(), restated here on purpose so this
 * check is independent of the report it checks.
 */
export function balanceSheetDifference(totals: AccountTotal[]): IntegrityReport["balanceSheet"] {
  let assets = 0n, others = 0n;
  for (const t of totals) {
    const net = t.debit - t.credit;
    if (t.accountCode.startsWith("1")) assets += net;
    else others += -net; // liabilities, capital and profit are credit-natured
  }
  return { assets, liabilitiesCapitalProfit: others, difference: assets - others };
}

export function checkBooks(input: IntegrityInput): IntegrityReport {
  const checks: Check[] = [];
  const entry = (e: EntryRow) => `${e.journalNo}${e.sourceType ? ` (${e.sourceType.toLowerCase().replace(/_/g, " ")}${e.sourceId ? ` ${e.sourceId}` : ""})` : " (made by hand)"}`;
  const base = (e: EntryRow) => ({ ref: e.journalNo, date: e.entryDate, journalId: e.id, sourceType: e.sourceType ?? undefined, sourceId: e.sourceId ?? undefined });

  /*
   * 1. Each LIVE entry balances, with at least two good lines.
   * Change (16 Dec 2026, tracker 1.61 part B): only live entries are judged here. Before: a reversed entry stayed on
   * the list for ever, because posted entries can never change; once reversed, it and its mirror cancel out (the
   * mirror check proves the reversal is exact, and the trial balance check covers the total).
   */
  const unbalanced = input.entries.filter((e) => live(e) && (e.debitPaise !== e.creditPaise || e.lines < 2));
  checks.push({
    key: "balanced", title: "Every entry balances (debits = credits)", ok: unbalanced.length === 0,
    findings: unbalanced.map((e) => ({ ...base(e), text: e.lines < 2 ? `${entry(e)} has ${e.lines} line(s)` : `${entry(e)}: debits ${rupees(e.debitPaise)}, credits ${rupees(e.creditPaise)}`, amountPaise: e.debitPaise - e.creditPaise, fix: e.debitPaise !== 0n || e.creditPaise !== 0n ? fixFor(e) : undefined })),
    note: "An entry that does not balance makes the trial balance and the balance sheet wrong. An entry with no amounts changes no figure: nothing to put right (posted entries are always kept).",
  });

  const badLines = input.entries.filter((e) => live(e) && e.badLines > 0);
  checks.push({
    key: "lines", title: "No line is negative, on both sides, or zero", ok: badLines.length === 0,
    findings: badLines.map((e) => ({ ...base(e), text: `${entry(e)}: ${e.badLines} line(s) not right`, fix: fixFor(e) })),
  });

  const closed = input.entries.filter((e) => e.closedAccountLines > 0 && live(e));
  checks.push({
    key: "accounts", title: "No live entry uses a heading account or a missing account", ok: closed.length === 0,
    findings: closed.map((e) => ({ ...base(e), text: `${entry(e)}: ${e.closedAccountLines} line(s) on a heading or missing account`, fix: fixFor(e) })),
    note: "Map the account first (Accounting > Account mapping), then reverse and post again.",
  });

  // 2. Dated inside its financial year and month.
  const outside = input.entries.filter((e) => live(e) && (
    e.monthMissing === true || e.yearStart === null || e.yearEnd === null || e.entryDate < e.yearStart || e.entryDate > e.yearEnd ||
    (e.periodStart !== null && e.periodEnd !== null && (e.entryDate < e.periodStart || e.entryDate > e.periodEnd))));
  checks.push({
    key: "dates", title: "Every entry is dated inside its financial year and month", ok: outside.length === 0,
    findings: outside.map((e) => ({ ...base(e), text: e.monthMissing ? `${entry(e)} dated ${e.entryDate} has no accounting month` : e.yearStart === null ? `${entry(e)} has no financial year` : `${entry(e)} dated ${e.entryDate}, outside its year ${e.yearStart} to ${e.yearEnd}${e.periodStart ? ` or month ${e.periodStart} to ${e.periodEnd}` : ""}`, fix: fixFor(e) })),
  });

  // 3. Reversals mirror their originals.
  checks.push({
    key: "mirrors", title: "Every reversal is the exact mirror of its entry", ok: input.mirrors.length === 0,
    findings: input.mirrors.map((m) => ({ ref: m.reversalNo, text: `${m.reversalNo} reverses ${m.originalNo} ${m.why === "date" ? "on an EARLIER date than the entry" : m.why === "not-posted" ? "but is not posted" : "with lines that are not the entry's lines turned round (account, place or amount differs)"}` })),
    note: "A reversal dated later than its entry is allowed (the Reverse screen allows it). Not put right automatically: read the two entries with your accountant first.",
  });

  // 4. One live entry per record.
  const byRecord = new Map<string, EntryRow[]>();
  for (const e of input.entries) {
    if (!live(e) || !isRecord(e.sourceType) || e.sourceId === null) continue;
    const k = `${e.sourceType}#${e.sourceId}`;
    byRecord.set(k, [...(byRecord.get(k) ?? []), e]);
  }
  /*
   * Change (16 Dec 2026, tracker 1.61 review D16-05B), Ravi Shanker Vidapalapati: which copy is kept. Before: the
   * oldest was kept and the later ones reversed, so a wrong first entry (₹5,000) could be kept and the right one
   * (₹7,000) reversed. Now: the copy that matches the record's current figures is kept and the others are offered
   * for reversal; if none or more than one matches (or the record cannot be read now), nothing is offered: a person
   * decides.
   */
  /*
   * Change (16 Dec 2026, tracker 1.61 review D16b), Ravi Shanker Vidapalapati: ONE finding per record (before: one
   * per extra copy), so the screen and the SQL count the same thing (records), also for three or more copies. The
   * finding names every copy to reverse (journalIds) and the one kept.
   */
  const dupes = [...byRecord.values()].filter((list) => list.length > 1);
  checks.push({
    key: "duplicates", title: "No record is in the books twice", ok: dupes.length === 0,
    findings: dupes.map((list) => {
      const sorted = [...list].sort((a, b) => a.id - b.id);
      const matching = sorted.filter((e) => e.matchesRecord === true);
      const nos = sorted.map((e) => e.journalNo).join(", ");
      if (matching.length !== 1) {
        return { ...base(sorted[0]), journalIds: sorted.map((e) => e.id), text: `${nos} are all live for the same record (${sorted.length} copies); ${matching.length === 0 ? "none matches" : "more than one matches"} the record's figures now: check by hand which to keep. Until then no button changes this record.` };
      }
      const extra = sorted.filter((e) => e !== matching[0]);
      return { ...base(extra[0]), journalIds: extra.map((e) => e.id), text: `${nos} are live for the same record: ${matching[0].journalNo} matches the record and is kept; ${extra.map((e) => e.journalNo).join(", ")} ${extra.length === 1 ? "is" : "are"} reversed`, amountPaise: extra.reduce((t, e) => t + e.debitPaise, 0n), fix: "reverse-entry" as FixKind };
    }),
  });

  // 5. Drafts left behind.
  /*
   * Change (16 Dec 2026, tracker 1.61 review D16-05A): only drafts the APP made (they carry a record type) and that
   * outlived the posting that made them count as left behind; a draft a person saved (a hand journal waiting for the
   * accountant) is never listed or removed. A draft in a month that is not open is listed but not removed. The age is
   * counted in minutes (1,440), the same as the live SQL. Before: every draft over 24 whole hours, hand ones included.
   */
  const leftDrafts = input.drafts.filter((d) => d.system && d.ageMinutes >= DRAFT_MINUTES);
  checks.push({
    key: "drafts", title: "No unfinished system draft is left behind", ok: leftDrafts.length === 0,
    findings: leftDrafts.map((d) => ({ ref: d.draftNo, date: d.entryDate, journalId: d.id, text: `Unfinished system draft "${d.description}" dated ${d.entryDate}, left ${Math.floor(d.ageMinutes / 1440)} day(s) ago${d.periodOpen ? "" : " (its month is not open: left alone)"}`, fix: d.periodOpen ? "remove-draft" as FixKind : undefined })),
    note: "A draft was never in the books; removing it changes no figure. Drafts saved by people are never listed here.",
  });

  // 6. Journal counter.
  /*
   * Change (16 Dec 2026, tracker 1.61 review D16b "journal sequence validation is incomplete"), Ravi Shanker
   * Vidapalapati: also a counter AHEAD of the highest number used (numbers were taken but no posted entry has them: an
   * entry is gone from the end; numbers are taken and posted in one transaction, so this should never happen), and
   * (check "numbers") a posted entry numbered for another year or not in the app's form. A number used twice is
   * refused by the database itself (unique per company). Gaps count only numbers carrying the entry's own year.
   */
  // Review D16c: a year with posted entries but no counter row is reported on its own (no renumbering, no fix).
  const noCounter = input.counters.filter((c) => c.noCounter);
  const behind = input.counters.filter((c) => !c.noCounter && c.counter < c.highest);
  const ahead = input.counters.filter((c) => !c.noCounter && c.counter > c.highest);
  const gaps = input.counters.filter((c) => (c.missing ?? []).length > 0);
  checks.push({
    key: "counter", title: "Journal numbers continue from the highest used, with none missing", ok: behind.length === 0 && gaps.length === 0 && ahead.length === 0 && noCounter.length === 0,
    findings: [
      ...noCounter.map((c) => ({ ref: `${c.yearLabel} no counter`, text: `Year ${c.yearLabel} has posted entries (highest number ${c.highest}) but no number counter: posting would start it again at 1 and the next entry of that year would be refused (its number is taken). Check with your accountant; nothing is renumbered.` })),
      ...ahead.map((c) => ({ ref: `${c.yearLabel} ahead`, text: `Year ${c.yearLabel}: counter at ${c.counter} but the highest posted number is ${c.highest}: number(s) ${c.highest + 1} to ${c.counter} were taken and no posted entry has them` })),
      ...behind.map((c) => ({ ref: c.yearLabel, text: `Year ${c.yearLabel}: counter at ${c.counter}, highest number used ${c.highest}; the next entry would be refused`, fix: "counter" as FixKind })),
      // Review D16-06 (16 Dec 2026): numbers are taken and posted in one transaction, so a gap means an entry is gone.
      ...gaps.map((c) => ({ ref: `${c.yearLabel} gaps`, text: `Year ${c.yearLabel}: ${c.missing!.length} number(s) missing between 1 and ${c.highest}: ${c.missing!.slice(0, 20).join(", ")}${c.missing!.length > 20 ? " …" : ""}` })),
    ],
  });

  const badNos = input.badNumbers ?? [];
  checks.push({
    key: "numbers", title: "Every posted entry is numbered for its own year, in the app's form", ok: badNos.length === 0,
    findings: badNos.map((b) => ({ ref: b.journalNo, journalId: b.id, text: b.why === "year" ? `${b.journalNo} is in year ${b.yearLabel} but numbered for another year` : `${b.journalNo} (year ${b.yearLabel}) is not numbered the app's way (<letters>-<year>-6 digits): entered by hand or brought in` })),
    note: "Reported only: a posted entry's number cannot be changed. Check with your accountant.",
  });

  /*
   * Change (16 Dec 2026, tracker 1.61 review D16c), Ravi Shanker Vidapalapati: stock against the books in six separate
   * checks. Before (D16b): one check listed only different amounts, so stock moved but never booked, value booked
   * with no stock, cancelled stock still in the books, wrong divisions and duplicate movements could all sit behind a
   * green tick. Opening stock in the books with no movement is expected and only counted. Report only, no buttons.
   */
  const st = input.stock;
  const rec = (k: string, id: number) => ({ ref: `${k}#${id}`, sourceType: k, sourceId: id });
  checks.push({
    key: "stock_unposted", title: "Every stock movement is in the books", ok: (st?.unposted.length ?? 0) === 0,
    findings: (st?.unposted ?? []).map((d) => ({ ...rec(d.kind, d.id), text: `${d.kind} ${d.id}: stock moved worth ${rupees(d.stockPaise)} but nothing is in the books, and it is not waiting to be posted`, amountPaise: d.stockPaise })),
    note: "Records still waiting to be posted are under \"waiting\", not here.",
  });
  checks.push({
    key: "stock_books_only", title: "No stock value is in the books without a stock movement (opening stock apart)", ok: (st?.booksOnly.length ?? 0) === 0,
    findings: (st?.booksOnly ?? []).map((d) => ({ ...rec(d.kind, d.id), text: `${d.kind} ${d.id}: the Inventory account carries ${rupees(d.booksPaise)} with no stock movement`, amountPaise: d.booksPaise })),
    note: st && st.openingCount > 0 ? `${st.openingCount} opening stock entr${st.openingCount === 1 ? "y is" : "ies are"} in the books without movements, as expected.` : undefined,
  });
  checks.push({
    key: "stock_value", title: "Stock records and the Inventory account agree on each record's value", ok: (st?.value.length ?? 0) === 0,
    findings: (st?.value ?? []).map((d) => ({ ...rec(d.kind, d.id), text: `${d.kind} ${d.id}: stock records ${rupees(d.stockPaise)}, books ${rupees(d.booksPaise)}`, amountPaise: d.stockPaise - d.booksPaise })),
  });
  checks.push({
    key: "stock_cancelled", title: "Stock cancelled in the records is out of the books too", ok: (st?.cancelled.length ?? 0) === 0,
    findings: (st?.cancelled ?? []).map((d) => ({ ...rec(d.kind, d.id), text: `${d.kind} ${d.id}: its stock movements cancel out, but the books still carry ${rupees(d.booksPaise)}`, amountPaise: d.booksPaise })),
  });
  checks.push({
    key: "stock_division", title: "Stock value is in the same division in the records and the books", ok: (st?.division.length ?? 0) === 0,
    findings: (st?.division ?? []).map((d) => ({ ...rec(d.kind, d.id), text: `${d.kind} ${d.id}: ${d.text}` })),
    note: "A wrong division does not change the total but moves profit between divisions.",
  });
  checks.push({
    key: "stock_duplicates", title: "No stock line is moved twice", ok: (st?.duplicates.length ?? 0) === 0,
    findings: (st?.duplicates ?? []).map((d) => ({ ...rec(d.kind, d.id), text: `${d.kind} ${d.id}, line ${d.line}: moved ${d.times} times in the same direction` })),
  });

  // 7. Waiting and reversed-by-hand records.
  const late = input.waiting.filter((w) => !w.reversedByHand && daysBetween(w.entryDate, input.today) > WAIT_DAYS);
  checks.push({
    /*
     * Review D16-06 (16 Dec 2026), decided: the days are counted from the record's own date, because the books for
     * that date are incomplete until it is posted; a record entered late for an older date is therefore shown at
     * once. Title says so.
     */
    key: "waiting", title: `No record dated more than ${WAIT_DAYS} days ago is still out of the books`, ok: late.length === 0,
    findings: late.map((w) => ({ ref: `${w.sourceType}#${w.sourceId}`, date: w.entryDate, sourceType: w.sourceType, sourceId: w.sourceId, text: `${w.description} (dated ${w.entryDate}, ${daysBetween(w.entryDate, input.today)} days)`, fix: "post-now" as FixKind })),
  });
  const byHand = input.waiting.filter((w) => w.reversedByHand);
  checks.push({
    key: "reversed", title: "No record was reversed by hand and left out of the books", ok: byHand.length === 0,
    findings: byHand.map((w) => ({ ref: `${w.sourceType}#${w.sourceId}`, date: w.entryDate, sourceType: w.sourceType, sourceId: w.sourceId, text: `${w.description}: its entry was reversed by hand and it was never posted again`, fix: "post-now" as FixKind })),
    note: "Post it again if the record is right; cancel the record instead if it should not be in the books.",
  });

  // 7b. Records changed or cancelled after posting, and records that cannot be posted (existing comparison).
  const stale = input.stale ?? [];
  const word = (t: string) => t.toLowerCase().replace(/_/g, " ");
  checks.push({
    key: "changed", title: "No record was changed after it was posted", ok: !stale.some((x) => x.changed),
    findings: stale.filter((x) => x.changed).map((x) => ({ ref: x.journalNo, sourceType: x.sourceType, sourceId: x.sourceId, journalIds: x.journalIds, text: `${x.journalNo}: the ${word(x.sourceType)} ${x.sourceId} now differs from its entry`, fix: "reverse-and-repost" as FixKind })),
  });
  checks.push({
    key: "cancelled", title: "No cancelled record is still in the books", ok: !stale.some((x) => !x.changed),
    findings: stale.filter((x) => !x.changed).map((x) => ({ ref: x.journalNo, sourceType: x.sourceType, sourceId: x.sourceId, journalIds: x.journalIds,
      text: `${x.journalNo}: the ${word(x.sourceType)} ${x.sourceId} was cancelled or no longer counts, but its entry is still live${x.confirmed === false ? " (not confirmed: some records cannot be read into the books right now, see \"Every record can be posted\"; check by hand)" : ""}`,
      // Review D16-05C: reversed only when the cancellation is confirmed.
      fix: x.confirmed === false ? undefined : "reverse-entry" as FixKind })),
  });
  const problems = input.problems ?? [];
  checks.push({
    key: "problems", title: "Every record can be posted", ok: problems.length === 0,
    findings: problems.map((p) => ({ ref: "Record", text: p })),
    note: "Usually a bank or cash account not chosen, or an account not mapped (Accounting > Account mapping).",
  });

  // 7c. Income tax payments say where they were paid from (tracker 1.61 part C; finding F1).
  const tax = input.taxUnrecorded ?? [];
  checks.push({
    key: "tax", title: "Every income tax payment says where it was paid from", ok: tax.length === 0,
    findings: tax.map((t) => ({ ref: `Tax payment ${t.id}`, date: t.paidOn, amountPaise: t.amountPaise,
      text: `Income tax ${rupees(t.amountPaise)} paid ${t.paidOn}: paid from not recorded${t.ownerMoneyEntry ? ` (Owner money ${t.ownerMoneyEntry} has the same date and amount: probably "Already entered in Owner money")` : ""}` })),
    note: "Choose \"Paid from\" on Tax > Tax paid. Paid from the business, it is then booked as the owner's drawings.",
  });

  // 8. Trial balance and balance sheet.
  let debit = 0n, credit = 0n;
  for (const t of input.totals) { debit += t.debit; credit += t.credit; }
  const sheet = balanceSheetDifference(input.totals);
  /*
   * Review D16-06 (16 Dec 2026): the balance sheet difference follows from the trial balance (every account is on
   * one side or the other), so on its own it proves nothing more. What can still be wrong is the GROUPING: reports
   * place an account by the first digit of its code (1 assets, 2 liabilities, 3 capital, 4 income, 5 and up
   * expenses); an account whose type in the chart says otherwise is shown in the wrong place.
   */
  const want: Record<string, string> = { "1": "ASSET", "2": "LIABILITY", "3": "EQUITY", "4": "REVENUE" };
  const misplaced = input.totals.filter((t) => t.accountType !== undefined && t.debit - t.credit !== 0n &&
    (t.accountType === null || t.accountType !== (want[t.accountCode[0]] ?? "EXPENSE")));
  checks.push({
    key: "trial", title: "The trial balance totals zero", ok: debit === credit,
    findings: debit === credit ? [] : [{ ref: "Trial balance", text: `Debits ${rupees(debit)}, credits ${rupees(credit)}: difference ${rupees(debit - credit)}`, amountPaise: debit - credit }],
  });
  checks.push({
    key: "types", title: "Every account with a balance is reported in the group its type says", ok: misplaced.length === 0,
    findings: misplaced.map((t) => ({ ref: t.accountCode, text: `Account ${t.accountCode}: ${t.accountType === null ? "not in the chart of accounts" : `its type is ${t.accountType!.toLowerCase()}, but its code puts it under ${({ ASSET: "assets", LIABILITY: "liabilities", EQUITY: "capital", REVENUE: "income", EXPENSE: "expenses" } as Record<string, string>)[want[t.accountCode[0]] ?? "EXPENSE"]}`} (balance ${rupees(t.debit - t.credit)})`, amountPaise: t.debit - t.credit })),
    note: "A misplaced account does not change the totals but puts money under the wrong heading (for example stock shown as an expense).",
  });
  checks.push({
    key: "sheet", title: "The balance sheet balances", ok: sheet.difference === 0n,
    findings: sheet.difference === 0n ? [] : [{ ref: "Balance sheet", text: `Assets ${rupees(sheet.assets)}; liabilities, capital and profit ${rupees(sheet.liabilitiesCapitalProfit)}: difference ${rupees(sheet.difference)}`, amountPaise: sheet.difference }],
  });

  /*
   * Change (16 Dec 2026, tracker 1.61 review D16b): a record held for a person stays held everywhere. A record with
   * more than one live entry is put right only under "duplicates" (and not at all when the right copy cannot be
   * told); a record whose cancellation is not confirmed is not touched. Before: the same record could still be
   * reversed or posted again by "changed", "cancelled", "accounts", "lines", "balanced", "dates" or the older
   * button. Now every other finding on such a record loses its button and says why.
   */
  const held = new Map<string, string>();
  for (const list of dupes) held.set(`${list[0].sourceType}#${list[0].sourceId}`, "it is in the books more than once: put right under \"No record is in the books twice\" first");
  for (const x of stale) if (x.confirmed === false) held.set(`${x.sourceType}#${x.sourceId}`, "its cancellation is not confirmed");
  for (const c of checks) {
    if (c.key === "duplicates") continue;
    for (const f of c.findings) {
      const why = f.fix && f.sourceType && f.sourceId ? held.get(`${f.sourceType}#${f.sourceId}`) : undefined;
      if (why) { f.fix = undefined; f.text += ` (held: ${why})`; }
    }
  }

  return {
    checks,
    allOk: checks.every((c) => c.ok),
    empty: input.entries.length === 0 && input.drafts.length === 0 && input.waiting.length === 0 && problems.length === 0 && tax.length === 0,
    trialBalance: { debit, credit },
    balanceSheet: sheet,
  };
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (16 Dec 2026, tracker 1.61 review D16d "Put right can correct records the owner never reviewed"): a short
 * stamp of exactly the findings a "Put right" button would act on (what, which entries, the record's figures). The
 * Health screen sends the stamp of what the owner saw; the server works it out again and changes nothing if it
 * differs, so a finding that appeared (or changed) after the screen was opened is never put right unseen.
 */
/*
 * Change (16 Dec 2026, tracker 1.70, review D16e "Put right confirmation still has some gaps"), Ravi Shanker
 * Vidapalapati: the stamp also covers the check it belongs to, each finding's date, its amount and its words (which
 * name the record and its figures), and the exact number of findings the button acts on. Before: only the reference,
 * the fix and the entry and record identities, so the same records with a different amount, date or draft detail
 * gave the same stamp, and a stamp from one check could be sent for another with the same records.
 */
export function findingsStamp(findings: Finding[], checkKey = ""): string {
  const text = checkKey + "\n" + findings.filter((f) => f.fix).map((f) => JSON.stringify([f.ref, f.fix, f.journalId ?? null, f.journalIds ?? null, f.liveIds ?? null, f.recordSig ?? null, f.sourceType ?? null, f.sourceId ?? null,
    f.date ?? null, f.amountPaise === undefined ? null : String(f.amountPaise), f.text])).sort().join("\n");
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ c, 2246822519) >>> 0;
  }
  return `${findings.filter((f) => f.fix).length}-${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}
