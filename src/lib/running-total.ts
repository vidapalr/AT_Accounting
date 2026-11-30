/**
 * Running totals without reassigning a variable during render: each item gets the total up to and including it.
 * Pure. Works for bigint (paise) and number.
 */
export function cumulative<T extends bigint | number>(values: readonly T[]): T[] {
  const out: T[] = [];
  values.forEach((v, i) => out.push((i === 0 ? v : ((out[i - 1] as bigint) + (v as bigint))) as T));
  return out;
}
