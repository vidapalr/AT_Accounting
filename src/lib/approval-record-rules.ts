/**
 * Author: Ravi Shanker Vidapalapati
 * Created (15 Dec 2026, tracker 1.60, review 09 D9-01): the pure rule for accepting the record an approval request
 * was posted as (no database, so it is unit-tested and can be reused by a mobile app). The record must exist, be the
 * right kind, belong to the request's company, not be void, and add up to the approved amount. The database read is
 * in approval-record-check.ts.
 *
 * Change (15 Dec 2026, tracker 1.60, review D10-03): the record must also be the SAME payment or expense that was
 * approved, not just one of the same amount. Before: a supplier batch to Supplier B for the same ₹50,000 as an approved
 * payment to Supplier A was accepted if the reference pointed at it. Now: a supplier payment must be to the approved
 * supplier, on the approved date, and (when bills were chosen by hand) over exactly those bills and parts; an expense
 * must have the approved category, payee and description (shop spending: its kind's category and note).
 */
import { SPENDING_KINDS } from "./shop-spending-kinds.ts";

/** What the request expects: the kind of record and the approved amount in paise. */
export type Expected = { kind: string; businessId: number; amountPaise: bigint; payload?: Record<string, string> };
/** What was found in the books (null when nothing was found). */
export type FoundRecord = {
  type: string; // EXPENSE or SUPPLIER_PAYMENT
  id: number | null; // expense id (null for a supplier payment, which is a batch of rows)
  no: string | null; // expense number or supplier batch number
  businessId: number;
  amountPaise: bigint; // non-void rows only
  rows: number; // rows found (0 = missing)
  voidRows: number; // rows found but void
  // Identity (tracker 1.60, D10-03). Expense: category, description, payee. Supplier payment: suppliers of the bills
  // paid, the bills and parts (paise, non-void rows), payment dates.
  category?: string | null;
  description?: string | null;
  payee?: string | null;
  supplierIds?: number[];
  parts?: Record<string, bigint>;
  dates?: string[];
  // Added 15 Dec 2026 (tracker 1.60, review D10 follow-up): expense date and the cash drawers its payments came from;
  // supplier payment methods and sources of money.
  date?: string | null;
  cashAccountIds?: number[];
  methods?: string[];
  sources?: string[];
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
  // Since D10-03 the record is read only within the request's company, so one kept in another company is reported
  // as "not in this company's books" (rows 0) below; this line remains for a caller that passes another company.
  if (found.businessId !== expect.businessId) return "The saved record belongs to another company.";
  if (found.rows === 0) return `The saved record${found.no ? ` ${found.no}` : ""} is not in this company's books. Nothing was posted again.`;
  if (found.voidRows > 0 && found.voidRows === found.rows) return `The saved record${found.no ? ` ${found.no}` : ""} was cancelled (void).`;
  if (found.voidRows > 0) return `Part of the saved record${found.no ? ` ${found.no}` : ""} was cancelled (void).`;
  if (found.amountPaise !== expect.amountPaise) return `The saved record${found.no ? ` ${found.no}` : ""} is for a different amount than was approved.`;
  return expect.payload ? identityProblem(expect.kind, expect.payload, found) : null;
}

const same = (a: unknown, b: unknown) => String(a ?? "").trim() === String(b ?? "").trim();

/**
 * Pure: whether the found record is the one that was approved (same supplier and bills, or same expense details).
 * Only details the approval actually holds are compared; a detail the record does not carry is not guessed.
 */
export function identityProblem(kind: string, payload: Record<string, string>, found: FoundRecord): string | null {
  const ref = found.no ? ` ${found.no}` : "";
  if (kind === "SUPPLIER_PAYMENT") {
    const supplier = Number(payload.supplier_id);
    const suppliers = found.supplierIds ?? [];
    if (suppliers.length === 0 || suppliers.some((s) => s !== supplier)) return `The saved payment${ref} is to a different supplier than was approved.`;
    if (payload.payment_date && (found.dates ?? []).some((d) => d !== payload.payment_date)) return `The saved payment${ref} has a different date than was approved.`;
    if (payload.payment_method && (found.methods ?? []).some((m) => m !== payload.payment_method)) return `The saved payment${ref} was made a different way than was approved.`;
    if (payload.payment_source && (found.sources ?? []).some((m) => m !== payload.payment_source)) return `The saved payment${ref} came from a different source of money than was approved.`;
    const typed = Object.entries(payload).filter(([k, v]) => k.startsWith("part_") && String(v).trim() !== "");
    if (typed.length > 0) {
      const want: Record<string, bigint> = {};
      for (const [k, v] of typed) want[k.slice(5)] = decimalToPaise(String(v)) ?? -1n;
      const got = found.parts ?? {};
      const keys = new Set([...Object.keys(want), ...Object.keys(got)]);
      for (const k of keys) if (want[k] !== got[k]) return `The saved payment${ref} is spread over different bills than were approved.`;
    }
    return null;
  }
  if (kind === "EXPENSE") {
    if (!same(found.category, payload.category)) return `The saved expense${ref} has a different kind of cost than was approved.`;
    if (!same(found.payee, payload.payee_name)) return `The saved expense${ref} is to a different payee than was approved.`;
    if (!same(found.description, String(payload.description ?? "").slice(0, 500))) return `The saved expense${ref} has a different description than was approved.`;
    if (payload.expense_date && found.date !== undefined && found.date !== payload.expense_date) return `The saved expense${ref} has a different date than was approved.`;
    return null;
  }
  if (kind === "SHOP_SPENDING") {
    const k = SPENDING_KINDS[String(payload.kind ?? "")];
    if (!k || !same(found.category, k.category)) return `The saved expense${ref} has a different kind of cost than was approved.`;
    if (!same(found.payee, payload.payee)) return `The saved expense${ref} is to a different payee than was approved.`;
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (15 Dec 2026, tracker 1.60, review D10 follow-up): the whole note is compared. Before: only the first 60
     * letters of "<kind>: <note>", so two notes starting alike matched. Now: the saved description must be exactly
     * "<kind label>: <note> · Approved by <name>", where <note> is the approved note, shortened only as far as the
     * save shortens it (to 200 letters including the tag); <name> may differ (another owner may press "Post it now").
     * And the money must have come out of the approved cash drawer.
     */
    const desc = String(found.description ?? "");
    const head = `${k.label}: `;
    const at = desc.lastIndexOf(" · Approved by ");
    if (!desc.startsWith(head) || at < head.length) return `The saved expense${ref} has a different description than was approved.`;
    const savedNote = desc.slice(head.length, at);
    const tagLength = desc.length - at;
    const approved = String(payload.note ?? "");
    if (savedNote !== approved.slice(0, Math.max(0, 200 - tagLength))) return `The saved expense${ref} has a different description than was approved.`;
    const drawer = Number(payload.drawer);
    const cash = found.cashAccountIds;
    if (cash !== undefined && (cash.length === 0 || cash.some((c) => c !== drawer))) return `The saved expense${ref} was not paid from the approved cash drawer.`;
    return null;
  }
  return null;
}
