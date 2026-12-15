/**
 * Author: Ravi Shanker Vidapalapati
 * Created (15 Dec 2026, tracker 1.60, review 09 D9-01): the pure rule for accepting the record an approval request
 * was posted as (no database, so it is unit-tested and can be reused by a mobile app). The record must exist, be the
 * right kind, belong to the request's company, not be void, and add up to the approved amount. The database read is
 * in approval-record-check.ts.
 */

/** What the request expects: the kind of record and the approved amount in paise. */
export type Expected = { kind: string; businessId: number; amountPaise: bigint };
/** What was found in the books (null when nothing was found). */
export type FoundRecord = {
  type: string; // EXPENSE or SUPPLIER_PAYMENT
  id: number | null; // expense id (null for a supplier payment, which is a batch of rows)
  no: string | null; // expense number or supplier batch number
  businessId: number;
  amountPaise: bigint; // non-void rows only
  rows: number; // rows found (0 = missing)
  voidRows: number; // rows found but void
};

export const RECORD_TYPE: Record<string, string> = { EXPENSE: "EXPENSE", SHOP_SPENDING: "EXPENSE", SUPPLIER_PAYMENT: "SUPPLIER_PAYMENT" };

/** Rupees text ("1250.50") to paise; null when it is not exact money. Pure. */
export function decimalToPaise(text: string): bigint | null {
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!m) return null;
  const p = BigInt(m[2]) * 100n + BigInt((m[3] ?? "").padEnd(2, "0") || "0");
  return m[1] ? -p : p;
}

/**
 * Pure: the reason the found record cannot be accepted for this request, or null when it matches.
 * The words are shown on the Approvals page, so they are plain.
 */
export function recordProblem(expect: Expected, found: FoundRecord | null): string | null {
  const want = RECORD_TYPE[expect.kind];
  if (!want) return "This kind of request cannot be matched to a record.";
  if (!found) return "The saved record could not be found. Nothing was posted again.";
  const word = (t: string) => t.toLowerCase().replace(/_/g, " ");
  if (found.type !== want) return `The saved reference points to a different kind of record (${word(found.type)} instead of ${word(want)}).`;
  if (found.businessId !== expect.businessId) return "The saved record belongs to another company.";
  if (found.rows === 0) return `The saved record${found.no ? ` ${found.no}` : ""} is missing from the books. Nothing was posted again.`;
  if (found.voidRows > 0 && found.voidRows === found.rows) return `The saved record${found.no ? ` ${found.no}` : ""} was cancelled (void).`;
  if (found.voidRows > 0) return `Part of the saved record${found.no ? ` ${found.no}` : ""} was cancelled (void).`;
  if (found.amountPaise !== expect.amountPaise) return `The saved record${found.no ? ` ${found.no}` : ""} is for a different amount than was approved.`;
  return null;
}
