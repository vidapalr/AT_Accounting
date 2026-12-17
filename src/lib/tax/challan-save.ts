/**
 * Author: Ravi Shanker Vidapalapati
 * Created (16 Dec 2026, tracker 1.61, review D16-01 / D16-02): saving an income tax payment and recording where an
 * older one was paid from, as cores the Tax screen actions call and the database tests run directly (the review found
 * that testing only the dropdown value missed a refusal in the real save).
 *
 * Rules, all checked on the server inside one transaction that holds the company lock:
 *  - "Paid from" a business bank account or cash drawer: the account must be this company's, active and able to pay
 *    (the same list the screen shows). It is posted as the owner's drawings.
 *  - Business money matching an "Owner money taken out" entry (same date and amount, not linked to a tax payment) is
 *    refused unless the person confirms it is a separate payment: the same withdrawal must not be booked twice.
 *  - "Already entered in Owner money": the person names the entry; it must be this company's, money taken OUT, on the
 *    same date, for the same amount, and not linked to another tax payment (also a unique key, migration 138).
 *  - "My own money": nothing is posted.
 *  - New payments use the one-time form reference (migration 135), so a double click or a resent form saves once and
 *    the second press is told it is already saved; two separate entries of the same amount stay possible.
 *  - The payment, its reference and its history line are saved together; the receipt file is stored afterwards and
 *    its failure never turns a saved payment into an error.
 */
import { drawerCashOutProblem } from "@/lib/cash-deposit";
import "server-only";
import type { Pool, PoolConnection, RowDataPacket, ResultSetHeader } from "mysql2/promise";

import { claimRequiredOperation, formKey, recordOperation, ReferenceRequired, REOPEN_FORM } from "@/lib/operation-keys";
import { checkPrivateDocument, detectDocumentType, deletePrivateDocument, MAX_DOCUMENT_SIZE, newDocumentKey, savePrivateDocument, type AllowedDocumentType } from "@/lib/document-storage";
import { createHash } from "node:crypto";
import { isMissingColumn } from "@/lib/db-errors";
import { parsePaidFrom, isBusinessMoney, type PaidFrom } from "@/lib/tax/paid-from";
import { autoReverseForEdit } from "@/lib/ledger/reverse-in-tx";

type Row = RowDataPacket & Record<string, unknown>;
export class TaxSaveRefused extends Error {}
const rupees = (p: bigint) => `${p / 100n}.${(p % 100n).toString().padStart(2, "0")}`;

/** This company's accounts that can pay out (the same rule as payment-accounts.ts), read inside the transaction. */
async function canPayFrom(conn: PoolConnection, businessId: number, from: PaidFrom): Promise<boolean> {
  if (from.paidFrom === "BUSINESS_CASH") {
    const [r] = await conn.execute<Row[]>(`SELECT id FROM acct_cash_accounts WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE'`, [businessId, from.cashAccountId]);
    return r.length === 1;
  }
  if (from.paidFrom === "BUSINESS_BANK") {
    const [r] = await conn.execute<Row[]>(
      `SELECT id FROM acct_bank_accounts WHERE legal_business_id = ? AND id = ? AND ownership_type = 'BUSINESS' AND status = 'ACTIVE'
          AND verification_status = 'VERIFIED' AND can_send = 1`, [businessId, from.bankAccountId]);
    return r.length === 1;
  }
  return true; // own money / already in Owner money: no account
}

/**
 * Checks the choice for a payment of `amount` on `date` and returns the Owner money entry to link (or null).
 * Throws TaxSaveRefused with a plain message. `exceptChallanId`: the payment being corrected.
 */
