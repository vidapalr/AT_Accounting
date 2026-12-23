import type { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";

import { parsePaise } from "@/lib/returns-math";
import { ageDues, type Ageing, type StatementEvent } from "@/lib/supplier-statement";
import { traceBills, type BillTrail, type Unmatched } from "./stock-trail.ts";
import { placeMoves } from "./stock-funding-data.ts";
import { todayInIndia } from "@/lib/format";

type Queryable = Pool | PoolConnection;
type Row = RowDataPacket & Record<string, string | number | null>;

/**
 * SQL for "the credit the supplier gave us on this bill, not yet paid back to us":
 * the agreed value of every return made against the bill, less any refund
 * already received for those returns. Subtract it from the bill total to get
 * what is really payable on the bill.
 *
 * `alias` is the purchase header alias in the surrounding query and must
 * expose legal_business_id and id.
 */
export function billCreditSql(alias: string): string {
  return `COALESCE((
    SELECT SUM(sr.agreed_value - COALESCE((
             SELECT SUM(rf.amount) FROM acct_supplier_refunds rf
             WHERE rf.legal_business_id = sr.legal_business_id
               AND rf.return_id = sr.id AND rf.status = 'RECORDED'), 0))
    FROM acct_supplier_returns sr
    WHERE sr.legal_business_id = ${alias}.legal_business_id
      AND sr.purchase_id = ${alias}.id
      AND sr.status = 'POSTED'
  ), 0)`;
}

/** The account a supplier payment came from, in plain words ("Group bank: HDFC Current ••1234", "Investor's bank: Ravi"). */
export function paidFromText(p: Record<string, unknown>): string {
  const bank = [p.account_label, p.bank_name].filter((x) => x).join(", ") + (p.account_number_last4 ? ` ••${String(p.account_number_last4)}` : "");
  const method = p.payment_method ? ` (${String(p.payment_method).replace(/_/g, " ").toLowerCase()})` : "";
  switch (p.payment_source) {
    case "BUSINESS_BANK": return `Group bank${bank ? `: ${bank}` : ""}${method}`;
    case "BUSINESS_CASH": return `Group cash${p.cash_name ? `: ${String(p.cash_name)}` : ""}`;
    case "INVESTOR_BANK": return `Investor's bank${p.party_name ? `: ${String(p.party_name)}` : ""}${bank ? ` (${bank})` : ""}`;
    case "INVESTOR_CASH": return `Investor's cash${p.party_name ? `: ${String(p.party_name)}` : ""}`;
    case "OWNER_PERSONAL": return "Your own money";
    default: return "Not recorded";
  }
}

/** Every bill, payment, return and refund for one supplier, as statement events. */
export async function loadSupplierEvents(
  db: Queryable,
  businessId: number,
  supplierId: number
): Promise<StatementEvent[]> {
  const events: StatementEvent[] = [];

  const [bills] = await db.query<Row[]>(
    `SELECT h.purchase_no, DATE_FORMAT(COALESCE(h.received_date, h.invoice_date), '%Y-%m-%d') AS d,
            COALESCE(SUM(l.line_amount), 0) AS total
     FROM acct_purchase_headers h
     LEFT JOIN acct_purchase_lines l
       ON l.legal_business_id = h.legal_business_id AND l.purchase_id = h.id
     WHERE h.legal_business_id = ? AND h.supplier_id = ? AND h.status = 'POSTED'
     GROUP BY h.id, h.purchase_no, h.received_date, h.invoice_date`,
    [businessId, supplierId]
  );
  for (const b of bills) {
    events.push({ date: String(b.d), kind: "BILL", ref: String(b.purchase_no), amount: parsePaise(String(b.total)) });
  }

  const [payments] = await db.query<Row[]>(
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (20 Dec 2026, tracker 1.80, owner 20 Dec 18:53 "show from which bank the payment was paid"): each payment
     * also reads the account it was paid from (the group's bank or drawer, the investor's bank or cash, or the owner's
     * own money). Before: only the number, date and amount.
     */
    `SELECT p.payment_no, DATE_FORMAT(p.payment_date, '%Y-%m-%d') AS d, p.amount, p.payment_source, p.payment_method,
            ba.account_label, ba.bank_name, ba.account_number_last4, ca.cash_name, fp.full_name AS party_name
     FROM acct_purchase_payments p
     JOIN acct_purchase_headers h
       ON h.legal_business_id = p.legal_business_id AND h.id = p.purchase_id
     LEFT JOIN acct_bank_accounts ba ON ba.id = p.source_bank_account_id AND ba.legal_business_id = p.legal_business_id
     LEFT JOIN acct_cash_accounts ca ON ca.id = p.source_cash_account_id AND ca.legal_business_id = p.legal_business_id
     LEFT JOIN acct_funding_parties fp ON fp.id = p.funding_party_id AND fp.legal_business_id = p.legal_business_id
     WHERE p.legal_business_id = ? AND h.supplier_id = ? AND p.status = 'VERIFIED'
       AND h.status = 'POSTED'`,
    [businessId, supplierId]
  );
  for (const p of payments) {
    events.push({ date: String(p.d), kind: "PAYMENT", ref: String(p.payment_no), amount: parsePaise(String(p.amount)), paidFrom: paidFromText(p) });
  }

  const [returns] = await db.query<Row[]>(
    `SELECT return_no, DATE_FORMAT(return_date, '%Y-%m-%d') AS d, agreed_value
     FROM acct_supplier_returns
     WHERE legal_business_id = ? AND supplier_id = ? AND status = 'POSTED'`,
    [businessId, supplierId]
  );
  for (const r of returns) {
    events.push({ date: String(r.d), kind: "RETURN", ref: String(r.return_no), amount: parsePaise(String(r.agreed_value)) });
  }

  const [refunds] = await db.query<Row[]>(
    `SELECT f.id, DATE_FORMAT(f.refund_date, '%Y-%m-%d') AS d, f.amount
     FROM acct_supplier_refunds f
     WHERE f.legal_business_id = ? AND f.supplier_id = ? AND f.status = 'RECORDED'`,
    [businessId, supplierId]
  );
  for (const f of refunds) {
    events.push({ date: String(f.d), kind: "REFUND", ref: `Refund ${f.id}`, amount: parsePaise(String(f.amount)) });
  }

  return events.filter((e) => e.amount > 0n);
}

export type SupplierBalance = {
  supplierId: number;
  billed: bigint;
  paid: bigint;
  returned: bigint;
  refunded: bigint;
  /** > 0 we owe him; < 0 he owes us. */
  balance: bigint;
};

/** One line per supplier: what we owe, or what he owes us. */
export async function loadSupplierBalances(db: Queryable, businessId: number): Promise<Map<number, SupplierBalance>> {
  const out = new Map<number, SupplierBalance>();
  const get = (id: number) => {
    let row = out.get(id);
    if (!row) {
      row = { supplierId: id, billed: 0n, paid: 0n, returned: 0n, refunded: 0n, balance: 0n };
      out.set(id, row);
    }
    return row;
  };

  const [bills] = await db.query<Row[]>(
    `SELECT h.supplier_id, COALESCE(SUM(l.line_amount), 0) AS v
     FROM acct_purchase_headers h
     JOIN acct_purchase_lines l
       ON l.legal_business_id = h.legal_business_id AND l.purchase_id = h.id
     WHERE h.legal_business_id = ? AND h.status = 'POSTED'
     GROUP BY h.supplier_id`,
    [businessId]
  );
  for (const r of bills) get(Number(r.supplier_id)).billed = parsePaise(String(r.v));

  const [payments] = await db.query<Row[]>(
    `SELECT h.supplier_id, COALESCE(SUM(p.amount), 0) AS v
     FROM acct_purchase_payments p
     JOIN acct_purchase_headers h
       ON h.legal_business_id = p.legal_business_id AND h.id = p.purchase_id
     WHERE p.legal_business_id = ? AND p.status = 'VERIFIED' AND h.status = 'POSTED'
     GROUP BY h.supplier_id`,
    [businessId]
  );
  for (const r of payments) get(Number(r.supplier_id)).paid = parsePaise(String(r.v));

  const [returns] = await db.query<Row[]>(
    `SELECT supplier_id, COALESCE(SUM(agreed_value), 0) AS v
     FROM acct_supplier_returns
     WHERE legal_business_id = ? AND status = 'POSTED' GROUP BY supplier_id`,
    [businessId]
  );
  for (const r of returns) get(Number(r.supplier_id)).returned = parsePaise(String(r.v));

  const [refunds] = await db.query<Row[]>(
    `SELECT supplier_id, COALESCE(SUM(amount), 0) AS v
     FROM acct_supplier_refunds
     WHERE legal_business_id = ? AND status = 'RECORDED' GROUP BY supplier_id`,
    [businessId]
  );
  for (const r of refunds) get(Number(r.supplier_id)).refunded = parsePaise(String(r.v));

  for (const row of out.values()) {
    row.balance = row.billed - row.paid - row.returned + row.refunded;
  }
  return out;
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (20 Dec 2026, tracker 1.80): where each of this supplier's bills' pieces went from the place they were
 * received (rules in stock-trail.ts). Reads, for each receiving place, every piece in and out, so pieces from other
 * bills and suppliers take their proper turn. An unreadable quantity or cost stops the page (never taken as zero).
 */
export async function loadBillTrails(db: Queryable, businessId: number, supplierId: number): Promise<{ place: string; trails: BillTrail[]; unmatched: (Unmatched & { item: string })[] }[]> {
  const [bills] = await db.query<Row[]>(
    `SELECT h.id, h.purchase_no, h.receiving_location_id, l.location_name
       FROM acct_purchase_headers h LEFT JOIN acct_inventory_locations l ON l.id = h.receiving_location_id AND l.legal_business_id = h.legal_business_id
      WHERE h.legal_business_id = ? AND h.supplier_id = ? AND h.status = 'POSTED' AND h.receiving_location_id IS NOT NULL`,
    [businessId, supplierId]);
  const byPlace = new Map<number, { name: string; refs: Set<string> }>();
  for (const b of bills) {
    const loc = Number(b.receiving_location_id);
    const e = byPlace.get(loc) ?? { name: String(b.location_name ?? `Place ${loc}`), refs: new Set<string>() };
    e.refs.add(String(b.purchase_no)); byPlace.set(loc, e);
  }
  const out: { place: string; trails: BillTrail[]; unmatched: (Unmatched & { item: string })[] }[] = [];
  const today = todayInIndia();
  for (const [loc, { name, refs }] of byPlace) {
    // Shared reading with "Investment in each branch" (stock-funding-data.ts), so both follow the same pieces.
    const { ins, outs } = await placeMoves(db, businessId, loc, today);
    // Review D25-F04 (21 Dec 2026): pieces that left before any receipt covered them are named, not hidden.
    const { trails, unmatched } = traceBills(ins, outs, refs);
    const names = new Map<number, string>();
    if (unmatched.length > 0) {
      const ids = [...new Set(unmatched.map((u) => u.variantId))];
      const [rows] = await db.query<Row[]>(
        `SELECT v.id, CONCAT_WS(' ', p.product_name, v.size_label, v.color_name) AS item, v.sku
           FROM acct_product_variants v JOIN acct_products p ON p.id = v.product_id AND p.legal_business_id = v.legal_business_id
          WHERE v.legal_business_id = ? AND v.id IN (${ids.map(() => "?").join(",")})`, [businessId, ...ids]);
      for (const r of rows) names.set(Number(r.id), `${String(r.item)} (${String(r.sku ?? "")})`);
    }
    out.push({ place: name, trails, unmatched: unmatched.map((u) => ({ ...u, item: names.get(u.variantId) ?? `Item ${u.variantId}` })) });
  }
  return out;
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (23 Dec 2026, tracker 4.10): how old is what we owe each supplier, for the whole list in one read. Uses the
 * same bills and the same reductions (payments checked, returns posted, refunds received) as each supplier's own
 * statement, and the same rule (counted against the oldest bills first), so the list and the statement agree.
 */
export async function loadSupplierAgeing(db: Queryable, businessId: number, today: string): Promise<Map<number, Ageing>> {
  const balances = await loadSupplierBalances(db, businessId);
  const [bills] = await db.query<Row[]>(
    `SELECT h.supplier_id, DATE_FORMAT(COALESCE(h.received_date, h.invoice_date), '%Y-%m-%d') AS d,
            COALESCE(SUM(l.line_amount), 0) AS total
     FROM acct_purchase_headers h
     LEFT JOIN acct_purchase_lines l
       ON l.legal_business_id = h.legal_business_id AND l.purchase_id = h.id
     WHERE h.legal_business_id = ? AND h.status = 'POSTED'
     GROUP BY h.id, h.supplier_id, h.received_date, h.invoice_date`,
    [businessId]
  );
  const bySupplier = new Map<number, { date: string; amount: bigint }[]>();
  for (const b of bills) {
    const amount = parsePaise(String(b.total));
    if (amount <= 0n) continue;
    const list = bySupplier.get(Number(b.supplier_id)) ?? [];
    list.push({ date: String(b.d), amount });
    bySupplier.set(Number(b.supplier_id), list);
  }
  const out = new Map<number, Ageing>();
  for (const [id, bal] of balances) {
    out.set(id, ageDues(bySupplier.get(id) ?? [], bal.paid + bal.returned - bal.refunded, today));
  }
  return out;
}
