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
  // Added 15 Dec 2026 (tracker 1.60, review D10 follow-up): expense date; supplier payment methods and sources of
  // money. (The cash drawers of an expense's payments are in payments, since review D12.)
  date?: string | null;
  methods?: string[];
  sources?: string[];
  // Added 15 Dec 2026 (tracker 1.60, review D12): every payment row of the record, so amounts and the exact accounts
  // can be compared. Expense: its payment rows (oldest first, void included, marked). Supplier payment: the account
  // columns of each non-void row.
  payments?: Payment[];
  accounts?: Array<Record<string, string>>;
  // Added 15 Dec 2026 (tracker 1.60, review "original expense payment identity"): the payment row linked to the
  // reference as the one saved with the expense (null: no link, an older save; undefined: not read), and when the
  // expense was saved (seconds), to tell an older save's own payment from a later one.
  linkedPaymentId?: number | null;
  // Added 17 Dec 2026 (review D18): an expense's status (DRAFT, CONFIRMED, VOID) and the place it was booked to.
  status?: string;
  divisionId?: number | null;
  branchId?: number | null;
  level?: string | null;
  // The payment the save itself named on its reference (&payment=<id>), written in the same save: a number means a
  // link is EXPECTED (an expense saved from 15 Dec 2026 on); null means an older save, or none named.
  expectedPaymentId?: number | null;
  savedAt?: number | null;
};
export type Payment = {
  id: number; amountPaise: bigint; void: boolean; cash: number | null; bank: number | null; party: number | null;
  source: string; method: string; date?: string | null; reference?: string | null; savedAt?: number | null;
};

/** An older save's payment counts as saved with the expense when made 0 to this many seconds AFTER it. */
export const SAME_SAVE_SECONDS = 5;

/** The supplier payment fields that name an exact account (form field → payment row column). Review D12-02. */
export const SUPPLIER_ACCOUNT_FIELDS: Record<string, string> = {
  source_bank_account_id: "bank account",
  source_cash_account_id: "cash drawer",
  funding_party_id: "funding person",
  funding_agreement_id: "funding agreement",
  owner_account_id: "owner account",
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
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (15 Dec 2026, tracker 1.60, review D12-02): the exact accounts are compared. Before: only the kind of
     * source (business bank, cash, investor, owner) and the method, so HDFC approved but SBI used was accepted. Now:
     * every account the approval names (bank account, cash drawer, funding person, agreement, owner account) must be
     * the one on every saved row; one the approval left empty must be empty on the rows too. A field the approval
     * does not carry at all (older requests) is not compared.
     */
    for (const [field, word] of Object.entries(SUPPLIER_ACCOUNT_FIELDS)) {
      if (!(field in payload) || found.accounts === undefined) continue;
      // Read the way the payment form reads it (id()): a positive whole number, anything else counts as empty.
      const raw = String(payload[field] ?? "").trim();
      const want = /^[1-9]\d*$/.test(raw) ? String(Number(raw)) : "";
      if (found.accounts.some((a) => (a[field] ?? "") !== want)) return `The saved payment${ref} used a different ${word} than was approved.`;
    }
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
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (17 Dec 2026, tracker 1.70, review D18 "expense recovery can confirm the wrong saved expense"): also
     * draft or confirmed, and the place (group, division, branch). Before: a ₹700 expense entered as confirmed and
     * saved as a draft, or booked to another branch, still matched. A detail the request or form does not carry (older
     * approvals) is not compared.
     */
    const mode = String(payload.mode ?? "").trim();
    if (mode && found.status !== undefined && found.status !== mode) return `The saved expense${ref} is ${found.status.toLowerCase()}, not ${mode.toLowerCase()} as entered.`;
    const level = String(payload.allocation_level ?? "").trim();
    if (level && found.level !== undefined) {
      if (found.level !== level) return `The saved expense${ref} is booked to the ${String(found.level).toLowerCase()}, not the ${level.toLowerCase()}.`;
      const div = level === "GROUP" ? null : Number(payload.division_id);
      const br = level === "BRANCH" ? Number(payload.branch_id) : null;
      if ((found.divisionId ?? null) !== div || (found.branchId ?? null) !== br) return `The saved expense${ref} is booked to a different division or branch.`;
    }
    return expensePaymentProblem(payload, found, ref);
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
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (15 Dec 2026, tracker 1.60, review D12-01): the money actually paid is added up. Before: only the drawer
     * of each payment was compared, so ₹100 (or ₹500) paid against an approved ₹250 passed when the expense header
     * said ₹250. Now: the payments not cancelled must add up to exactly the approved amount (paise), and every one of
     * them must come from the approved drawer. Shop spending is always paid in full at once, so any other total is held.
     */
    const pays = found.payments;
    if (pays !== undefined) {
      const live = pays.filter((x) => !x.void);
      const drawer = Number(payload.drawer);
      if (live.length === 0 || live.some((x) => x.cash !== drawer)) return `The saved expense${ref} was not paid from the approved cash drawer.`;
      const paid = live.reduce((t, x) => t + x.amountPaise, 0n);
      if (paid !== found.amountPaise) return `The cash paid for the saved expense${ref} (${paid < found.amountPaise ? "less" : "more"}) does not match the approved amount.`;
    }
    return null;
  }
  return null;
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (15 Dec 2026, tracker 1.60, review D12-01): an expense approved together with a payment made at the time
 * ("paid now"): that payment must be there, not cancelled, and match. Payments recorded later (paying off the rest)
 * are allowed, but all payments together may not exceed the expense. An expense approved as unpaid is not compared.
 *
 * Change (15 Dec 2026, tracker 1.60, review "original expense payment identity"): which payment, and all of it.
 * Before: the OLDEST payment was taken as the original, so if the original was gone a later instalment of the same
 * amount stood in for it; and its method, payment date and reference were not compared (UPI approved, cheque saved
 * passed). Now: the payment linked to the reference (<reference>-payment, saved in the same transaction) is the
 * original; if it is gone the request is held, whatever else remains. For an older save with no link, the oldest
 * payment counts only if it was saved together with the expense (within SAME_SAVE_SECONDS); if that cannot be told,
 * the request is held to check by hand (never re-posted). The original must have the approved amount, method, payment
 * date (separate from the expense date), reference (when one was typed), source, bank account or drawer and funding
 * person. A detail an older approval does not carry is not compared. Pure.
 */