async function checkChoice(conn: PoolConnection, businessId: number, from: PaidFrom, o: { date: string; amount: bigint; ownerMoneyId: number | null; separate: boolean; exceptChallanId: number | null }): Promise<number | null> {
  if (!(await canPayFrom(conn, businessId, from))) throw new TaxSaveRefused("That bank account or cash drawer is not available. Choose again.");
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (17 Dec 2026, tracker 1.70 part 2): income tax paid from a cash drawer is checked against the cash in it on
   * every day from the date paid to today (drawerCashOutProblem, under the company lock). When a payment is being
   * corrected and stays in the same drawer on a date not earlier than before, only the extra cash is checked (the
   * old amount is already in the drawer's movements). Before: not checked.
   */
  if (from.paidFrom === "BUSINESS_CASH") {
    let need = o.amount;
    if (o.exceptChallanId !== null) {
      const [old] = await conn.execute<Row[]>(`SELECT paid_from, cash_account_id, DATE_FORMAT(paid_on, '%Y-%m-%d') AS d, ROUND(amount * 100) AS paise, status FROM acct_tax_challans WHERE legal_business_id = ? AND id = ?`, [businessId, o.exceptChallanId]);
      const was = old[0];
      if (was && was.status === "ACTIVE" && was.paid_from === "BUSINESS_CASH" && Number(was.cash_account_id) === from.cashAccountId && o.date >= String(was.d)) need = o.amount - BigInt(String(was.paise));
    }
    if (need > 0n) {
      const problem = await drawerCashOutProblem(conn, { businessId, cashAccountId: from.cashAccountId, date: o.date, amountPaise: need });
      if (problem) throw new TaxSaveRefused(problem);
    }
  }
  if (isBusinessMoney(from) && !o.separate) {
    const [same] = await conn.execute<Row[]>(
      `SELECT o.entry_no FROM acct_owner_money o
        WHERE o.legal_business_id = ? AND o.direction = 'OUT' AND o.entry_date = ? AND o.amount = ?
          AND NOT EXISTS (SELECT 1 FROM acct_tax_challans c WHERE c.legal_business_id = o.legal_business_id AND c.owner_money_id = o.id AND c.status = 'ACTIVE')
        ORDER BY o.id LIMIT 1 LOCK IN SHARE MODE`, [businessId, o.date, rupees(o.amount)]).catch((e) => {
      if (isMissingColumn(e)) return conn.execute<Row[]>(`SELECT entry_no FROM acct_owner_money WHERE legal_business_id = ? AND direction = 'OUT' AND entry_date = ? AND amount = ? ORDER BY id LIMIT 1 LOCK IN SHARE MODE`, [businessId, o.date, rupees(o.amount)]);
      throw e;
    });
    if (same.length > 0) throw new TaxSaveRefused(`Owner money taken out ${String(same[0].entry_no)} is for the same amount on the same day. If that was this tax, choose "Already entered in Owner money". If it is a different payment, tick "This is a separate payment" and save again.`);
  }
  if (from.paidFrom !== "OWNER_MONEY_ENTRY") return null;
  /*
   * Change (16 Dec 2026, tracker 1.61 review D16b "Owner money selection restricted to 500"): when no entry was
   * picked, the database is searched for withdrawals of exactly this date and amount, over ALL dates (no list limit).
   * One found: it is linked. None: refused, saying so. Several: refused, asking which (the list shows them).
   * Before: only an entry picked from a list of the latest 500 could be linked.
   */
  if (!o.ownerMoneyId) {
    const found = await ownerMoneyMatches(conn, businessId, o.date, o.amount, true);
    if (found.choices.length === 0) throw new TaxSaveRefused(`No Owner money withdrawal of ₹${rupees(o.amount)} on ${o.date} was found (all dates were searched), or it is already linked to another tax payment. Check the date and amount, or choose where the tax was paid from.`);
    if (found.choices.length > 1) throw new TaxSaveRefused(`${found.choices.length}${found.more ? "+" : ""} Owner money withdrawals of ₹${rupees(o.amount)} on ${o.date} are not yet linked (${found.choices.slice(0, 5).map((c) => c.entryNo).join(", ")}). Choose which one in "which entry".`);
    o = { ...o, ownerMoneyId: found.choices[0].id };
  }
  const [om] = await conn.execute<Row[]>(
    `SELECT id, entry_no, direction, DATE_FORMAT(entry_date, '%Y-%m-%d') AS d, CAST(amount AS CHAR) AS amt FROM acct_owner_money
      WHERE legal_business_id = ? AND id = ? FOR UPDATE`, [businessId, o.ownerMoneyId]);
  const e = om[0];
  if (!e) throw new TaxSaveRefused("That Owner money entry was not found.");
  if (String(e.direction) !== "OUT") throw new TaxSaveRefused(`${String(e.entry_no)} is money put in, not taken out.`);
  if (String(e.d) !== o.date || String(e.amt) !== rupees(o.amount)) throw new TaxSaveRefused(`${String(e.entry_no)} is ₹${String(e.amt)} on ${String(e.d)}; this tax payment is ₹${rupees(o.amount)} on ${o.date}. They must be the same.`);
  const [linked] = await conn.execute<Row[]>(
    `SELECT id FROM acct_tax_challans WHERE legal_business_id = ? AND owner_money_id = ? AND status = 'ACTIVE' ${o.exceptChallanId ? "AND id <> ?" : ""} LIMIT 1`,
    o.exceptChallanId ? [businessId, o.ownerMoneyId, o.exceptChallanId] : [businessId, o.ownerMoneyId]);
  if (linked.length > 0) throw new TaxSaveRefused(`${String(e.entry_no)} is already linked to another tax payment.`);
  return o.ownerMoneyId;
}

export type ChallanInput = {
  year: number; kind: string; paidOn: string; amount: bigint; bsr: string | null; serial: string | null; note: string | null;
  paidFrom: string; ownerMoneyId: number | null; separate: boolean; submitToken: string;
};
export type SaveResult = { outcome: "saved"; id: number } | { outcome: "already"; id: number | null } | { outcome: "refused"; message: string };

export async function saveChallanCore(pool: Pool, user: { id: number; legal_business_id: number }, i: ChallanInput): Promise<SaveResult> {
  const from = parsePaidFrom(i.paidFrom);
  if (!from) return { outcome: "refused", message: "Choose where the tax was paid from." };
  const businessId = user.legal_business_id;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    // Change (16 Dec 2026, tracker 1.61 review D16b), Ravi Shanker Vidapalapati: the reference is REQUIRED. Before: a
    // missing or invalid one was treated as a fresh save, so the same payment sent twice was saved twice. Now:
    // refused, nothing saved, "reopen the form" (claimRequiredOperation). Two separate forms still both save.
    const key = formKey(i.submitToken);
    const used = await claimRequiredOperation(conn, businessId, key, user.id);
    if (used) { await conn.rollback(); return { outcome: "already", id: used.recordId }; }
    const ownerMoneyId = await checkChoice(conn, businessId, from, { date: i.paidOn, amount: i.amount, ownerMoneyId: i.ownerMoneyId, separate: i.separate, exceptChallanId: null });
    const cols = ["legal_business_id", "tax_year", "kind", "paid_on", "amount", "bsr_code", "challan_serial", "note", "created_by", "paid_from", "bank_account_id", "cash_account_id"];
    const vals: Array<string | number | null> = [businessId, i.year, i.kind, i.paidOn, rupees(i.amount), i.bsr, i.serial, i.note, user.id, from.paidFrom, from.bankAccountId, from.cashAccountId];
    if (ownerMoneyId !== null) { cols.push("owner_money_id"); vals.push(ownerMoneyId); }
    let ins: ResultSetHeader;
    try {
      [ins] = await conn.execute<ResultSetHeader>(`INSERT INTO acct_tax_challans (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`, vals);
    } catch (e) {
      if (isMissingColumn(e)) throw new TaxSaveRefused(ownerMoneyId !== null ? "Database file 138 has not been run yet, so a tax payment cannot be linked to Owner money." : "Database file 137 has not been run yet, so where the tax was paid from cannot be kept. Nothing was saved.");
      throw e;
    }
    await recordOperation(conn, businessId, key, { type: "TAX_CHALLAN", id: ins.insertId, link: null });
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'TAX_CHALLAN_ADDED', 'TAX_CHALLAN', ?, ?)`,
      [businessId, user.id, ins.insertId, JSON.stringify({ year: i.year, kind: i.kind, paidOn: i.paidOn, amount: rupees(i.amount), paidFrom: from.paidFrom, bankAccountId: from.bankAccountId, cashAccountId: from.cashAccountId, ownerMoneyId, separate: i.separate })]);
    await conn.commit();
    return { outcome: "saved", id: ins.insertId };
  } catch (e) {
    await conn.rollback().catch(() => {});
    if (e instanceof TaxSaveRefused) return { outcome: "refused", message: e.message };
    if (e instanceof ReferenceRequired) return { outcome: "refused", message: REOPEN_FORM };
    if ((e as { code?: string }).code === "ER_DUP_ENTRY") return { outcome: "refused", message: "That Owner money entry is already linked to another tax payment." };
    throw e;
  } finally {
    conn.release();
  }
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (16 Dec 2026, tracker 1.61 review D16b "failed tax receipt upload"); changed (16 Dec 2026, review D16c).
 * Adds (or replaces) the receipt of a tax payment that is already saved. It never touches the payment or its entry
 * in the books. "Upload receipt" on the payment's row, and a resent form, both come here.
 *
 * Before (D16b): the file was stored, then the database rows written; if the connection dropped after the database
 * had saved but before the app heard so, the app deleted the new file, so the saved receipt pointed to a missing
 * file. Refusals (wrong type, empty, too large) were not in the history.
 * Now, three noted steps:
 *  A. a document row is saved as UPLOADING with the file's key chosen in advance (history: started);
 *  B. the file is stored under that key;
 *  C. in one transaction the row becomes ACTIVE (and an earlier receipt REMOVED when replacing) (history: uploaded or
 *     replaced).
 * When a step's result is uncertain, a FRESH connection reads what was really saved: ACTIVE means done; anything
 * else leaves the row UPLOADING and the file in place (never deleted while the outcome is unknown);
 * recoverReceiptUploads finishes or clears such rows later. A file is deleted only when its row is certainly not
 * ACTIVE (FAILED, or never saved). Every refusal and failure is in the history.
 * `store` is the file storage (passed in so the tests can make it fail); `hook` lets the tests interrupt a step.
 */
export type ReceiptResult = { outcome: "added" | "replaced"; documentId: number } | { outcome: "has-one" } | { outcome: "refused"; message: string };
/** check: "ok" (whole file there), "missing", "different" (cut off or changed), "unknown" (storage not readable now). */
export type FileState = "ok" | "missing" | "different" | "unknown";
export type ReceiptStore = { save: (b: Buffer, m: AllowedDocumentType, key: string) => Promise<string>; check: (key: string, size: number, sha256: string) => Promise<FileState>; remove: (key: string) => Promise<void> };
export const realReceiptStore: ReceiptStore = {
  save: (b, m, key) => savePrivateDocument(b, m, key),
  check: (key, size, sha) => checkPrivateDocument(key, size, sha),
  remove: (key) => deletePrivateDocument(key),
};
type ReceiptHook = (step: "after-a" | "before-c-commit" | "after-c-commit") => void | Promise<void>;

async function receiptHistory(pool: Pool, businessId: number, userId: number, challanId: number, action: string, details: Record<string, unknown>) {
  await pool.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, ?, 'TAX_CHALLAN', ?, ?)`,
    [businessId, userId, action, challanId, JSON.stringify(details)]);
}

