/** Pure helpers for the change log (no database), so they can be tested. */

/** The fields that differ between an old and a new version of a record, as { field: [old, new] }. */
export function changedFields(before: Record<string, unknown> | undefined, after: Record<string, unknown>): Record<string, [unknown, unknown]> {
  const out: Record<string, [unknown, unknown]> = {};
  for (const [k, v] of Object.entries(after)) {
    const old = before?.[k] ?? null;
    const norm = (x: unknown) => (x === null || x === undefined || x === "" ? null : String(x));
    if (norm(old) !== norm(v)) out[k] = [old ?? null, v ?? null];
  }
  return out;
}
