/**
 * How much advance a month's salary takes back by itself (owner, 4 Dec 2026). Pure, in paise.
 * The instalment when one was set (never more than is owed); with no instalment, the whole amount still owed.
 */
export function advanceToTakeBack(instalment: bigint, owed: bigint): bigint {
  if (owed <= 0n) return 0n;
  if (instalment > 0n) return instalment < owed ? instalment : owed;
  return owed;
}