/** The saved state of one receipt row, read on a fresh connection; null when it cannot be read. */
async function receiptRowState(pool: Pool, businessId: number, key: string): Promise<{ id: number; status: string } | "none" | null> {
  try {
    const [r] = await pool.execute<Row[]>(`SELECT id, status FROM acct_tax_documents WHERE legal_business_id = ? AND storage_key = ?`, [businessId, key]);
    return r[0] ? { id: Number(r[0].id), status: String(r[0].status) } : "none";
  } catch { return null; }
}

export async function attachReceiptCore(
  pool: Pool, user: { id: number; legal_business_id: number },
  r: { challanId: number; bytes: Buffer; replace: boolean },
  store: ReceiptStore | ((b: Buffer, m: AllowedDocumentType) => Promise<string>) = realReceiptStore,
  hook?: ReceiptHook,
): Promise<ReceiptResult> {
  const st: ReceiptStore = typeof store === "function"
    ? { save: (b, m) => store(b, m), check: async () => "ok" as const, remove: async () => undefined } // older test form: save only
    : store;
  const businessId = user.legal_business_id;
  const refuse = async (message: string, reason: string, extra: Record<string, unknown> = {}): Promise<ReceiptResult> => {
    await receiptHistory(pool, businessId, user.id, r.challanId, "TAX_RECEIPT_UPLOAD_REFUSED", { reason, size: r.bytes.length, ...extra }).catch(() => undefined);
    return { outcome: "refused", message };
  };
  if (r.bytes.length === 0) return refuse("Choose the receipt file.", "empty");
  if (r.bytes.length > MAX_DOCUMENT_SIZE) return refuse("The file is larger than 5 MB.", "too-large");
  const mime = detectDocumentType(r.bytes);
  if (!mime) return refuse("Upload a PDF, JPG or PNG file.", "not-pdf-jpg-png");
  await recoverReceiptUploads(pool, businessId, user.id, { challanId: r.challanId, olderThanMinutes: 10, store: st });

  // A: note the upload (UPLOADING) with its key, under the payment's row lock.
  const key = newDocumentKey(mime);
  const sha = createHash("sha256").update(r.bytes).digest("hex"); // review D16d: the file's fingerprint, saved with its row
  let docId: number;
  {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [c] = await conn.execute<Row[]>(
        `SELECT id, tax_year, DATE_FORMAT(paid_on, '%Y-%m-%d') AS d, CAST(amount AS CHAR) AS amt FROM acct_tax_challans
          WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE' FOR UPDATE`, [businessId, r.challanId]);
      if (!c[0]) { await conn.rollback(); return refuse("That tax payment was not found (it may have been removed).", "payment-not-found"); }
      const [old] = await conn.execute<Row[]>(`SELECT id FROM acct_tax_documents WHERE legal_business_id = ? AND challan_id = ? AND status = 'ACTIVE'`, [businessId, r.challanId]);
      if (old.length > 0 && !r.replace) { await conn.rollback(); return { outcome: "has-one" }; }
      const [ins] = await conn.execute<ResultSetHeader>(
        `INSERT INTO acct_tax_documents (legal_business_id, tax_year, doc_kind, title, storage_key, mime_type, file_size, challan_id, uploaded_by, status, file_sha256)
         VALUES (?, ?, 'CHALLAN', ?, ?, ?, ?, ?, ?, 'UPLOADING', ?)`,
        [businessId, c[0].tax_year, `Challan ${c[0].d} Rs ${c[0].amt}`.slice(0, 150), key, mime, r.bytes.length, r.challanId, user.id, sha]);
      docId = ins.insertId;
      await conn.execute(
        `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'TAX_RECEIPT_UPLOAD_STARTED', 'TAX_CHALLAN', ?, ?)`,
        [businessId, user.id, r.challanId, JSON.stringify({ documentId: docId, key, size: r.bytes.length, replace: r.replace })]);
      await conn.commit();
    } catch (e) {
      await conn.rollback().catch(() => {});
      // 139 not run: the status list has no UPLOADING (MariaDB: "Data truncated for column 'status'", errno 1265).
      if ((e as { errno?: number }).errno === 1265 || /Data truncated for column 'status'/.test(String((e as Error).message))) {
        return refuse("Database file 139 has not been run yet, so a receipt cannot be added safely. Nothing was saved.", "needs-139");
      }
      if (isMissingColumn(e)) return refuse("Database file 140 has not been run yet, so a receipt cannot be added safely. Nothing was saved.", "needs-140");
      // Nothing is stored yet, so nothing can be lost; the history says it failed.
      await receiptHistory(pool, businessId, user.id, r.challanId, "TAX_RECEIPT_UPLOAD_FAILED", { reason: "database (step A)", size: r.bytes.length }).catch(() => undefined);
      throw e;
    } finally {
      conn.release();
    }
  }
  await hook?.("after-a");

  // B: store the file under the noted key.
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (16 Dec 2026, tracker 1.70, review D16e "temporary storage failure can still delete a receipt"):
   * Before: any problem after storing (the save threw, the check said "unknown", or marking the row FAILED changed
   * nothing or failed) ended in removing the file, so a receipt that was in fact stored (or that another attempt had
   * already made active) could be deleted.
   * Now, by what is actually known:
   *  - the whole file is there (size and fingerprint) -> go on to step C;
   *  - storage could not be read or the save stopped midway ("unknown") -> the row stays UPLOADING and the file is
   *    kept; recovery finishes or clears it later;
   *  - the file is certainly missing -> the row is marked FAILED (nothing to remove);
   *  - the file is cut off or changed -> the row is marked FAILED and only then the file part is removed;
   *  - marking FAILED changed no row (another attempt already finished or cleared it) or the database could not be
   *    reached -> nothing is removed and the upload is left for recovery.
   */
  let state: FileState;
  try {
    await st.save(r.bytes, mime, key);
    state = await st.check(key, r.bytes.length, sha);
  } catch (e) {
    console.error("Tax receipt storage did not answer:", e);
    state = "unknown";
  }
  if (state !== "ok") {
    let marked: number | null = null;
    if (state === "missing" || state === "different") {
      marked = await pool.execute<ResultSetHeader>(`UPDATE acct_tax_documents SET status = 'FAILED' WHERE legal_business_id = ? AND id = ? AND status = 'UPLOADING'`, [businessId, docId])
        .then(([u]) => u.affectedRows, () => null);
    }
    if (marked === 1) {
      if (state === "different") await st.remove(key).catch(() => undefined);
      await receiptHistory(pool, businessId, user.id, r.challanId, "TAX_RECEIPT_UPLOAD_FAILED", { reason: state === "missing" ? "file not stored" : "stored file cut off or changed", documentId: docId, size: r.bytes.length }).catch(() => undefined);
      return { outcome: "refused", message: "The receipt could not be stored just now. The payment is saved; try \"Upload receipt\" again on its row." };
    }
    await receiptHistory(pool, businessId, user.id, r.challanId, "TAX_RECEIPT_UPLOAD_UNCERTAIN", { documentId: docId, key, storage: state, marked: marked === null ? "not marked" : "already changed by another attempt" }).catch(() => undefined);
    return { outcome: "refused", message: "The receipt could not be confirmed just now. Nothing was deleted; it is checked and finished automatically on the next upload, or press \"Finish unfinished uploads\"." };
  }

  // C: make it the receipt (replacing the earlier one if asked), in one transaction.
  const finished = await activateReceipt(pool, businessId, user.id, r.challanId, docId, r.replace, hook);
  if (finished !== "unknown") {
    if (finished.outcome === "refused" || finished.outcome === "has-one") {
      // Not made active. Remove our file only when its row is CERTAINLY not active (FAILED or gone), read afresh.
      const seen = await receiptRowState(pool, businessId, key);
      if (seen === "none" || (seen !== null && seen.status === "FAILED")) await st.remove(key).catch(() => undefined);
    }
    return finished;
  }
  // The result of C is not known: read what was really saved on a fresh connection.
  const now = await receiptRowState(pool, businessId, key);
  if (now !== null && now !== "none" && now.status === "ACTIVE") return { outcome: r.replace ? "replaced" : "added", documentId: now.id };
  // Not ACTIVE, or cannot be read: keep the file and the UPLOADING row; recovery finishes or clears it later.
  await receiptHistory(pool, businessId, user.id, r.challanId, "TAX_RECEIPT_UPLOAD_UNCERTAIN", { documentId: docId, key, seen: now === null ? "unreadable" : now === "none" ? "none" : now.status }).catch(() => undefined);
  return { outcome: "refused", message: "The receipt was stored, but the app could not confirm it was saved. Nothing was deleted; it is finished automatically on the next upload, or press \"Finish unfinished uploads\"." };
}

