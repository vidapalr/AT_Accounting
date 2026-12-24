/**
 * Author: Ravi Shanker Vidapalapati
 * Created (22 Dec 2026, tracker 1.76): My money > Business and tax: what the business gives the owner in a tax year
 * and the owner's income tax for it. Reads only; the owner's Form 16 rows are this owner's own (owner_user_id).
 *
 * - Profit: the business's net profit in the tax year so far (the same profit report the Reports and Income tax pages
 *   use), less the investors' agreed shares for the same days (shareAllocation), projected to the year end the same
 *   way as the advance tax plan.
 * - Money between you and the business in the year: put in and taken out (Owner money entries, shop cash taken home),
 *   business costs you paid yourself, and "Salary from business" / "Drawings from business" entries in My money.
 * - Tax: personalTax over Form 16, your profit share (projected), other income in My money (rent, interest, other),
 *   TDS from the business's tax statement and the tax challans.
 * Every read stops on a failure (never taken as zero), except a table not created yet, which is said on screen.
 */
import "server-only";
import { privateHistory } from "@/lib/private-history";
import type { Pool, ResultSetHeader, RowDataPacket } from "mysql2/promise";

import { isMissingTable } from "@/lib/db-errors";
import { withOwnerLock } from "@/lib/my-money-start-data";
import { getProfitReport } from "@/lib/reports/report-data";
import { toPaise } from "@/lib/reports/money";
import { loadShares, shareAllocation } from "@/lib/investor-shares/data";
import { loadChallans, loadStatement, loadTaxSettings } from "@/lib/tax/data";
import { planInstalments, projectYearProfit } from "@/lib/tax/advance-tax";
import { taxYearRange } from "@/lib/tax/tax-year";
import { ownerShare, personalTax, sameCertificate, type Form16Figures } from "@/lib/my-money-tax";

type Row = RowDataPacket & Record<string, unknown>;
const p = (v: unknown) => toPaise(v == null ? "0" : String(v));

export type Form16Row = Form16Figures & { id: number; fileName: string | null; hasFile: boolean; readByAssistant: boolean };

export async function loadForm16s(db: Pool, businessId: number, ownerId: number, taxYear: number): Promise<Form16Row[] | "needs-150"> {
  try {
    const [rows] = await db.execute<Row[]>(
      // SELECT * so a company without database file 152 still reads (other_deductions then counts as none).
      `SELECT *, DATE_FORMAT(period_from, '%Y-%m-%d') AS pf, DATE_FORMAT(period_to, '%Y-%m-%d') AS pt
         FROM acct_personal_form16 WHERE legal_business_id = ? AND owner_user_id = ? AND tax_year = ? AND status = 'ACTIVE' ORDER BY id`,
      [businessId, ownerId, taxYear]);
    return rows.map((r) => ({
      id: Number(r.id), employerName: String(r.employer_name), employerTan: r.employer_tan ? String(r.employer_tan) : null,
      periodFrom: r.pf ? String(r.pf) : null, periodTo: r.pt ? String(r.pt) : null,
      grossSalary: p(r.gross_salary), exemptions: p(r.exemptions), standardDeduction: p(r.standard_deduction), otherDeductions: p(r.other_deductions), taxableSalary: p(r.taxable_salary), tds: p(r.tds),
      fileName: r.file_name ? String(r.file_name) : null, hasFile: Boolean(r.file_key), readByAssistant: Number(r.read_by_assistant) === 1,
    }));
  } catch (e) {
    if (isMissingTable(e)) return "needs-150";
    throw e;
  }
}

export type BusinessForOwner = {
  taxYear: number; from: string; upTo: string; started: boolean;
  netProfit: bigint; investorShares: bigint; yourShare: bigint; projectedShare: bigint; projectedPart: number;
  putIn: bigint; takenOut: bigint; costsYouPaid: bigint; salaryEntries: bigint; drawingEntries: bigint;
  /**
   * Your profit share so far less what the business records show you took out (owner money taken, shop cash taken
   * home). "Salary" and "Drawings" entries written in My money are not subtracted again: they are usually the same
   * money seen from your side. Negative = took more than the profit so far.
   */
  notTakenYet: bigint;
  otherIncome: bigint;
  legalForm: string;
  shareProblems: string[];
};

