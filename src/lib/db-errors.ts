/** MySQL/MariaDB "table does not exist" (error 1146): the only error that may mean "migration not run yet". */
export function isMissingTable(error: unknown): boolean {
  const e = error as { code?: string; errno?: number } | null;
  return !!e && (e.code === "ER_NO_SUCH_TABLE" || e.errno === 1146);
}

/** "Unknown column" (error 1054): a column added by a migration that has not been run yet. */
export function isMissingColumn(error: unknown): boolean {
  const e = error as { code?: string; errno?: number } | null;
  return !!e && (e.code === "ER_BAD_FIELD_ERROR" || e.errno === 1054);
}

/** Duplicate value on a unique key (error 1062), e.g. two people given the same running number at once. */
export function isDuplicateKey(error: unknown): boolean {
  const e = error as { code?: string; errno?: number } | null;
  return !!e && (e.code === "ER_DUP_ENTRY" || e.errno === 1062);
}

/**
 * Reads something that an older database may not have yet. Only when the read fails because a migration has
 * not been run (missing table or column) is `fallback` used. Any other failure (lost connection, lock wait,
 * timeout) is passed on, so a money figure is never quietly left out or read as zero.
 */
export async function ifNotMigrated<T>(read: () => Promise<T>, fallback: () => T | Promise<T>, noted?: (gap: string) => void): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (isMissingTable(error) || isMissingColumn(error)) {
      noted?.(schemaGap(error));
      return await fallback();
    }
    throw error;
  }
}

/**
 * What a "missing table / column" error says is missing, e.g. "Unknown column 'p.batch_no' in 'field list'".
 * Shown on Accounting health, so an older database (migration not run) and an incomplete one can be told apart.
 */
export function schemaGap(error: unknown): string {
  const e = error as { sqlMessage?: string; message?: string } | null;
  return String(e?.sqlMessage ?? e?.message ?? "a table or column is missing").slice(0, 200);
}
