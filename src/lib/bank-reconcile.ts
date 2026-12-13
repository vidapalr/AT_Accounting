/**
 * Matching a bank account with its statement, line by line. Pure; money in paise (bigint).
 *
 * The book balance on a date = every entry on the bank's ledger account up to that date (the opening
 * balance is the first entry). Ticked balance = only the entries ticked as seen on the bank statement.
 * When everything is matched, the ticked balance equals the bank's own balance on that date.
 */

/** `fromFile`: matched from an uploaded statement file. It stays ticked (unticking it on the screen would not
 * change the saved match), so the screen shows it locked and the save counts it the same way (review D1-05). */
export type ReconLine = { id: number; date: string; text: string; moneyIn: bigint; moneyOut: bigint; ticked: boolean; fromFile?: boolean };

/** The most entries saved from one screen; more is refused with a message, never cut off (review 17). */
export const MAX_ON_SCREEN = 5000;

export type ReconView = {
  from: string; to: string;
  /** Book balance before `from` (what the account opened with for this check). */
  opening: bigint;
  /** Entries before `from` that are still not ticked (they belong to the opening but the bank has not shown them). */
  olderUnticked: ReconLine[];
  /** Entries from `from` to `to`, oldest first, with the running book balance. */
  lines: Array<ReconLine & { running: bigint }>;
  booksBalance: bigint;
  tickedBalance: bigint;
  untickedIn: bigint;
  untickedOut: bigint;
};

export function reconView(all: ReconLine[], from: string, to: string): ReconView {
  const sorted = [...all].filter((l) => l.date <= to).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
  let opening = 0n, ticked = 0n, untickedIn = 0n, untickedOut = 0n;
  const olderUnticked: ReconLine[] = [];
  const lines: ReconView["lines"] = [];
  for (const l of sorted) {
    const net = l.moneyIn - l.moneyOut;
    if (l.ticked) ticked += net;
    else { untickedIn += l.moneyIn; untickedOut += l.moneyOut; }
    if (l.date < from) {
      opening += net;
      if (!l.ticked) olderUnticked.push(l);
    }
  }
  let running = opening;
  for (const l of sorted) {
    if (l.date < from) continue;
    running += l.moneyIn - l.moneyOut;
    lines.push({ ...l, running });
  }
  return { from, to, opening, olderUnticked, lines, booksBalance: running, tickedBalance: ticked, untickedIn, untickedOut };
}

/** What is left to explain: the bank's balance minus the ticked balance (0 = fully matched). */
export function reconDifference(bankBalance: bigint, tickedBalance: bigint): bigint {
  return bankBalance - tickedBalance;
}

/**
 * Entries exist but not one is ticked: saving as matched needs the person to confirm "none of these are on
 * the statement yet" — even when they add up to 0 (a ₹10,000 deposit and a ₹10,000 withdrawal). An account
 * with no entries at all needs nothing. The screen and the save both use this rule.
 */
export function needsNoneSeenConfirm(entries: number, ticked: number): boolean {
  return entries > 0 && ticked === 0;
}

/**
 * Why "Matched with the bank" must be refused for the entries up to `to`, or null when it may be recorded
 * (review finding 01).
 * - "not-ready": the ticks or entries could not be read, so nothing may be called matched.
 * - "none-ticked": there are entries but not one is ticked, and the person has not confirmed that none of
 *   them is on the statement yet (typing 0 as the bank's balance must not "match" by itself).
 * - "different": the ticked entries do not add up to the bank's balance.
 */
export function finishProblem(ready: boolean, all: ReconLine[], to: string, bankBalance: bigint, noneSeenConfirmed = false): "not-ready" | "none-ticked" | "different" | null {
  if (!ready) return "not-ready";
  const upTo = all.filter((l) => l.date <= to);
  const ticked = upTo.filter((l) => l.ticked);
  if (needsNoneSeenConfirm(upTo.length, ticked.length) && !noneSeenConfirmed) return "none-ticked";
  const tickedBalance = ticked.reduce((t, l) => t + l.moneyIn - l.moneyOut, 0n);
  if (reconDifference(bankBalance, tickedBalance) !== 0n) return "different";
  return null;
}