export async function loadBusinessForOwner(db: Pool, businessId: number, ownerId: number, taxYear: number, today: string): Promise<BusinessForOwner> {
  const { from, to } = taxYearRange(taxYear);
  const upTo = today < to ? today : to;
  const started = today >= from;
  let netProfit = 0n, investorShares = 0n;
  const shareProblems: string[] = [];
  if (started) {
    const group = (await getProfitReport(db, businessId, from, upTo)).find((s) => s.scope === "GROUP");
    netProfit = group?.figures.net ?? 0n;
    const shares = await loadShares(db, businessId);
    shareProblems.push(...shares.problems);
    if (shares.versions.length) {
      const alloc = await shareAllocation(db, businessId, shares.versions, from, upTo);
      investorShares = alloc.rows.reduce((t, r) => t + (r.share > 0n ? r.share : 0n), 0n);
    }
  }
  const yourShare = ownerShare(netProfit, investorShares);
  const projection = started ? projectYearProfit(yourShare, taxYear, upTo) : { projected: 0n, share: 0 };

  // Money between the owner and the business in the year (this owner's accounts, or not linked to an account).
  const mine = `(owner_account_id IS NULL OR owner_account_id IN (SELECT id FROM acct_owner_accounts WHERE legal_business_id = ? AND (owner_user_id = ? OR owner_user_id IS NULL)))`;
  const [om] = await db.execute<Row[]>(
    `SELECT CAST(COALESCE(SUM(CASE WHEN direction = 'IN' THEN amount END), 0) AS CHAR) AS put_in,
            CAST(COALESCE(SUM(CASE WHEN direction = 'OUT' THEN amount END), 0) AS CHAR) AS taken
       FROM acct_owner_money WHERE legal_business_id = ? AND entry_date BETWEEN ? AND ? AND ${mine}`,
    [businessId, from, upTo, businessId, ownerId]);
  const [home] = await db.execute<Row[]>(
    `SELECT CAST(COALESCE(SUM(c.taken_out), 0) AS CHAR) AS amt FROM acct_cash_closings c
      WHERE c.legal_business_id = ? AND c.taken_to = 'OWNER' AND c.taken_out > 0 AND c.closing_date BETWEEN ? AND ?
        AND (c.taken_owner_account_id IS NULL OR c.taken_owner_account_id IN (SELECT id FROM acct_owner_accounts WHERE legal_business_id = ? AND (owner_user_id = ? OR owner_user_id IS NULL)))`,
    [businessId, from, upTo, businessId, ownerId]);
  const [costs] = await db.execute<Row[]>(
    `SELECT CAST(COALESCE((SELECT SUM(amount) FROM acct_expense_payments WHERE legal_business_id = ? AND payment_source = 'OWNER_PERSONAL' AND status = 'RECORDED' AND payment_date BETWEEN ? AND ?), 0)
           + COALESCE((SELECT SUM(amount) FROM acct_purchase_payments WHERE legal_business_id = ? AND payment_source = 'OWNER_PERSONAL' AND status = 'VERIFIED' AND payment_date BETWEEN ? AND ?), 0) AS CHAR) AS amt`,
    [businessId, from, upTo, businessId, from, upTo]);

  // My money income entries in the year, by category (this owner's).
  let salaryEntries = 0n, drawingEntries = 0n, otherIncome = 0n;
  try {
    const [inc] = await db.execute<Row[]>(
      `SELECT category, CAST(SUM(amount) AS CHAR) AS amt FROM acct_personal_entries
        WHERE legal_business_id = ? AND owner_user_id = ? AND kind = 'INCOME' AND status = 'RECORDED' AND entry_date BETWEEN ? AND ?
        GROUP BY category`, [businessId, ownerId, from, upTo]);
    for (const r of inc) {
      const c = String(r.category ?? "");
      if (c === "Salary from business") salaryEntries += p(r.amt);
      else if (c === "Drawings from business") drawingEntries += p(r.amt);
      else if (c === "Rent received" || c === "Interest" || c === "Other income") otherIncome += p(r.amt);
      // Agriculture (exempt) and gifts are left out here; the accountant decides those.
    }
  } catch (e) {
    if (!isMissingTable(e)) throw e;
  }
  const putIn = p(om[0]?.put_in);
  const takenOut = p(om[0]?.taken) + p(home[0]?.amt);
  const [biz] = await db.execute<Row[]>(`SELECT legal_form FROM acct_legal_businesses WHERE id = ?`, [businessId]);
  return {
    taxYear, from, upTo, started, netProfit, investorShares, yourShare, projectedShare: projection.projected, projectedPart: projection.share,
    putIn, takenOut, costsYouPaid: p(costs[0]?.amt), salaryEntries, drawingEntries,
    notTakenYet: yourShare - takenOut,
    otherIncome, legalForm: String(biz[0]?.legal_form ?? "PROPRIETORSHIP"), shareProblems,
  };
}

