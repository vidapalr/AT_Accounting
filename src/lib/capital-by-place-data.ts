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

  // Their own bank accounts (Bank accounts, owner Investor): money that went through them follows the same rules
  // as the books: paid out of them = money they put in; shop money paid into them = money they hold (taken back).
  const [accRows] = await db.execute<Row[]>(
    `SELECT b.id, b.funding_party_id, p.full_name FROM acct_bank_accounts b
       JOIN acct_funding_parties p ON p.id = b.funding_party_id AND p.legal_business_id = b.legal_business_id
      WHERE b.legal_business_id = ? AND b.ownership_type = 'INVESTOR'${partyId === undefined ? "" : " AND b.funding_party_id = ?"}`,
    partyId === undefined ? [businessId] : [businessId, partyId]
  );
  const ownerOfAccount = new Map(accRows.map((a) => [Number(a.id), { party_id: Number(a.funding_party_id), full_name: String(a.full_name) }]));
  const accIds = [...ownerOfAccount.keys()];
  const inAcc = (col: string) => (accIds.length ? `${col} IN (${accIds.join(",")})` : "FALSE");
  const [partyRows] = await db.execute<Row[]>(`SELECT id, full_name FROM acct_funding_parties WHERE legal_business_id = ?`, [businessId]);
  const partyName = new Map(partyRows.map((r) => [Number(r.id), String(r.full_name)]));
  /** The investor of a row: their own account first, else the investor named on it. */
  const whoOf = (bankId: unknown, partyCol: unknown) => {
    const byAcc = bankId === null || bankId === undefined ? undefined : ownerOfAccount.get(Number(bankId));
    const pid = byAcc?.party_id ?? (partyCol === null || partyCol === undefined ? null : Number(partyCol));
    if (pid === null || (partyId !== undefined && pid !== partyId)) return null;
    return { kind: "INVESTOR" as const, partyId: pid, name: byAcc?.full_name ?? partyName.get(pid) ?? `Investor ${pid}` };
  };
  const push = (w: ReturnType<typeof whoOf>, m: Omit<Movement, "who">) => { if (w) out.push({ who: w, ...m }); };

  for (const r of await optional(
    `SELECT pp.payment_no, pp.amount, DATE_FORMAT(pp.payment_date, '%Y-%m-%d') AS d, pp.division_id AS pay_division,
            pp.source_bank_account_id, pp.funding_party_id, pp.funding_treatment, a.division_id, a.branch_id, a.id AS agreement_id
       FROM acct_purchase_payments pp
       JOIN acct_purchase_headers h ON h.id = pp.purchase_id AND h.legal_business_id = pp.legal_business_id AND h.status = 'POSTED'
       LEFT JOIN acct_funding_agreements a ON a.id = pp.funding_agreement_id AND a.legal_business_id = pp.legal_business_id
                                          AND pp.funding_treatment = 'AGREEMENT'
      WHERE pp.legal_business_id = ? AND pp.status = 'VERIFIED' AND pp.payment_date <= ?
        AND COALESCE(pp.payment_method, '') <> 'SET_OFF'
        AND pp.payment_source IN ('INVESTOR_BANK','INVESTOR_CASH')`,
    [businessId, to]
  )) {
    const linked = r.agreement_id !== null;
    push(whoOf(r.source_bank_account_id, r.funding_party_id), {
      kind: "IN", amount: paise(r.amount),
      divisionId: linked ? id(r.division_id) : id(r.pay_division), branchId: linked ? id(r.branch_id) : null, date: String(r.d),
      source: linked ? "Supplier bill paid from their money" : "Supplier bill paid from their money (no agreement chosen)", ref: String(r.payment_no ?? ""),
    });
  }

  for (const r of await optional(
    `SELECT e.expense_no, ep.amount, DATE_FORMAT(ep.payment_date, '%Y-%m-%d') AS d, e.division_id, e.branch_id, ep.bank_account_id, ep.funding_party_id
       FROM acct_expense_payments ep
       JOIN acct_expenses e ON e.id = ep.expense_id AND e.legal_business_id = ep.legal_business_id
      WHERE ep.legal_business_id = ? AND ep.status = 'RECORDED' AND ep.payment_date <= ?
        AND ep.payment_source IN ('INVESTOR_BANK','INVESTOR_CASH')`,
    [businessId, to]
  )) {
    push(whoOf(r.bank_account_id, r.funding_party_id), { kind: "IN", amount: paise(r.amount), divisionId: id(r.division_id), branchId: id(r.branch_id), date: String(r.d), source: "Shop bill paid from their money", ref: String(r.expense_no ?? "") });
  }

  // Deposits and advances (rent deposit and the like) paid from their money, and refunds of them into their account.
  for (const r of await optional(
    `SELECT a.advance_no, t.transaction_type, t.amount, DATE_FORMAT(t.transaction_date, '%Y-%m-%d') AS d, a.division_id, a.branch_id,
            t.bank_account_id, t.funding_party_id
       FROM acct_advance_transactions t JOIN acct_advances a ON a.id = t.advance_id AND a.legal_business_id = t.legal_business_id
      WHERE t.legal_business_id = ? AND t.status = 'CONFIRMED' AND t.transaction_date <= ?
        AND t.transaction_type IN ('ADVANCE_PAID','REFUND_RECEIVED')
        AND (t.payment_source IN ('INVESTOR_BANK','INVESTOR_CASH') OR (t.payment_source IS NULL AND ${inAcc("t.bank_account_id")}))`,
    [businessId, to]
  )) {
    const paid = String(r.transaction_type) === "ADVANCE_PAID";
    push(whoOf(r.bank_account_id, r.funding_party_id), {
      kind: paid ? "IN" : "BACK", amount: paise(r.amount), divisionId: id(r.division_id), branchId: id(r.branch_id), date: String(r.d),
      source: paid ? "Deposit or advance paid from their money" : "Deposit refund paid into their account", ref: String(r.advance_no ?? ""),
    });
  }

  // Staff advances paid from their account.
  for (const r of await optional(
    `SELECT a.advance_no, a.amount, DATE_FORMAT(a.given_on, '%Y-%m-%d') AS d, e.division_id, e.branch_id, a.bank_account_id
       FROM acct_staff_advances a JOIN acct_employees e ON e.id = a.employee_id AND e.legal_business_id = a.legal_business_id
      WHERE a.legal_business_id = ? AND a.given_on <= ? AND a.paid_from = 'BANK' AND ${inAcc("a.bank_account_id")}`,
    [businessId, to]
  )) {
    push(whoOf(r.bank_account_id, null), { kind: "IN", amount: paise(r.amount), divisionId: id(r.division_id), branchId: id(r.branch_id), date: String(r.d), source: "Staff advance paid from their account", ref: String(r.advance_no ?? "") });
  }

  // Customers who paid into their account: shop money they now hold, so it counts as taken back.
  for (const r of await optional(
    `SELECT s.invoice_no, p.amount, DATE_FORMAT(p.payment_date, '%Y-%m-%d') AS d, s.division_id, s.branch_id, p.bank_account_id
       FROM acct_sales_payments p JOIN acct_sales_headers s ON s.id = p.sale_id AND s.legal_business_id = p.legal_business_id
      WHERE p.legal_business_id = ? AND p.payment_date <= ? AND p.status = 'RECORDED' AND s.status = 'POSTED'
        AND COALESCE(p.payment_method, '') NOT IN ('SET_OFF','EXCHANGE','CREDIT') AND ${inAcc("p.bank_account_id")}`,
    [businessId, to]
  )) {
    push(whoOf(r.bank_account_id, null), { kind: "BACK", amount: paise(r.amount), divisionId: id(r.division_id), branchId: id(r.branch_id), date: String(r.d), source: "Customer paid into their account (shop money they hold)", ref: String(r.invoice_no ?? "") });
  }
  for (const r of await optional(
    `SELECT f.id, f.amount, DATE_FORMAT(f.refund_date, '%Y-%m-%d') AS d, f.division_id, f.bank_account_id
       FROM acct_sales_refunds f WHERE f.legal_business_id = ? AND f.refund_date <= ? AND f.status = 'RECORDED' AND ${inAcc("f.bank_account_id")}`,
    [businessId, to]
  )) {
    push(whoOf(r.bank_account_id, null), { kind: "IN", amount: paise(r.amount), divisionId: id(r.division_id), branchId: null, date: String(r.d), source: "Customer refund paid from their account", ref: `Refund ${r.id}` });
  }

  // Shop money already in their account when the books started.
  for (const r of await optional(
    `SELECT x.bank_account_id, x.opening_amount, DATE_FORMAT(b.opening_date, '%Y-%m-%d') AS d
       FROM acct_opening_investor_bank_balances x JOIN acct_opening_balance_batches b ON b.id = x.batch_id AND b.legal_business_id = x.legal_business_id
      WHERE x.legal_business_id = ? AND b.opening_date <= ? AND b.status = 'POSTED' AND x.opening_amount <> 0 AND ${inAcc("x.bank_account_id")}`,
    [businessId, to]
  )) {
    const amt = paise(r.opening_amount);
    push(whoOf(r.bank_account_id, null), { kind: amt > 0n ? "BACK" : "IN", amount: amt > 0n ? amt : -amt, divisionId: null, branchId: null, date: String(r.d), source: "Shop money in their account when the books started", ref: "Opening" });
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
