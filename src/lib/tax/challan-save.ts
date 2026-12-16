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
import "server-only";
import type { Pool, PoolConnection, RowDataPacket, ResultSetHeader } from "mysql2/promise";

import { claimRequiredOperation, formKey, recordOperation, ReferenceRequired, REOPEN_FORM } from "@/lib/operation-keys";
import { detectDocumentType, deletePrivateDocument, MAX_DOCUMENT_SIZE, savePrivateDocument, type AllowedDocumentType } from "@/lib/document-storage";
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
 * Created (16 Dec 2026, tracker 1.61 review D16b "failed tax receipt upload"): adds (or replaces) the receipt of a
 * tax payment that is already saved. Before: a receipt that failed to upload could not be added later (sending the
 * form again only said "already saved"). Now: "Upload receipt" on the payment's row, and a resent form, both come
 * here. It never touches the payment or its entry in the books. Every try is written to the history (uploaded,
 * replaced, or failed with the reason); a replaced receipt is kept as removed, not deleted. The file is stored first;
 * if the database step then fails, the stored file is removed again, so nothing is left half-done.
 * `save` is the storage step (passed in so the tests can make it fail).
 */
export type ReceiptResult = { outcome: "added" | "replaced"; documentId: number } | { outcome: "has-one" } | { outcome: "refused"; message: string };
export async function attachReceiptCore(
  pool: Pool, user: { id: number; legal_business_id: number },
  r: { challanId: number; bytes: Buffer; replace: boolean },
  save: (b: Buffer, m: AllowedDocumentType) => Promise<string> = savePrivateDocument,
): Promise<ReceiptResult> {
  const businessId = user.legal_business_id;
  const history = async (action: string, details: Record<string, unknown>) => {
    await pool.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, ?, 'TAX_CHALLAN', ?, ?)`,
      [businessId, user.id, action, r.challanId, JSON.stringify(details)]);
  };
  if (r.bytes.length === 0) return { outcome: "refused", message: "Choose the receipt file." };
  if (r.bytes.length > MAX_DOCUMENT_SIZE) return { outcome: "refused", message: "The file is larger than 5 MB." };
  const mime = detectDocumentType(r.bytes);
  if (!mime) return { outcome: "refused", message: "Upload a PDF, JPG or PNG file." };
  const [found] = await pool.execute<Row[]>(
    `SELECT id, tax_year, DATE_FORMAT(paid_on, '%Y-%m-%d') AS d, CAST(amount AS CHAR) AS amt FROM acct_tax_challans WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE'`,
    [businessId, r.challanId]);
  if (!found[0]) return { outcome: "refused", message: "That tax payment was not found (it may have been removed)." };
  let key: string;
  try {
    key = await save(r.bytes, mime);
  } catch (e) {
    console.error("Tax receipt could not be stored:", e);
    await history("TAX_RECEIPT_UPLOAD_FAILED", { reason: "storage", size: r.bytes.length });
    return { outcome: "refused", message: "The receipt could not be stored just now. The payment is saved; try \"Upload receipt\" again on its row." };
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [c] = await conn.execute<Row[]>(`SELECT id FROM acct_tax_challans WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE' FOR UPDATE`, [businessId, r.challanId]);
    if (!c[0]) throw new TaxSaveRefused("That tax payment was removed meanwhile; the receipt was not added.");
    const [old] = await conn.execute<Row[]>(
      `SELECT id FROM acct_tax_documents WHERE legal_business_id = ? AND challan_id = ? AND status = 'ACTIVE' ORDER BY id FOR UPDATE`, [businessId, r.challanId]);
    if (old.length > 0 && !r.replace) { await conn.rollback(); await deletePrivateDocument(key).catch(() => undefined); return { outcome: "has-one" }; }
    for (const o of old) await conn.execute(`UPDATE acct_tax_documents SET status = 'REMOVED' WHERE id = ? AND legal_business_id = ?`, [o.id, businessId]);
    const p = found[0];
    const [ins] = await conn.execute<ResultSetHeader>(
      `INSERT INTO acct_tax_documents (legal_business_id, tax_year, doc_kind, title, storage_key, mime_type, file_size, challan_id, uploaded_by)
       VALUES (?, ?, 'CHALLAN', ?, ?, ?, ?, ?, ?)`,
      [businessId, p.tax_year, `Challan ${p.d} Rs ${p.amt}`.slice(0, 150), key, mime, r.bytes.length, r.challanId, user.id]);
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, ?, 'TAX_CHALLAN', ?, ?)`,
      [businessId, user.id, old.length > 0 ? "TAX_RECEIPT_REPLACED" : "TAX_RECEIPT_UPLOADED", r.challanId, JSON.stringify({ documentId: ins.insertId, size: r.bytes.length, replaced: old.map((o) => Number(o.id)) })]);
    await conn.commit();
    return { outcome: old.length > 0 ? "replaced" : "added", documentId: ins.insertId };
  } catch (e) {
    await conn.rollback().catch(() => {});
    await deletePrivateDocument(key).catch(() => undefined);
    if (e instanceof TaxSaveRefused) return { outcome: "refused", message: e.message };
    await history("TAX_RECEIPT_UPLOAD_FAILED", { reason: "database", size: r.bytes.length }).catch(() => undefined);
    throw e;
  } finally {
    conn.release();
  }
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