/**
 * The owner's tax for the year: Form 16 + the projected profit share + other income, less TDS and challans.
 * The business's profit, its TDS and its tax challans are the owner's own only for a proprietorship (one PAN). For a
 * firm or company the business pays its own tax: its profit, TDS and challans are not added here (said on screen).
 */
export async function ownerTax(businessId: number, taxYear: number, today: string, b: BusinessForOwner, form16s: Form16Row[]) {
  const settings = await loadTaxSettings(businessId, taxYear);
  const proprietor = settings.legalForm === "PROPRIETORSHIP";
  const statement = proprietor ? await loadStatement(businessId, taxYear) : { tds: [], readAt: null };
  const challans = proprietor ? await loadChallans(businessId, taxYear) : [];
  const t = personalTax({
    taxYear, regime: settings.regime, form16s, businessShare: proprietor ? b.projectedShare : 0n, otherIncome: b.otherIncome,
    statementTds: statement.tds, statementRead: statement.readAt !== null,
    challansPaid: challans.reduce((s, c) => s + c.amount, 0n),
  });
  const plan = planInstalments({
    taxYear, netTax: t.estimate.total - t.paid.salaryTds - t.paid.businessTds, presumptive: settings.presumptive,
    payments: challans.filter((c) => c.kind === "ADVANCE").map((c) => ({ date: c.paidOn, amount: c.amount })), today,
  });
  return { ...t, regime: settings.regime, proprietor, statementRead: statement.readAt, next: plan.notRequired ? null : plan.next, advanceNotRequired: plan.notRequired };
}

/**
 * Saves a Form 16 (new or changed) for this owner, after checkForm16 passed, under the owner's My money lock
 * (withOwnerLock, the same lock every My money save takes), so two saves at the same moment run one after the other.
 * With a PDF, the row and the file's name are saved in the same transaction and the file is written before the commit:
 * if writing the file fails, nothing is saved. Owner only; a row of another owner or company is never changed.
 */
/**
 * Change (23 Dec 2026, review D34 on D33-05 and D33-02), Ravi Shanker Vidapalapati:
 * - The PDF is kept in the owner's own folder (personal/<company>/<owner>/, document-storage.ts), never the shared one,
 *   and a replaced PDF is deleted once the new one is saved. Before: shared folder, old PDF left behind with no record.
 * - A second Form 16 from the same employer (same TAN, or the same name where there is no TAN) for overlapping dates
 *   is refused: a corrected certificate replaces the first one through Change. Before: both could be saved and their
 *   salary counted twice.
 * - Every save, change and removal is kept in history with the figures before and after (acct_audit_events).
 */