/** Step C, also used by recovery. "unknown" when the commit's result was not confirmed. */
async function activateReceipt(pool: Pool, businessId: number, userId: number, challanId: number, docId: number, replace: boolean, hook?: ReceiptHook, recovered = false): Promise<ReceiptResult | "unknown"> {
  const conn = await pool.getConnection();
  let commitSent = false;
  try {
    await conn.beginTransaction();
    const [c] = await conn.execute<Row[]>(`SELECT id FROM acct_tax_challans WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE' FOR UPDATE`, [businessId, challanId]);
    const [row] = await conn.execute<Row[]>(`SELECT status FROM acct_tax_documents WHERE legal_business_id = ? AND id = ? FOR UPDATE`, [businessId, docId]);
    if (!c[0] || row[0]?.status !== "UPLOADING") {
      await conn.rollback();
      return { outcome: "refused", message: !c[0] ? "That tax payment was removed meanwhile; the receipt was not added." : "This upload was already finished or cleared." };
    }
    const [old] = await conn.execute<Row[]>(`SELECT id FROM acct_tax_documents WHERE legal_business_id = ? AND challan_id = ? AND status = 'ACTIVE' FOR UPDATE`, [businessId, challanId]);
    /*
     * Review D16d (16 Dec 2026): an older attempt never replaces a newer receipt. If the active receipt was started
     * AFTER this one (higher number), this one is cleared, whatever it asked. Before: recovery could make an older,
     * unfinished upload the receipt over a newer one that had succeeded.
     */
    if (old.some((o) => Number(o.id) > docId)) {
      await conn.execute(`UPDATE acct_tax_documents SET status = 'FAILED' WHERE legal_business_id = ? AND id = ?`, [businessId, docId]);
      await conn.execute(
        `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'TAX_RECEIPT_UPLOAD_CLEARED', 'TAX_CHALLAN', ?, ?)`,
        [businessId, userId, challanId, JSON.stringify({ documentId: docId, reason: "a newer receipt was added meanwhile", recovered })]);
      await conn.commit();
      return { outcome: "refused", message: "A newer receipt was added meanwhile; this older upload was not used." };
    }
    if (old.length > 0 && !replace) {
      await conn.execute(`UPDATE acct_tax_documents SET status = 'FAILED' WHERE legal_business_id = ? AND id = ?`, [businessId, docId]);
      await conn.commit();
      return { outcome: "has-one" };
    }
    for (const o of old) await conn.execute(`UPDATE acct_tax_documents SET status = 'REMOVED' WHERE id = ? AND legal_business_id = ?`, [o.id, businessId]);
    await conn.execute(`UPDATE acct_tax_documents SET status = 'ACTIVE' WHERE legal_business_id = ? AND id = ?`, [businessId, docId]);
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, ?, 'TAX_CHALLAN', ?, ?)`,
      [businessId, userId, old.length > 0 ? "TAX_RECEIPT_REPLACED" : "TAX_RECEIPT_UPLOADED", challanId, JSON.stringify({ documentId: docId, replaced: old.map((o) => Number(o.id)), recovered })]);
    await hook?.("before-c-commit");
    commitSent = true;
    await conn.commit();
    await hook?.("after-c-commit");
    return { outcome: old.length > 0 ? "replaced" : "added", documentId: docId };
  } catch (e) {
    await conn.rollback().catch(() => {});
    // Commit sent: its result is unknown. Not sent: not saved, but the row stays UPLOADING with its file either way,
    // and the caller reads the real state on a fresh connection; recovery finishes it later. Nothing is deleted here.
    if (!commitSent) console.error("Tax receipt could not be made active:", e);
    return "unknown";
  } finally {
    conn.release();
  }
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (16 Dec 2026, tracker 1.61 review D16c): the controlled recovery of receipt uploads left in the middle
 * (UPLOADING older than `olderThanMinutes`). For each, under the payment's lock: the file is there and the payment
 * is still active -> step C is finished (replacing the earlier receipt only if that upload asked to replace); the
 * file is missing, or the payment is gone -> the row is FAILED and any file part removed. Each one is in the history.
 */
export async function recoverReceiptUploads(pool: Pool, businessId: number, userId: number, o: { challanId?: number; olderThanMinutes: number; store?: ReceiptStore }): Promise<{ finished: number; cleared: number }> {
  const st = o.store ?? realReceiptStore;
  let rows: Row[];
  try {
    [rows] = await pool.execute<Row[]>(
      `SELECT d.id, d.challan_id, d.storage_key, d.file_size, d.file_sha256,
              (SELECT JSON_VALUE(a.details_json, '$.replace') FROM acct_audit_events a
                WHERE a.legal_business_id = d.legal_business_id AND a.action = 'TAX_RECEIPT_UPLOAD_STARTED' AND a.subject_id = d.challan_id
                  AND JSON_VALUE(a.details_json, '$.documentId') = d.id ORDER BY a.id DESC LIMIT 1) AS want_replace
         FROM acct_tax_documents d
        WHERE d.legal_business_id = ? AND d.status = 'UPLOADING' AND d.uploaded_at <= NOW() - INTERVAL ? MINUTE
          ${o.challanId ? "AND d.challan_id = ?" : ""} ORDER BY d.id`,
      o.challanId ? [businessId, o.olderThanMinutes, o.challanId] : [businessId, o.olderThanMinutes]);
  } catch (e) {
    if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") return { finished: 0, cleared: 0 };
    throw e;
  }
  let finished = 0, cleared = 0;
  for (const r of rows) {
    const id = Number(r.id), challanId = Number(r.challan_id), key = String(r.storage_key);
    /*
     * Review D16d (16 Dec 2026): the file must be whole (saved size and SHA-256 fingerprint) to be used. A storage that
     * cannot be read now ("unknown") leaves the upload as it is for a later run: never taken as "missing". A cut-off
     * or changed file ("different") or no file ("missing") clears the upload. Before: any file of that name counted,
     * and a read error counted as missing.
     */
    const state = await st.check(key, Number(r.file_size), r.file_sha256 === null ? "" : String(r.file_sha256));
    if (state === "unknown") continue;
    if (state === "ok") {
      const done = await activateReceipt(pool, businessId, userId, challanId, id, ["1", "true"].includes(String(r.want_replace)), undefined, true); // JSON true reads back as "1" (MariaDB)
      if (done !== "unknown" && (done.outcome === "added" || done.outcome === "replaced")) { finished += 1; continue; }
      if (done !== "unknown") {
        // Not used (a newer receipt, the payment removed, or already handled): remove its file only if it is FAILED now.
        const [f] = await pool.execute<Row[]>(`SELECT status FROM acct_tax_documents WHERE legal_business_id = ? AND id = ?`, [businessId, id]);
        if (f[0]?.status === "UPLOADING") {
          const [u] = await pool.execute<ResultSetHeader>(`UPDATE acct_tax_documents SET status = 'FAILED' WHERE legal_business_id = ? AND id = ? AND status = 'UPLOADING'`, [businessId, id]);
          if (u.affectedRows === 1) cleared += 1;
        } else if (f[0]?.status === "FAILED") cleared += 1;
        const [g] = await pool.execute<Row[]>(`SELECT status FROM acct_tax_documents WHERE legal_business_id = ? AND id = ?`, [businessId, id]);
        if (g[0]?.status === "FAILED") await st.remove(key).catch(() => undefined);
      }
      continue;
    }
    const [u] = await pool.execute<ResultSetHeader>(`UPDATE acct_tax_documents SET status = 'FAILED' WHERE legal_business_id = ? AND id = ? AND status = 'UPLOADING'`, [businessId, id]);
    if (u.affectedRows === 1) {
      cleared += 1;
      if (state === "different") await st.remove(key).catch(() => undefined);
      await receiptHistory(pool, businessId, userId, challanId, "TAX_RECEIPT_UPLOAD_CLEARED", { documentId: id, reason: state === "missing" ? "file missing" : "file cut off or changed" }).catch(() => undefined);
    }
  }
  return { finished, cleared };
}

/** Records where an OLDER payment (saved before "Paid from" existed) was paid from, with the same checks. */
export async function setPaidFromCore(pool: Pool, user: { id: number; legal_business_id: number }, i: { challanId: number; paidFrom: string; ownerMoneyId: number | null; separate: boolean }): Promise<{ outcome: "saved" | "already" } | { outcome: "refused"; message: string }> {
  const from = parsePaidFrom(i.paidFrom);
  if (!from) return { outcome: "refused", message: "Choose where the tax was paid from." };
  const businessId = user.legal_business_id;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    const [rows] = await conn.execute<Row[]>(
      `SELECT id, DATE_FORMAT(paid_on, '%Y-%m-%d') AS d, CAST(amount AS CHAR) AS amt, paid_from FROM acct_tax_challans
        WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE' FOR UPDATE`, [businessId, i.challanId]);
    const c = rows[0];
    if (!c || c.paid_from !== null) { await conn.rollback(); return { outcome: "already" }; }
    const [w, f = ""] = String(c.amt).split(".");
    const amount = BigInt(w) * 100n + BigInt((f + "00").slice(0, 2));
    const ownerMoneyId = await checkChoice(conn, businessId, from, { date: String(c.d), amount, ownerMoneyId: i.ownerMoneyId, separate: i.separate, exceptChallanId: i.challanId });
    const sets = ["paid_from = ?", "bank_account_id = ?", "cash_account_id = ?"];
    const vals: Array<string | number | null> = [from.paidFrom, from.bankAccountId, from.cashAccountId];
    if (ownerMoneyId !== null) { sets.push("owner_money_id = ?"); vals.push(ownerMoneyId); }
    try {
      await conn.execute(`UPDATE acct_tax_challans SET ${sets.join(", ")} WHERE legal_business_id = ? AND id = ? AND paid_from IS NULL`, [...vals, businessId, i.challanId]);
    } catch (e) {
      if (isMissingColumn(e)) throw new TaxSaveRefused(ownerMoneyId !== null ? "Database file 138 has not been run yet." : "Database file 137 has not been run yet.");
      throw e;
    }
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'TAX_CHALLAN_PAID_FROM_SET', 'TAX_CHALLAN', ?, ?)`,
      [businessId, user.id, i.challanId, JSON.stringify({ paidFrom: from.paidFrom, bankAccountId: from.bankAccountId, cashAccountId: from.cashAccountId, ownerMoneyId, separate: i.separate })]);
    await conn.commit();
    return { outcome: "saved" };
  } catch (e) {
    await conn.rollback().catch(() => {});
    if (e instanceof TaxSaveRefused) return { outcome: "refused", message: e.message };
    if ((e as { code?: string }).code === "ER_DUP_ENTRY") return { outcome: "refused", message: "That Owner money entry is already linked to another tax payment." };
    throw e;
  } finally {
    conn.release();
  }
}

/** Owner money taken out that a tax payment could be linked to (not linked yet), for the screen's list. */
/**
 * Author: Ravi Shanker Vidapalapati
 * Created (16 Dec 2026, tracker 1.61 review D16b): Owner money withdrawals of exactly this date and amount that are
 * not linked to a tax payment, searched in the database over all dates. At most `MATCH_LIMIT` are returned; `more`
 * says there were more (the screen says so). `lock`: read under the save's lock (newest data, rows locked).
 */
export const MATCH_LIMIT = 50;
export async function ownerMoneyMatches(q: Pick<PoolConnection, "execute">, businessId: number, date: string, amount: bigint, lock = false): Promise<{ choices: Array<{ id: number; entryNo: string; label: string }>; more: boolean }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || amount <= 0n) return { choices: [], more: false };
  const [rows] = await q.execute<Row[]>(
    `SELECT o.id, o.entry_no, DATE_FORMAT(o.entry_date, '%Y-%m-%d') AS d, CAST(o.amount AS CHAR) AS amt FROM acct_owner_money o
      WHERE o.legal_business_id = ? AND o.direction = 'OUT' AND o.entry_date = ? AND o.amount = ?
        AND NOT EXISTS (SELECT 1 FROM acct_tax_challans c WHERE c.legal_business_id = o.legal_business_id AND c.owner_money_id = o.id AND c.status = 'ACTIVE')
      ORDER BY o.id LIMIT ${MATCH_LIMIT + 1}${lock ? " FOR UPDATE" : ""}`, [businessId, date, rupees(amount)]);
  const choices = rows.slice(0, MATCH_LIMIT).map((r) => ({ id: Number(r.id), entryNo: String(r.entry_no), label: `${String(r.entry_no)}: ₹${Number(r.amt).toLocaleString("en-IN")} on ${String(r.d)}` }));
  return { choices, more: rows.length > MATCH_LIMIT };
}


/**
 * The other order (review D16-01): Owner money taken out is being entered after a business-paid tax payment of the
 * same date and amount. Returns that payment's description, or null. Missing table or column (089 / 137 not run): null.
 */
export async function businessTaxOnSameDay(conn: PoolConnection, businessId: number, date: string, amount: bigint): Promise<string | null> {
  try {
    const [r] = await conn.execute<Row[]>(
      // Review D16b (16 Dec 2026): a locking read, so it sees the newest saved tax payments whatever the transaction read before.
      `SELECT id, kind FROM acct_tax_challans WHERE legal_business_id = ? AND status = 'ACTIVE' AND paid_on = ? AND amount = ?
          AND paid_from IN ('BUSINESS_BANK', 'BUSINESS_CASH') ORDER BY id LIMIT 1 LOCK IN SHARE MODE`, [businessId, date, rupees(amount)]);
    return r[0] ? `income tax payment ${String(r[0].id)}` : null;
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === "ER_NO_SUCH_TABLE" || isMissingColumn(e)) return null;
    throw e;
  }
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Change (16 Dec 2026, tracker 1.61 review D16-03): removing a tax payment, moved here from the screen action so the
 * database tests run the real code (including the race with automatic posting). One transaction, company lock first
 * (the same lock automatic posting holds): mark it removed, reverse what is in the books, free its Owner money entry,
 * history line. If its entry is in a closed month nothing changes. A second press: "already".
 */
export async function cancelChallanCore(pool: Pool, user: { id: number; legal_business_id: number }, challanId: number, year: number): Promise<{ outcome: "cancelled" | "already" } | { outcome: "closed"; journalNo: string }> {
  const businessId = user.legal_business_id;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    const [r] = await conn.execute<ResultSetHeader>(`UPDATE acct_tax_challans SET status = 'CANCELLED' WHERE legal_business_id = ? AND id = ? AND status <> 'CANCELLED'`, [businessId, challanId]);
    if (r.affectedRows === 0) { await conn.rollback(); return { outcome: "already" }; }
    const undone = await autoReverseForEdit(conn, { businessId, userId: user.id, sourceType: "TAX_CHALLAN", sourceId: challanId, reason: `Cancelled: income tax payment ${challanId} removed` });
    if (!undone.ok) { await conn.rollback(); return { outcome: "closed", journalNo: undone.journalNo ?? "its month" }; }
    // Review D16-01: a removed payment frees its Owner money entry (kept in the history line).
    const [link] = await conn.execute<Row[]>(`SELECT owner_money_id FROM acct_tax_challans WHERE id = ? AND legal_business_id = ?`, [challanId, businessId])
      .catch((e) => { if (isMissingColumn(e)) return [[]] as unknown as [Row[]]; throw e; });
    const freed = link[0]?.owner_money_id ?? null;
    if (freed) await conn.execute(`UPDATE acct_tax_challans SET owner_money_id = NULL WHERE id = ? AND legal_business_id = ?`, [challanId, businessId]);
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'TAX_CHALLAN_CANCELLED', 'TAX_CHALLAN', ?, ?)`,
      [businessId, user.id, challanId, JSON.stringify({ year, reversed: undone.reversed, ownerMoneyIdFreed: freed })]);
    await conn.commit();
    return { outcome: "cancelled" };
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}

/** How many receipt uploads were left in the middle (2+ minutes ago), for the "Finish unfinished uploads" notice. */
export async function unfinishedReceiptUploads(pool: Pool, businessId: number): Promise<number> {
  try {
    const [r] = await pool.execute<Row[]>(`SELECT COUNT(*) AS n FROM acct_tax_documents WHERE legal_business_id = ? AND status = 'UPLOADING' AND uploaded_at <= NOW() - INTERVAL 2 MINUTE`, [businessId]);
    return Number(r[0]?.n ?? 0);
  } catch (e) {
    if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") return 0;
    throw e;
  }
}
