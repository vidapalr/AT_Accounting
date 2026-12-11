import "server-only";

import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { loadStandardCoder } from "@/lib/ledger/account-map";
import { ACCOUNT } from "@/lib/ledger/posting-rules";
import { getSyncStatus } from "@/lib/ledger/sync-status";
import { ownerLine, type Movement, type Places } from "@/lib/capital-by-place";
import { accountLabel } from "@/lib/person-statement";

type Row = RowDataPacket & Record<string, string | number | null>;

const paise = (v: unknown) => BigInt(Math.round(Number(v ?? 0) * 100));
const id = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));

async function optional(sql: string, params: (string | number)[]): Promise<Row[]> {
  try {
    const [rows] = await db.execute<Row[]>(sql, params);
    return rows;
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === "ER_NO_SUCH_TABLE" || code === "ER_BAD_FIELD_ERROR") return [];
    throw e;
  }
}

export async function loadPlaces(businessId: number): Promise<Places> {
  const [divisions] = await db.execute<Row[]>(`SELECT id, name FROM acct_divisions WHERE legal_business_id = ? ORDER BY name`, [businessId]);
  const [branches] = await db.execute<Row[]>(`SELECT id, branch_name, division_id FROM acct_branches WHERE legal_business_id = ? ORDER BY branch_name`, [businessId]);
  return {
    divisions: divisions.map((d) => ({ id: Number(d.id), name: String(d.name) })),
    branches: branches.map((b) => ({ id: Number(b.id), name: String(b.branch_name), divisionId: id(b.division_id) })),
  };
}

/**
 * The owner's money from the books: every posted line on the owner's capital account (money put in, money taken
 * back, bills paid from the owner's pocket, cash taken at closing, opening capital). Entries that were reversed,
 * and their reversals, are left out. For "Owner money in and out" entries the place chosen on that page is used
 * (migration 129); otherwise the place on the line in the books.
 */
export async function loadOwnerMovements(businessId: number, to: string): Promise<{ movements: Movement[]; waiting: number }> {
  const std = await loadStandardCoder(db, businessId);
  const [accounts] = await db.execute<Row[]>(`SELECT id, account_code FROM acct_chart_of_accounts WHERE legal_business_id = ?`, [businessId]);
  const capitalIds = accounts.filter((a) => std(String(a.account_code)) === ACCOUNT.PROPRIETOR_CAPITAL).map((a) => Number(a.id));
  if (capitalIds.length === 0) return { movements: [], waiting: 0 };
  const [lines] = await db.execute<Row[]>(
    `SELECT l.debit, l.credit, l.division_id, l.branch_id, j.source_type, j.source_id, j.journal_no,
            DATE_FORMAT(j.entry_date, '%Y-%m-%d') AS d
       FROM acct_journal_lines l
       JOIN acct_journal_entries j ON j.id = l.journal_entry_id AND j.legal_business_id = l.legal_business_id
      WHERE l.legal_business_id = ? AND j.status = 'POSTED' AND j.entry_date <= ?
        AND l.account_id IN (${capitalIds.map(() => "?").join(",")})
        AND COALESCE(j.source_type, '') <> 'JOURNAL_REVERSAL'
        AND NOT EXISTS (SELECT 1 FROM acct_journal_entries r WHERE r.legal_business_id = j.legal_business_id
                          AND r.source_type = 'JOURNAL_REVERSAL' AND r.source_id = j.id AND r.status = 'POSTED')
      ORDER BY j.entry_date, j.id`,
    [businessId, to, ...capitalIds]
  );
  const placeOf = new Map<number, { d: number | null; b: number | null; no: string }>();
  for (const o of await optional(`SELECT id, entry_no, division_id, branch_id FROM acct_owner_money WHERE legal_business_id = ?`, [businessId])) {
    placeOf.set(Number(o.id), { d: id(o.division_id), b: id(o.branch_id), no: String(o.entry_no) });
  }
  const out: Movement[] = [];
  for (const l of lines) {
    const own = l.source_type === "OWNER_MONEY" ? placeOf.get(Number(l.source_id)) : undefined;
    const m = ownerLine({
      credit: paise(l.credit), debit: paise(l.debit),
      divisionId: own ? own.d : id(l.division_id), branchId: own ? own.b : id(l.branch_id),
      date: String(l.d), sourceType: l.source_type === null ? null : String(l.source_type), ref: own?.no ?? String(l.journal_no ?? ""),
    });
    if (m) out.push(m);
  }
  // Records not in the books yet (waiting to be posted) count too, so the page never lags behind the screens.
  let waiting = 0;
  const status = await getSyncStatus(db, businessId).catch(() => null);
  for (const d of status?.pending ?? []) {
    if (d.entryDate > to) continue;
    const own = d.sourceType === "OWNER_MONEY" ? placeOf.get(d.sourceId) : undefined;
    let counted = false;
    for (const l of d.lines) {
      if (std(l.accountCode) !== ACCOUNT.PROPRIETOR_CAPITAL) continue;
      const m = ownerLine({
        credit: l.credit, debit: l.debit, divisionId: own ? own.d : l.divisionId, branchId: own ? own.b : l.branchId,
        date: d.entryDate, sourceType: d.sourceType, ref: own?.no ?? `${d.sourceType.toLowerCase().replace(/_/g, " ")} ${d.sourceId}`,
      });
      if (m) { out.push(m); counted = true; }
    }
    if (counted) waiting += 1;
  }
  return { movements: out, waiting };
}