export async function saveForm16(db: Pool, o: {
  businessId: number; ownerId: number; taxYear: number; id: number | null; f: Form16Figures; readByAssistant: boolean;
  file: { buffer: Buffer; name: string } | null;
}): Promise<{ ok: true; id: number } | { ok: false; problem: string }> {
  const { newPersonalKey, savePersonalFile, deleteStoredFile, detectDocumentType } = await import("@/lib/document-storage");
  const { createHash } = await import("node:crypto");
  let fileKey: string | null = null;
  if (o.file) {
    if (detectDocumentType(o.file.buffer) !== "application/pdf") return { ok: false, problem: "The Form 16 file must be a PDF." };
    fileKey = newPersonalKey(o.businessId, o.ownerId);
  }
  let id = o.id;
  let replacedFile: string | null = null;
  const problem = await withOwnerLock(db, o.businessId, o.ownerId, async (conn) => {
    // Review D33-04 (23 Dec 2026): other section 16 deductions are saved when database file 152 is in; before it,
    // a Form 16 with other deductions is refused with the reason (never saved as if there were none).
    const [col] = await conn.query<Row[]>(`SHOW COLUMNS FROM acct_personal_form16 LIKE 'other_deductions'`);
    const has152 = col.length > 0;
    if (!has152 && o.f.otherDeductions > 0n) return "Saving other deductions needs the database step 152_form16_other_deductions. Paste it in the phpMyAdmin SQL tab, then save again.";
    if (fileKey) {
      const [len] = await conn.query<Row[]>(`SELECT CHARACTER_MAXIMUM_LENGTH AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'acct_personal_form16' AND COLUMN_NAME = 'file_key'`);
      if (Number(len[0]?.n ?? 0) < fileKey.length) return "Keeping this PDF needs the database step 153_due_to_pay_remainders_and_form16_files. Paste it in the phpMyAdmin SQL tab, then save again.";
    }
    // Review D34 on D33-02: one certificate per employer and dates; a corrected one replaces the first through Change.
    const [others] = await conn.execute<Row[]>(
      `SELECT id, employer_name, employer_tan, DATE_FORMAT(period_from, '%Y-%m-%d') AS pf, DATE_FORMAT(period_to, '%Y-%m-%d') AS pt, taxable_salary, tds
         FROM acct_personal_form16 WHERE legal_business_id = ? AND owner_user_id = ? AND tax_year = ? AND status = 'ACTIVE' AND id <> ?`,
      [o.businessId, o.ownerId, o.taxYear, id ?? 0]);
    const clash = others.find((r) => sameCertificate(
      { tan: r.employer_tan ? String(r.employer_tan) : null, name: String(r.employer_name), from: r.pf ? String(r.pf) : null, to: r.pt ? String(r.pt) : null },
      { tan: o.f.employerTan, name: o.f.employerName, from: o.f.periodFrom, to: o.f.periodTo }));
    if (clash) {
      const exact = p(clash.taxable_salary) === o.f.taxableSalary && p(clash.tds) === o.f.tds;
      return exact ? "This Form 16 is already saved for this year."
        : `A Form 16 from ${String(clash.employer_name)} for these dates is already saved. If this is a corrected certificate, press Change on that one instead (the old figures are kept in history).`;
    }
    const values = [o.f.employerName.trim(), o.f.employerTan, o.f.periodFrom, o.f.periodTo,
      money(o.f.grossSalary), money(o.f.exemptions), money(o.f.standardDeduction), money(o.f.taxableSalary), money(o.f.tds), o.readByAssistant ? 1 : 0];
    const other = has152 ? { set: ", other_deductions = ?", col: ", other_deductions", mark: ", ?", value: [money(o.f.otherDeductions)] } : { set: "", col: "", mark: "", value: [] as string[] };
    const fileCols = fileKey && o.file ? [fileKey, o.file.name.slice(0, 200), o.file.buffer.length, createHash("sha256").update(o.file.buffer).digest("hex")] : null;
    const after = { employer: o.f.employerName.trim(), tan: o.f.employerTan, from: o.f.periodFrom, to: o.f.periodTo, gross: money(o.f.grossSalary), taxable: money(o.f.taxableSalary), tds: money(o.f.tds), otherDeductions: money(o.f.otherDeductions), newFile: Boolean(fileCols) };
    if (id) {
      const [mine] = await conn.execute<Row[]>(
        `SELECT * FROM acct_personal_form16 WHERE id = ? AND legal_business_id = ? AND owner_user_id = ? AND tax_year = ? AND status = 'ACTIVE' FOR UPDATE`,
        [id, o.businessId, o.ownerId, o.taxYear]);
      if (!mine[0]) return "That Form 16 is not one of yours, or was removed.";
      const b = mine[0];
      if (fileCols && b.file_key) replacedFile = String(b.file_key);
      await conn.execute(
        `UPDATE acct_personal_form16 SET employer_name = ?, employer_tan = ?, period_from = ?, period_to = ?, gross_salary = ?, exemptions = ?,
                standard_deduction = ?, taxable_salary = ?, tds = ?, read_by_assistant = ?${other.set}${fileCols ? ", file_key = ?, file_name = ?, file_size = ?, file_sha256 = ?" : ""}
          WHERE id = ?`, [...values, ...other.value, ...(fileCols ?? []), id]);
      await form16History(conn, o.businessId, o.ownerId, "FORM16_CHANGED", id, {
        before: { employer: b.employer_name, tan: b.employer_tan, gross: String(b.gross_salary), taxable: String(b.taxable_salary), tds: String(b.tds), otherDeductions: String(b.other_deductions ?? "0.00"), file: b.file_name ?? null },
        after });
    } else {
      const [ins] = await conn.execute<ResultSetHeader>(
        `INSERT INTO acct_personal_form16 (employer_name, employer_tan, period_from, period_to, gross_salary, exemptions, standard_deduction, taxable_salary, tds,
                read_by_assistant${other.col}, file_key, file_name, file_size, file_sha256, legal_business_id, owner_user_id, tax_year)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?${other.mark}, ?, ?, ?, ?, ?, ?, ?)`,
        [...values, ...other.value, ...(fileCols ?? [null, null, null, null]), o.businessId, o.ownerId, o.taxYear]);
      id = ins.insertId;
      await form16History(conn, o.businessId, o.ownerId, "FORM16_SAVED", id, { after });
    }
    if (fileKey && o.file) await savePersonalFile(fileKey, o.file.buffer);
    return null;
  });
  if (problem) return { ok: false, problem };
  // The replaced PDF is deleted only once the new one is saved with its record; a failure is logged, not hidden.
  if (replacedFile) await deleteStoredFile(replacedFile).catch((e) => console.error("Form 16: the replaced PDF could not be deleted", replacedFile, e));
  return { ok: true, id: id as number };
}