export function expensePaymentProblem(payload: Record<string, string>, found: FoundRecord, ref: string): string | null {
  const pays = found.payments;
  const source = String(payload.initial_payment_source ?? "UNPAID");
  if (pays === undefined || source === "UNPAID" || source === "") return null;
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (15 Dec 2026, tracker 1.60, review of 15 Dec 20:45): which payment is the original, strictly.
   * Before: no link row meant "older save", and the oldest payment counted if within 5 seconds either side of the
   * expense; without migration 135 even that timing was skipped; and a newer save whose link row was later removed was
   * treated as old. Now: (1) a save that named its payment (&payment=<id> on its reference) EXPECTS the link: the link
   * row must name the same payment and that payment must exist, otherwise held; (2) only an older save that named
   * nothing uses the oldest payment, and only if it was saved 0 to 5 seconds AFTER the expense (never before), with or
   * without migration 135; (3) anything that cannot be told for sure is held to check by hand, never re-posted.
   */
  let first: Payment | undefined;
  if (typeof found.expectedPaymentId === "number") {
    if (found.linkedPaymentId !== found.expectedPaymentId) return `The link to the payment saved with the expense${ref} is missing or changed; please check it by hand.`;
    first = pays.find((x) => x.id === found.expectedPaymentId);
    if (!first) return `The payment saved with the expense${ref} is missing (a later payment does not count for it).`;
  } else if (typeof found.linkedPaymentId === "number") {
    // A link row without the reference naming it (should not happen): trust neither on its own.
    return `The link to the payment saved with the expense${ref} does not match its reference; please check it by hand.`;
  } else {
    first = [...pays].sort((a, b) => a.id - b.id)[0];
    if (!first) return `The payment approved with the expense${ref} is missing.`;
    const t = first.savedAt, e = found.savedAt;
    if (typeof t !== "number" || typeof e !== "number" || t - e < 0 || t - e > SAME_SAVE_SECONDS) {
      return `Cannot tell which payment was saved with the expense${ref}; please check it by hand.`;
    }
  }
  if (first.void) return `The payment approved with the expense${ref} was cancelled.`;
  const want = decimalToPaise(String(payload.initial_paid_amount ?? "")) ?? -1n;
  if (first.amountPaise !== want) return `The payment saved with the expense${ref} is for a different amount than was approved.`;
  if (first.source !== source) return `The payment saved with the expense${ref} came from a different source of money than was approved.`;
  const method = String(payload.initial_payment_method ?? "").trim();
  if (method && first.method !== method) return `The payment saved with the expense${ref} was made a different way than was approved.`;
  const date = String(payload.initial_payment_date ?? "").trim();
  if (date && first.date !== undefined && first.date !== date) return `The payment saved with the expense${ref} has a different payment date than was approved.`;
  const reference = String(payload.initial_payment_reference ?? "").trim();
  if (reference && first.reference !== undefined && String(first.reference ?? "").trim() !== reference) return `The payment saved with the expense${ref} has a different payment reference than was approved.`;
  const acct = /^(BANK|CASH):([1-9]\d*)$/.exec(String(payload.initial_payment_account ?? ""));
  if (acct && (acct[1] === "BANK" ? first.bank : first.cash) !== Number(acct[2])) return `The payment saved with the expense${ref} used a different ${acct[1] === "BANK" ? "bank account" : "cash drawer"} than was approved.`;
  if (/^[1-9]\d*$/.test(String(payload.initial_funding_party_id ?? "").trim()) && first.party !== Number(payload.initial_funding_party_id)) return `The payment saved with the expense${ref} names a different funding person than was approved.`;
  const paid = pays.filter((x) => !x.void).reduce((t, x) => t + x.amountPaise, 0n);
  if (paid > found.amountPaise) return `More has been paid for the saved expense${ref} than the expense itself.`;
  return null;
}