/**
 * Each investor's money: money received and paid back on their agreements, profit paid, supplier and shop bills
 * paid straight from their bank or cash, and stock they brought in. The place is the agreement's; a bill paid
 * with no agreement counts where the bill was. Only verified or recorded rows count. `partyId` limits it to one
 * person (their own screen never reads anyone else's rows).
 */
export async function loadInvestorMovements(businessId: number, to: string, partyId?: number): Promise<Movement[]> {
  const only = partyId === undefined ? "" : " AND p.id = ?";
  const args = (extra: (string | number)[] = []) => [businessId, to, ...extra, ...(partyId === undefined ? [] : [partyId])];
  const out: Movement[] = [];
  const who = (r: Row) => ({ kind: "INVESTOR" as const, partyId: Number(r.party_id), name: String(r.full_name) });

  const [tx] = await db.execute<Row[]>(
    `SELECT t.transaction_no, t.transaction_type, t.amount, DATE_FORMAT(t.transaction_date, '%Y-%m-%d') AS d,
            a.division_id, a.branch_id, p.id AS party_id, p.full_name
       FROM acct_funding_transactions t
       JOIN acct_funding_agreements a ON a.id = t.agreement_id AND a.legal_business_id = t.legal_business_id
       JOIN acct_funding_parties p ON p.id = a.party_id AND p.legal_business_id = a.legal_business_id
      WHERE t.legal_business_id = ? AND t.status = 'VERIFIED' AND t.transaction_date <= ?${only}`,
    args()
  );
  // Which of their accounts a payment went to, and the transfer number (migration 130; empty before it).
  const extra = new Map<string, { paidTo: string | null; transferNo: string | null }>();
  for (const r of await optional(
    `SELECT t.transaction_no, t.transfer_no, b.bank_name, b.account_number_last4
       FROM acct_funding_transactions t LEFT JOIN acct_bank_accounts b ON b.id = t.paid_to_bank_account_id AND b.legal_business_id = t.legal_business_id
      WHERE t.legal_business_id = ? AND (t.paid_to_bank_account_id IS NOT NULL OR t.transfer_no IS NOT NULL)`,
    [businessId]
  )) {
    extra.set(String(r.transaction_no), {
      paidTo: r.bank_name === null && r.account_number_last4 === null ? null : accountLabel(r.bank_name === null ? null : String(r.bank_name), r.account_number_last4 === null ? null : String(r.account_number_last4)),
      transferNo: r.transfer_no === null ? null : String(r.transfer_no),
    });
  }
  for (const t of tx) {
    const type = String(t.transaction_type);
    const x = extra.get(String(t.transaction_no));
    out.push({
      who: who(t), kind: type === "FUNDING_RECEIVED" ? "IN" : type === "PRINCIPAL_REPAID" ? "BACK" : "PROFIT", amount: paise(t.amount),
      divisionId: id(t.division_id), branchId: id(t.branch_id), date: String(t.d),
      source: type === "FUNDING_RECEIVED" ? "Money received" : type === "PRINCIPAL_REPAID" ? "Capital paid back" : "Profit or interest paid",
      ref: String(t.transaction_no), paidTo: x?.paidTo ?? null, transferNo: x?.transferNo ?? null,
    });
  }

  for (const r of await optional(
    `SELECT pp.payment_no, pp.amount, DATE_FORMAT(pp.payment_date, '%Y-%m-%d') AS d, pp.division_id AS pay_division,
            a.division_id, a.branch_id, a.id AS agreement_id, p.id AS party_id, p.full_name
       FROM acct_purchase_payments pp
       JOIN acct_funding_parties p ON p.id = pp.funding_party_id AND p.legal_business_id = pp.legal_business_id
       LEFT JOIN acct_funding_agreements a ON a.id = pp.funding_agreement_id AND a.legal_business_id = pp.legal_business_id
                                          AND pp.funding_treatment = 'AGREEMENT'
      WHERE pp.legal_business_id = ? AND pp.status = 'VERIFIED' AND pp.payment_date <= ?
        AND pp.payment_source IN ('INVESTOR_BANK','INVESTOR_CASH')${only}`,
    args()
  )) {
    const linked = r.agreement_id !== null;
    out.push({
      who: who(r), kind: "IN", amount: paise(r.amount),
      divisionId: linked ? id(r.division_id) : id(r.pay_division), branchId: linked ? id(r.branch_id) : null, date: String(r.d),
      source: linked ? "Supplier bill paid from their money" : "Supplier bill paid from their money (no agreement chosen)", ref: String(r.payment_no ?? ""),
    });
  }

  for (const r of await optional(
    `SELECT e.expense_no, ep.amount, DATE_FORMAT(ep.payment_date, '%Y-%m-%d') AS d, e.division_id, e.branch_id, p.id AS party_id, p.full_name
       FROM acct_expense_payments ep
       JOIN acct_expenses e ON e.id = ep.expense_id AND e.legal_business_id = ep.legal_business_id
       JOIN acct_funding_parties p ON p.id = ep.funding_party_id AND p.legal_business_id = ep.legal_business_id
      WHERE ep.legal_business_id = ? AND ep.status = 'RECORDED' AND ep.payment_date <= ?
        AND ep.payment_source IN ('INVESTOR_BANK','INVESTOR_CASH')${only}`,
    args()
  )) {
    out.push({ who: who(r), kind: "IN", amount: paise(r.amount), divisionId: id(r.division_id), branchId: id(r.branch_id), date: String(r.d), source: "Shop bill paid from their money", ref: String(r.expense_no ?? "") });
  }

  for (const r of await optional(
    `SELECT o.entry_no, o.total_cost, DATE_FORMAT(o.entry_date, '%Y-%m-%d') AS d, o.division_id AS o_division, o.branch_id AS o_branch,
            a.id AS agreement_id, a.division_id, a.branch_id, p.id AS party_id, p.full_name
       FROM acct_opening_stock o
       JOIN acct_funding_parties p ON p.id = o.funding_party_id AND p.legal_business_id = o.legal_business_id
       LEFT JOIN acct_funding_agreements a ON a.id = o.funding_agreement_id AND a.legal_business_id = o.legal_business_id
      WHERE o.legal_business_id = ? AND o.status = 'POSTED' AND o.entry_date <= ? AND o.brought_by = 'INVESTOR'${only}`,
    args()
  )) {
    const linked = r.agreement_id !== null;
    out.push({
      who: who(r), kind: "IN", amount: paise(r.total_cost), divisionId: id(linked ? r.division_id : r.o_division), branchId: id(linked ? r.branch_id : r.o_branch),
      date: String(r.d), source: "Stock they brought in", ref: String(r.entry_no ?? ""),
    });
  }
  return out;
}