/*
 * Change (24 Dec 2026, review D35-01, Ravi Shanker Vidapalapati): Form 16 history goes to the owner's private history.
 * Before: written to the company's shared history with salary and tax figures, so another owner's backup and
 * Audit > Changes showed them. Now: private-history.ts (only this owner's backup; no shared screen).
 */
async function form16History(conn: import("mysql2/promise").PoolConnection, businessId: number, ownerId: number, action: string, id: number, details: Record<string, unknown>) {
  await privateHistory(conn, { businessId, ownerId, action, subjectType: "PERSONAL_FORM16", subjectId: id, details });
}

/** Takes a Form 16 off the year (kept, status REMOVED, with a history line). Only this owner's own. */
export async function removeForm16(db: Pool, businessId: number, ownerId: number, id: number): Promise<boolean> {
  let done = false;
  await withOwnerLock(db, businessId, ownerId, async (conn) => {
    const [r] = await conn.execute<ResultSetHeader>(
      `UPDATE acct_personal_form16 SET status = 'REMOVED' WHERE id = ? AND legal_business_id = ? AND owner_user_id = ? AND status = 'ACTIVE'`, [id, businessId, ownerId]);
    done = r.affectedRows === 1;
    if (done) await form16History(conn, businessId, ownerId, "FORM16_REMOVED", id, {});
    return null;
  });
  return done;
}

const money = (p: bigint) => `${p < 0n ? "-" : ""}${(p < 0n ? -p : p) / 100n}.${String((p < 0n ? -p : p) % 100n).padStart(2, "0")}`;
