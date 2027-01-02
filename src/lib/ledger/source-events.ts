/**
 * Read-only: builds journal drafts from the operational tables.
 *
 * Runs SELECT statements only; it never inserts or updates. It is used
 * by the dry-run report so the owner can review every proposed entry
 * (and the resulting trial balance) before any real posting is enabled.
 *
 * Records the ledger would not understand are reported as `problems`
 * rather than skipped silently.
 */

import type {
  Connection,
  Pool,
  PoolConnection,
  RowDataPacket,
} from "mysql2/promise";

import { ifNotMigrated, isMissingTable, schemaGap } from "../db-errors.ts";
import { liveChangeSql } from "../cash-handover.ts";
import {
  ACCOUNT,
  parseMoney,
  formatMoney,
  salesRefundEntry,
  customerCreditReceivedEntry,
  customerCreditRefundEntry,
  setupCapitalisationEntry,
  salesReturnEntry,
  stockDamageEntry,
  openingStockEntry,
  stockFindEntry,
  supplierReturnEntry,
  supplierRefundEntry,
  freeStockEntry,
  depositPaidEntry,
  depositRefundEntry,
  expenseEntry,
  expensePaymentEntry,
  openingBalanceEntry,
  partySetoffEntry,
  fixedAssetPurchaseEntry,
  ownerMoneyEntry,
  taxChallanEntry,
  chitLiftEntry,
  chitReceiptEntry,
  chitHolderPaymentEntry,
  chitRefundEntry,
  cashTakenEntry,
  cashDepositEntry,
  changeSettlementEntry,
  fundingReceiptEntry,
  gstPaymentEntry,
  assetDepreciationEntry,
  assetDisposalEntry,
  staffAdvanceEntry,
  purchasePaymentEntry,
  purchaseReceiptEntry,
  saleInvoiceEntry,
  salesReceiptEntry,
  salesSettlementDiscountEntry,
  type Dimensions,
  type JournalDraft,
  type Settlement,
  type SourceType,
} from "./posting-rules.ts";
import { loadCodeMap } from "./account-map.ts";
import { mapDraftCodes } from "./account-roles.ts";

export type Queryable = Pool | PoolConnection | Connection;

export type ChartAccount = {
  id: number;
  code: string;
  name: string;
  type: string;
  subtype: string;
  isPosting: boolean;
  active: boolean;
  requiresDivision: boolean;
  requiresBranch: boolean;
};

export type LedgerBuild = {
  drafts: JournalDraft[];
  chart: Map<string, ChartAccount>;
  /** Things a person should look at; entries are still produced. */
  warnings: string[];
  /** Entries or lines that could not be built or would be rejected on posting. */
  problems: string[];
  /**
   * Older-database fallbacks used in this run (a table or column a migration adds was missing), as the
   * database worded it. Accounting health shows them; with no migration pending they mean the database is
   * incomplete, not old (review D1-06).
   */
  compat: string[];
};

type Row = RowDataPacket & Record<string, unknown>;

const SOURCE_ORDER: SourceType[] = [
  "OPENING_BALANCE",
  "DEPOSIT_PAID",
  "DEPOSIT_REFUND",
  "EXPENSE",
  "SETUP_CAPITALISATION",
  "EXPENSE_PAYMENT",
  "PURCHASE_RECEIPT",
  "PURCHASE_PAYMENT",
  "SALES_INVOICE",
  "SALES_RECEIPT",
  "SALES_RETURN",
  "SALES_REFUND",
  "STOCK_DAMAGE",
  "STOCK_FIND",
  "OPENING_STOCK",
  "SUPPLIER_RETURN",
  "SUPPLIER_REFUND",
  "FREE_STOCK",
  "PARTY_SETOFF",
  "FIXED_ASSET",
  "ASSET_DEPRECIATION",
  "ASSET_DISPOSAL",
  "STAFF_ADVANCE",
  "CUSTOMER_CREDIT_IN",
  "CUSTOMER_CREDIT_REFUND",
  "OWNER_MONEY",
  "CASH_TAKEN",
  "CHANGE_SETTLEMENT",
  "CASH_DEPOSIT",
  "FUNDING_RECEIPT",
  "GST_PAYMENT",
  "CHIT_LIFT",
  "CHIT_RECEIPT",
  "CHIT_HOLDER_PAYMENT",
  "CHIT_REFUND",
];

const str = (v: unknown): string => String(v ?? "");
const num = (v: unknown): number | null =>
  v === null || v === undefined ? null : Number(v);

async function select(conn: Queryable, sql: string, values: unknown[] = []) {
  const [rows] = await (conn as Pool).query<Row[]>(sql, values);
  return rows;
}


/** GST columns of a row as the strings the posting rules take. */
const gstOf = (r: Row | undefined, prefix = "", suffix = "") =>
  r ? { cgst: str(r[`${prefix}cgst${suffix}`] ?? "0"), sgst: str(r[`${prefix}sgst${suffix}`] ?? "0"), igst: str(r[`${prefix}igst${suffix}`] ?? "0") } : undefined;

export async function loadChart(
  conn: Queryable,
  businessId: number
): Promise<Map<string, ChartAccount>> {
  const rows = await select(
    conn,
    `SELECT id, account_code, account_name, account_type, account_subtype,
            is_posting_account, status, requires_division, requires_branch
     FROM acct_chart_of_accounts
     WHERE legal_business_id = ?`,
    [businessId]
  );

  return new Map(
    rows.map((r) => [
      str(r.account_code),
      {
        id: Number(r.id),
        code: str(r.account_code),
        name: str(r.account_name),
        type: str(r.account_type),
        subtype: str(r.account_subtype),
        isPosting: Number(r.is_posting_account) === 1,
        active: str(r.status) === "ACTIVE",
        requiresDivision: Number(r.requires_division) === 1,
        requiresBranch: Number(r.requires_branch) === 1,
      },
    ])
  );
}

export async function buildLedgerDrafts(
  conn: Queryable,
  businessId: number,
  options: { openingDate?: string } = {}
): Promise<LedgerBuild> {
  const chart = await loadChart(conn, businessId);
  const warnings: string[] = [];
  const problems: string[] = [];
  const drafts: JournalDraft[] = [];
  const compat: string[] = [];
  const noted = (gap: string) => { if (!compat.includes(gap)) compat.push(gap); };
  /** Rows from columns or tables a later migration adds (GST, 090): none until it is run, and the gap is noted. */
  const selectOptional = (c: Queryable, sql: string, values: unknown[] = []): Promise<Row[]> =>
    ifNotMigrated(() => select(c, sql, values), () => [] as Row[], noted);

  const codeById = new Map<number, string>();
  for (const a of chart.values()) codeById.set(a.id, a.code);

  const banks = new Map<number, Row>();
  for (const b of await select(
    conn,
    `SELECT id, ownership_type, gl_account_id, account_label
     FROM acct_bank_accounts WHERE legal_business_id = ?`,
    [businessId]
  )) {
    banks.set(Number(b.id), b);
  }

  const cashAccounts = new Map<number, Row>();
  for (const c of await select(
    conn,
    `SELECT id, cash_name, gl_account_id, division_id, branch_id
     FROM acct_cash_accounts WHERE legal_business_id = ?`,
    [businessId]
  )) {
    cashAccounts.set(Number(c.id), c);
  }

  const dims = (division: unknown, branch: unknown): Dimensions => ({
    divisionId: num(division),
    branchId: num(branch),
  });

  /** Resolve where money moved, from a payment row's bank/cash ids and source. */
  function settle(
    label: string,
    source: string | null,
    bankId: unknown,
    cashId: unknown
  ): Settlement | null {
    if (source === "OWNER_PERSONAL") return { kind: "OWNER" };
    if (source === "INVESTOR_BANK" || source === "INVESTOR_CASH") {
      return { kind: "INVESTOR" };
    }

    const bank = bankId === null || bankId === undefined ? null : banks.get(Number(bankId));
    const cash = cashId === null || cashId === undefined ? null : cashAccounts.get(Number(cashId));

    // Sales receipts carry no payment_source: infer from the account used.
    if (source === null && bank && str(bank.ownership_type) === "INVESTOR") {
      return { kind: "INVESTOR" };
    }

    const account = bank ?? cash;
    if (!account) {
      problems.push(`${label}: no bank or cash account recorded`);
      return null;
    }

    const glId = num(account.gl_account_id);
    const code = glId === null ? undefined : codeById.get(glId);
    if (!code) {
      problems.push(
        `${label}: ${bank ? "bank" : "cash"} account "${str(
          bank ? bank.account_label : (cash as Row).cash_name
        )}" has no ledger account mapped`
      );
      return null;
    }

    // A cash drawer belongs to one branch: remember it so the cash line can carry it.
    const drawer = !bank && cash && num(cash.branch_id) !== null ? dims(cash.division_id, cash.branch_id) : undefined;
    return { kind: "ACCOUNT", accountCode: code, ...(drawer ? { drawer } : {}) };
  }

  function add(label: string, build: () => JournalDraft | null) {
    try {
      const draft = build();
      if (draft) drafts.push(draft);
    } catch (error) {
      problems.push(`${label}: ${(error as Error).message}`);
    }
  }

  // ------------------------------------------------------ opening balance
  const batches = await select(
    conn,
    `SELECT id, DATE_FORMAT(opening_date, '%Y-%m-%d') AS opening_date,
            status, description
     FROM acct_opening_balance_batches
     WHERE legal_business_id = ?
       AND status NOT IN ('CANCELLED', 'REJECTED', 'VOID')
     ORDER BY id`,
    [businessId]
  );

  for (const batch of batches) {
    const lines = await select(
      conn,
      `SELECT account_id, division_id, branch_id, debit, credit, notes
       FROM acct_opening_balance_lines
       WHERE legal_business_id = ? AND batch_id = ?
       ORDER BY line_no`,
      [businessId, batch.id]
    );

    add(`Opening balance batch ${batch.id}`, () =>
      openingBalanceEntry({
        id: Number(batch.id),
        date: options.openingDate ?? str(batch.opening_date),
        description: str(batch.description) || "Opening balances",
        lines: lines.map((l) => {
          const code = codeById.get(Number(l.account_id));
          if (!code) throw new Error(`unknown account id ${str(l.account_id)}`);
          return {
            accountCode: code,
            debit: str(l.debit),
            credit: str(l.credit),
            dims: dims(l.division_id, l.branch_id),
            memo: str(l.notes) || "Opening balance",
          };
        }),
      })
    );

    if (str(batch.status) !== "POSTED") {
      warnings.push(
        `Opening balance batch ${str(batch.id)} is ${str(batch.status)}, not posted: ` +
          `it is included here so the books can be reviewed as a whole.`
      );
    }
  }

  // --------------------------------------------------------------- sales
  const sales = await select(
    conn,
    `SELECT s.id, s.invoice_no, DATE_FORMAT(s.invoice_date, '%Y-%m-%d') AS d,
            s.division_id, s.branch_id, s.subtotal, s.discount_amount,
            s.grand_total, s.shipping_charge,
            COALESCE(SUM(l.total_cost), 0) AS cogs,
            COALESCE(SUM(l.cgst_amount), 0) AS cgst, COALESCE(SUM(l.sgst_amount), 0) AS sgst, COALESCE(SUM(l.igst_amount), 0) AS igst,
            COUNT(l.id) AS line_count,
            COUNT(l.total_cost) AS costed_lines
     FROM acct_sales_headers s
     LEFT JOIN acct_sales_lines l
       ON l.legal_business_id = s.legal_business_id
      AND l.sale_id = s.id
     WHERE s.legal_business_id = ? AND s.status = 'POSTED'
     GROUP BY s.id, s.invoice_no, s.invoice_date, s.division_id,
              s.branch_id, s.subtotal, s.discount_amount, s.grand_total, s.shipping_charge
     ORDER BY s.invoice_date, s.id`,
    [businessId]
  );

  const saleShipTax = new Map(
    (await selectOptional(conn, `SELECT id, shipping_cgst, shipping_sgst, shipping_igst FROM acct_sales_headers WHERE legal_business_id = ? AND status = 'POSTED' AND gst_applied = 1`, [businessId]))
      .map((r) => [Number(r.id), r])
  );
  const saleById = new Map<number, Row>();
  for (const s of sales) {
    saleById.set(Number(s.id), s);
    add(`Invoice ${str(s.invoice_no)}`, () => {
      if (Number(s.costed_lines) !== Number(s.line_count)) {
        throw new Error("some lines have no recorded cost");
      }
      return saleInvoiceEntry({
        id: Number(s.id),
        invoiceNo: str(s.invoice_no),
        date: str(s.d),
        dims: dims(s.division_id, s.branch_id),
        subtotal: str(s.subtotal),
        discount: str(s.discount_amount),
        grandTotal: str(s.grand_total),
        shipping: str(s.shipping_charge),
        costOfGoodsSold: str(s.cogs),
        goodsTax: gstOf(s),
        shippingTax: gstOf(saleShipTax.get(Number(s.id)), "shipping_"),
      });
    });
  }

  const receipts = await select(
    conn,
    `SELECT p.id, p.sale_id, DATE_FORMAT(p.payment_date, '%Y-%m-%d') AS d,
            p.amount, p.payment_method, p.bank_account_id, p.cash_account_id
     FROM acct_sales_payments p
     JOIN acct_sales_headers s
       ON s.legal_business_id = p.legal_business_id AND s.id = p.sale_id
     WHERE p.legal_business_id = ? AND p.status = 'RECORDED'
       AND s.status = 'POSTED'
     ORDER BY p.payment_date, p.id`,
    [businessId]
  );

  for (const p of receipts) {
    const sale = saleById.get(Number(p.sale_id));
    const label = `Receipt ${str(p.id)} for invoice ${sale ? str(sale.invoice_no) : str(p.sale_id)}`;
    add(label, () => {
      if (!sale) throw new Error("its invoice is not posted");
      if (str(p.payment_method) === "SET_OFF") return null; // posted once, as the set-off itself
      if (str(p.payment_method) === "EXCHANGE" || str(p.payment_method) === "CREDIT") return null; // CREDIT: customer credit already sits in the books // paid by a returned item: the return already sits in the books
      if (str(p.payment_method) === "DISCOUNT") {
        return salesSettlementDiscountEntry({
          id: Number(p.id),
          invoiceNo: str(sale.invoice_no),
          date: str(p.d),
          amount: str(p.amount),
          dims: dims(sale.division_id, sale.branch_id),
        });
      }
      const settlement = settle(label, null, p.bank_account_id, p.cash_account_id);
      if (!settlement) return null;
      return salesReceiptEntry({
        id: Number(p.id),
        invoiceNo: str(sale.invoice_no),
        date: str(p.d),
        amount: str(p.amount),
        dims: dims(sale.division_id, sale.branch_id),
        settlement,
      });
    });
  }

  // ------------------------------------------- returns, refunds, damages
  const returns = await select(
    conn,
    `SELECT r.id, r.return_no, DATE_FORMAT(r.return_date, '%Y-%m-%d') AS d,
            r.division_id, r.branch_id, r.gross_value, r.refund_value, r.delivery_value,
            s.invoice_no,
            COALESCE(SUM(CASE WHEN l.item_condition = 'RESELLABLE' THEN l.total_cost END), 0) AS restock_cost,
            COALESCE(SUM(CASE WHEN l.item_condition = 'DAMAGED' THEN l.total_cost END), 0) AS damaged_cost
     FROM acct_sales_returns r
     JOIN acct_sales_headers s
       ON s.legal_business_id = r.legal_business_id AND s.id = r.sale_id
     LEFT JOIN acct_sales_return_lines l
       ON l.legal_business_id = r.legal_business_id AND l.return_id = r.id
     WHERE r.legal_business_id = ? AND r.status = 'POSTED'
     GROUP BY r.id, r.return_no, r.return_date, r.division_id, r.branch_id,
              r.gross_value, r.refund_value, r.delivery_value, s.invoice_no
     ORDER BY r.return_date, r.id`,
    [businessId]
  );

  const returnTax = new Map(
    (await selectOptional(conn, `SELECT id, cgst_amount AS cgst, sgst_amount AS sgst, igst_amount AS igst, delivery_tax FROM acct_sales_returns WHERE legal_business_id = ? AND status = 'POSTED'`, [businessId]))
      .map((r) => [Number(r.id), r])
  );
  const returnById = new Map<number, Row>();
  for (const r of returns) {
    returnById.set(Number(r.id), r);
    add(`Return ${str(r.return_no)}`, () =>
      salesReturnEntry({
        id: Number(r.id),
        returnNo: str(r.return_no),
        invoiceNo: str(r.invoice_no),
        date: str(r.d),
        dims: dims(r.division_id, r.branch_id),
        grossValue: str(r.gross_value),
        refundValue: str(r.refund_value),
        deliveryValue: str(r.delivery_value),
        restockCost: str(r.restock_cost),
        damagedCost: str(r.damaged_cost),
        tax: gstOf(returnTax.get(Number(r.id))),
        deliveryTax: returnTax.get(Number(r.id)) ? str(returnTax.get(Number(r.id))!.delivery_tax) : "0",
      })
    );
  }

  const refunds = await select(
    conn,
    `SELECT f.id, f.return_id, DATE_FORMAT(f.refund_date, '%Y-%m-%d') AS d,
            f.amount, f.bank_account_id, f.cash_account_id
     FROM acct_sales_refunds f
     JOIN acct_sales_returns r
       ON r.legal_business_id = f.legal_business_id AND r.id = f.return_id
     WHERE f.legal_business_id = ? AND f.status = 'RECORDED' AND r.status = 'POSTED'
     ORDER BY f.refund_date, f.id`,
    [businessId]
  );

  for (const f of refunds) {
    const ret = returnById.get(Number(f.return_id));
    const label = `Refund ${str(f.id)} for return ${ret ? str(ret.return_no) : str(f.return_id)}`;
    add(label, () => {
      if (!ret) throw new Error("its return is not posted");
      const settlement = settle(label, null, f.bank_account_id, f.cash_account_id);
      if (!settlement) return null;
      return salesRefundEntry({
        id: Number(f.id),
        returnNo: str(ret.return_no),
        date: str(f.d),
        amount: str(f.amount),
        dims: dims(ret.division_id, ret.branch_id),
        settlement,
      });
    });
  }

  // Customer credit: money kept for a customer beyond what they owed, and paid back later.
  let credits: Awaited<ReturnType<typeof select>> = [];
  try {
    credits = await select(
      conn,
      `SELECT k.id, k.customer_id, k.division_id, k.entry_type, DATE_FORMAT(k.entry_date, '%Y-%m-%d') AS d,
              k.amount, k.bank_account_id, k.cash_account_id, c.full_name
       FROM acct_customer_credits k
       JOIN acct_customers c ON c.legal_business_id = k.legal_business_id AND c.id = k.customer_id
       WHERE k.legal_business_id = ? AND k.status = 'RECORDED' AND k.entry_type IN ('RECEIVED', 'REFUNDED')
       ORDER BY k.entry_date, k.id`,
      [businessId]
    );
  } catch (e) {
    if (!isMissingTable(e)) throw e; // migration 082 not run yet: nothing to post
    noted(schemaGap(e));
  }
  for (const k of credits) {
    const received = str(k.entry_type) === "RECEIVED";
    const label = `Customer credit ${str(k.id)} (${received ? "received from" : "paid back to"} ${str(k.full_name)})`;
    add(label, () => {
      const settlement = settle(label, null, k.bank_account_id, k.cash_account_id);
      if (!settlement) return null;
      const input = { id: Number(k.id), customerName: str(k.full_name), date: str(k.d), amount: str(k.amount), dims: dims(k.division_id, null), settlement };
      return received ? customerCreditReceivedEntry(input) : customerCreditRefundEntry(input);
    });
  }

  const damages = await select(
    conn,
    `SELECT id, division_id, branch_id, reason, total_cost,
            DATE_FORMAT(damage_date, '%Y-%m-%d') AS d
     FROM acct_stock_damages
     WHERE legal_business_id = ? AND status = 'POSTED'
     ORDER BY damage_date, id`,
    [businessId]
  );

  for (const m of damages) {
    add(`Stock damage ${str(m.id)}`, () =>
      stockDamageEntry({
        id: Number(m.id),
        date: str(m.d),
        reason: str(m.reason),
        cost: str(m.total_cost),
        dims: dims(m.division_id, m.branch_id),
      })
    );
  }

  const finds = await select(
    conn,
    `SELECT id, division_id, branch_id, total_cost, DATE_FORMAT(find_date, '%Y-%m-%d') AS d
       FROM acct_stock_finds WHERE legal_business_id = ? AND status = 'POSTED' ORDER BY find_date, id`,
    [businessId]
  );
  for (const f of finds) {
    add(`Stock found ${str(f.id)}`, () =>
      stockFindEntry({ id: Number(f.id), date: str(f.d), cost: str(f.total_cost), dims: dims(f.division_id, f.branch_id) })
    );
  }

  // Opening stock without bills (migration 122; none before it is run). A zero-value entry has nothing to post.
  const openings = await selectOptional(
    conn,
    `SELECT id, entry_no, division_id, branch_id, brought_by, CAST(total_cost AS CHAR) AS total_cost, DATE_FORMAT(entry_date, '%Y-%m-%d') AS d
       FROM acct_opening_stock WHERE legal_business_id = ? AND status = 'POSTED' AND total_cost > 0 ORDER BY entry_date, id`,
    [businessId]
  );
  for (const o of openings) {
    add(`Opening stock ${str(o.entry_no)}`, () =>
      openingStockEntry({ id: Number(o.id), entryNo: str(o.entry_no), date: str(o.d), cost: str(o.total_cost), byInvestor: str(o.brought_by) === "INVESTOR", dims: dims(o.division_id, o.branch_id) })
    );
  }

  // ----------------------------------------------------------- purchases
  const purchases = await select(
    conn,
    `SELECT h.id, h.purchase_no, h.division_id,
            DATE_FORMAT(COALESCE(h.received_date, h.invoice_date), '%Y-%m-%d') AS d,
            COALESCE(SUM(l.line_amount), 0) AS total,
            COALESCE(SUM(CASE WHEN l.itc_eligible = 1 THEN l.cgst_amount ELSE 0 END), 0) AS cgst,
            COALESCE(SUM(CASE WHEN l.itc_eligible = 1 THEN l.sgst_amount ELSE 0 END), 0) AS sgst,
            COALESCE(SUM(CASE WHEN l.itc_eligible = 1 THEN l.igst_amount ELSE 0 END), 0) AS igst
     FROM acct_purchase_headers h
     LEFT JOIN acct_purchase_lines l
       ON l.legal_business_id = h.legal_business_id AND l.purchase_id = h.id
     WHERE h.legal_business_id = ? AND h.status = 'POSTED'
     GROUP BY h.id, h.purchase_no, h.division_id, h.received_date, h.invoice_date
     ORDER BY COALESCE(h.received_date, h.invoice_date), h.id`,
    [businessId]
  );

  const purchaseById = new Map<number, Row>();
  for (const h of purchases) {
    purchaseById.set(Number(h.id), h);
    add(`Purchase ${str(h.purchase_no)}`, () =>
      purchaseReceiptEntry({
        id: Number(h.id),
        purchaseNo: str(h.purchase_no),
        date: str(h.d),
        dims: dims(h.division_id, null),
        total: str(h.total),
        credit: gstOf(h),
      })
    );
  }

  // A payment made to a supplier in one amount is saved as parts (one per bill) sharing a batch number.
  // The books get ONE entry for it, so the bank statement line matches one book line.
  // Without the batch column (migration 075 not run yet) every payment is its own entry, as before.
  const paymentSql = (withBatch: boolean) =>
    `SELECT p.id, p.payment_no, p.purchase_id, p.division_id,
            DATE_FORMAT(p.payment_date, '%Y-%m-%d') AS d, p.amount,
            p.payment_method, p.payment_source,
            p.source_bank_account_id, p.source_cash_account_id${withBatch ? `, p.batch_no,
            CASE WHEN p.batch_no IS NULL THEN 0 ELSE EXISTS (
              SELECT 1 FROM acct_purchase_payments x
               WHERE x.legal_business_id = p.legal_business_id AND x.batch_no = p.batch_no AND x.status = 'DRAFT'
            ) END AS batch_open` : ""}
     FROM acct_purchase_payments p
     JOIN acct_purchase_headers h
       ON h.legal_business_id = p.legal_business_id AND h.id = p.purchase_id
     WHERE p.legal_business_id = ? AND p.status = 'VERIFIED'
       AND h.status = 'POSTED'
     ORDER BY p.payment_date, p.id`;
  // The confirmed parts and "is any part still unconfirmed" come from ONE statement, so both are read from the
  // same moment (review D1-01): a part confirmed between two separate reads can no longer leave a batch posted
  // with only some of its amount. Only a missing batch column (075 not run) falls back.
  const purchasePayments: Row[] = await ifNotMigrated(
    () => select(conn, paymentSql(true), [businessId]),
    () => select(conn, paymentSql(false), [businessId]),
    noted
  );
  const unfinishedBatches = new Set(purchasePayments.filter((r) => Number(r.batch_open) === 1).map((r) => str(r.batch_no)));

  const batchTotals = new Map<string, bigint>();
  const batchLead = new Map<string, number>();
  for (const p of purchasePayments) {
    const key = p.batch_no ? str(p.batch_no) : "";
    if (!key) continue;
    batchTotals.set(key, (batchTotals.get(key) ?? 0n) + parseMoney(str(p.amount)));
    if (!batchLead.has(key)) batchLead.set(key, Number(p.id));
  }

  for (const p of purchasePayments) {
    const batch = p.batch_no ? str(p.batch_no) : "";
    if (batch && batchLead.get(batch) !== Number(p.id)) continue; // posted together with its first part
    if (batch && unfinishedBatches.has(batch)) {
      warnings.push(`Supplier payment ${batch}: some parts are not confirmed yet, so none of it is in the books yet.`);
      continue;
    }
    const label = `Supplier payment ${batch || str(p.payment_no)}`;
    if (str(p.payment_method) === "CASH" && p.source_bank_account_id !== null) {
      warnings.push(
        `${label}: method is CASH but it was paid from a bank account. ` +
          `Posts the same, but the record should be corrected.`
      );
    }
    add(label, () => {
      if (str(p.payment_method) === "SET_OFF") return null; // posted once, as the set-off itself
      const settlement = settle(
        label,
        str(p.payment_source),
        p.source_bank_account_id,
        p.source_cash_account_id
      );
      if (!settlement) return null;
      return purchasePaymentEntry({
        id: Number(p.id),
        paymentNo: batch || str(p.payment_no),
        date: str(p.d),
        amount: batch ? formatMoney(batchTotals.get(batch) ?? 0n) : str(p.amount),
        dims: dims(p.division_id, null),
        settlement,
      });
    });
  }

  // ------------------------------------------- supplier / customer set-offs
  const setoffs = await select(
    conn,
    `SELECT o.id, o.setoff_no, DATE_FORMAT(o.setoff_date, '%Y-%m-%d') AS d,
            s.supplier_name, c.full_name AS customer_name
     FROM acct_party_setoffs o
     JOIN acct_suppliers s ON s.id = o.supplier_id
     JOIN acct_customers c ON c.id = o.customer_id
     WHERE o.legal_business_id = ? AND o.status = 'RECORDED'
     ORDER BY o.id`,
    [businessId]
  );
  for (const o of setoffs) {
    const saleParts = await select(
      conn,
      `SELECT h.division_id, h.branch_id, SUM(l.amount) AS amount
       FROM acct_party_setoff_lines l
       JOIN acct_sales_headers h ON h.id = l.doc_id
       WHERE l.setoff_id = ? AND l.side = 'SALE'
       GROUP BY h.division_id, h.branch_id`,
      [Number(o.id)]
    );
    const purchaseParts = await select(
      conn,
      `SELECT h.division_id, SUM(l.amount) AS amount
       FROM acct_party_setoff_lines l
       JOIN acct_purchase_headers h ON h.id = l.doc_id
       WHERE l.setoff_id = ? AND l.side = 'PURCHASE'
       GROUP BY h.division_id`,
      [Number(o.id)]
    );
    add(`Set-off ${str(o.setoff_no)}`, () =>
      partySetoffEntry({
        id: Number(o.id),
        setoffNo: str(o.setoff_no),
        date: str(o.d),
        partyName: str(o.supplier_name) === str(o.customer_name) ? str(o.supplier_name) : `${str(o.supplier_name)} / ${str(o.customer_name)}`,
        payableParts: purchaseParts.map((r) => ({ amount: str(r.amount), dims: dims(r.division_id, null) })),
        receivableParts: saleParts.map((r) => ({ amount: str(r.amount), dims: dims(r.division_id, r.branch_id) })),
      })
    );
  }

  // ------------------------------------------------------- staff advances
  const advances = await select(
    conn,
    `SELECT a.id, a.advance_no, a.amount, a.paid_from, a.bank_account_id, a.cash_account_id,
            DATE_FORMAT(a.given_on, '%Y-%m-%d') AS d, e.full_name, e.division_id, e.branch_id
     FROM acct_staff_advances a JOIN acct_employees e ON e.id = a.employee_id
     WHERE a.legal_business_id = ? ORDER BY a.given_on, a.id`,
    [businessId]
  );
  for (const a of advances) {
    const label = `Staff advance ${str(a.advance_no)}`;
    add(label, () => {
      // A bank advance: business bank, or an investor's bank (worked out from who owns the bank).
      const settlement = settle(label, str(a.paid_from) === "BANK" ? null : "BUSINESS_CASH", a.bank_account_id, a.cash_account_id);
      if (!settlement) return null;
      return staffAdvanceEntry({
        id: Number(a.id), advanceNo: str(a.advance_no), employeeName: str(a.full_name), date: str(a.d), amount: str(a.amount),
        dims: dims(a.division_id, a.branch_id), settlement,
      });
    });
  }

  // --------------------------------------------------- owner money in / out
  const ownerMoney = await selectOptional(
    conn,
    `SELECT id, entry_no, direction, account_kind, bank_account_id, cash_account_id, note,
            DATE_FORMAT(entry_date, '%Y-%m-%d') AS d, amount
     FROM acct_owner_money WHERE legal_business_id = ? ORDER BY entry_date, id`,
    [businessId]
  ); // none before migration 037 is run; any other failure stops the run
  for (const o of ownerMoney) {
    const label = `Owner money ${str(o.entry_no)}`;
    add(label, () => {
      const settlement = settle(label, str(o.account_kind) === "BANK" ? "BUSINESS_BANK" : "BUSINESS_CASH", o.bank_account_id, o.cash_account_id);
      if (!settlement) return null;
      return ownerMoneyEntry({
        id: Number(o.id), entryNo: str(o.entry_no), direction: str(o.direction) === "OUT" ? "OUT" : "IN", date: str(o.d),
        amount: str(o.amount), note: str(o.note), dims: dims(null, null), settlement,
      });
    });
  }

  /*
   * ------------------------------------ income tax paid from the business (tracker 1.61 part C, 16 Dec 2026)
   * Author: Ravi Shanker Vidapalapati. Only challans saying they were paid from a business bank account or cash
   * drawer; the owner's own money is not a business movement. Before migration 137 the column does not exist: none,
   * and the gap is noted (the integrity check lists such challans as "paid from not recorded").
   */
  const challans = await selectOptional(
    conn,
    `SELECT id, kind, paid_from, bank_account_id, cash_account_id, challan_serial, amount, DATE_FORMAT(paid_on, '%Y-%m-%d') AS d
     FROM acct_tax_challans
     WHERE legal_business_id = ? AND status = 'ACTIVE' AND paid_from IN ('BUSINESS_BANK', 'BUSINESS_CASH') ORDER BY paid_on, id`,
    [businessId]
  );
  for (const c of challans) {
    const label = `Income tax payment ${str(c.id)}`;
    add(label, () => {
      const settlement = settle(label, str(c.paid_from), str(c.paid_from) === "BUSINESS_BANK" ? c.bank_account_id : null, str(c.paid_from) === "BUSINESS_CASH" ? c.cash_account_id : null);
      if (!settlement) return null;
      return taxChallanEntry({ id: Number(c.id), date: str(c.d), amount: str(c.amount), kind: str(c.kind), serial: str(c.challan_serial), settlement });
    });
  }

  /*
   * ------------------------------------ chit funds run by the business (1 Jan 2027, migration 159)
   * Author: Ravi Shanker Vidapalapati. Recorded lifts and receipts of the company's chit groups, in the group's
   * division. Before 159 the tables do not exist: none (selectOptional).
   */
  const chitLifts = await selectOptional(
    conn,
    `SELECT l.id, l.lift_no, DATE_FORMAT(l.lift_date, '%Y-%m-%d') AS d, l.payout_amount, l.set_off_amount, l.month_dues,
            l.paid_from, l.bank_account_id, l.cash_account_id, g.group_name, g.division_id, m.member_name
     FROM acct_chit_lifts l
     JOIN acct_chit_groups g ON g.legal_business_id = l.legal_business_id AND g.id = l.group_id
     JOIN acct_chit_members m ON m.legal_business_id = l.legal_business_id AND m.id = l.member_id
     WHERE l.legal_business_id = ? AND l.status = 'RECORDED' ORDER BY l.lift_date, l.id`,
    [businessId]
  );
  /*
   * Change (2 Jan 2027, owner 2 Jan 13:31, migration 161), Ravi Shanker Vidapalapati: a group run for the chit holder
   * (only the fee is income, the rest is held for the holder) and a ticket held by one of the business's own divisions
   * (paid in and received inside the books). Read separately, so before 161 every lift still posts as before.
   * Before: every lift's leftover was income and every payout left a bank or drawer.
   */
  const chitExtra = new Map<number, Row>();
  for (const x of await selectOptional(
    conn,
    `SELECT l.id, l.paid_from, l.fee_amount, g.run_for, m.held_by_division_id
       FROM acct_chit_lifts l
       JOIN acct_chit_groups g ON g.legal_business_id = l.legal_business_id AND g.id = l.group_id
       JOIN acct_chit_members m ON m.legal_business_id = l.legal_business_id AND m.id = l.member_id
      WHERE l.legal_business_id = ? AND l.status = 'RECORDED'`,
    [businessId]
  )) chitExtra.set(Number(x.id), x);
  for (const l of chitLifts) {
    const label = `Chit lift ${str(l.lift_no)}`;
    add(label, () => {
      const x = chitExtra.get(Number(l.id));
      const own = str(l.paid_from) === "OWN_DIVISION";
      if (own && (!x || x.held_by_division_id == null)) throw new Error(`${label}: paid inside the books, but the ticket is not held by one of our divisions`);
      const holder = x && str(x.run_for) === "HOLDER";
      if (holder && x.fee_amount == null) throw new Error(`${label}: run for the chit holder, but its fee is missing`);
      const bank = str(l.paid_from) === "BANK";
      const settlement = own ? null : settle(label, bank ? "BANK" : "CASH", bank ? l.bank_account_id : null, bank ? null : l.cash_account_id);
      if (!own && !settlement) return null;
      return chitLiftEntry({
        id: Number(l.id), liftNo: str(l.lift_no), groupName: str(l.group_name), memberName: str(l.member_name), date: str(l.d),
        payout: str(l.payout_amount), setOff: str(l.set_off_amount), dues: str(l.month_dues), dims: dims(l.division_id, null), settlement,
        ownDivisionId: own ? Number(x?.held_by_division_id) : null, holderFee: holder ? str(x?.fee_amount) : null,
      });
    });
  }
  const chitReceipts = await selectOptional(
    conn,
    `SELECT r.id, r.receipt_no, r.month_no, DATE_FORMAT(r.receipt_date, '%Y-%m-%d') AS d, r.amount, r.paid_into,
            r.bank_account_id, r.cash_account_id, g.group_name, g.division_id, m.member_name
     FROM acct_chit_receipts r
     JOIN acct_chit_groups g ON g.legal_business_id = r.legal_business_id AND g.id = r.group_id
     JOIN acct_chit_members m ON m.legal_business_id = r.legal_business_id AND m.id = r.member_id
     WHERE r.legal_business_id = ? AND r.status = 'RECORDED' ORDER BY r.receipt_date, r.id`,
    [businessId]
  );
  const ownTicket = new Map<number, number>();
  for (const x of await selectOptional(
    conn,
    `SELECT id, held_by_division_id FROM acct_chit_members WHERE legal_business_id = ? AND held_by_division_id IS NOT NULL`,
    [businessId]
  )) ownTicket.set(Number(x.id), Number(x.held_by_division_id));
  const chitReceiptMember = new Map<number, number>();
  for (const x of await selectOptional(conn, `SELECT id, member_id FROM acct_chit_receipts WHERE legal_business_id = ? AND paid_into = 'OWN_DIVISION'`, [businessId])) {
    chitReceiptMember.set(Number(x.id), Number(x.member_id));
  }
  for (const r of chitReceipts) {
    const label = `Chit receipt ${str(r.receipt_no)}`;
    add(label, () => {
      const own = str(r.paid_into) === "OWN_DIVISION";
      const ownDivision = own ? ownTicket.get(chitReceiptMember.get(Number(r.id)) ?? 0) ?? null : null;
      if (own && ownDivision === null) throw new Error(`${label}: paid inside the books, but the ticket is not held by one of our divisions`);
      const bank = str(r.paid_into) === "BANK";
      const settlement = own ? null : settle(label, bank ? "BANK" : "CASH", bank ? r.bank_account_id : null, bank ? null : r.cash_account_id);
      if (!own && !settlement) return null;
      return chitReceiptEntry({
        id: Number(r.id), receiptNo: str(r.receipt_no), groupName: str(r.group_name), memberName: str(r.member_name), monthNo: Number(r.month_no),
        date: str(r.d), amount: str(r.amount), dims: dims(r.division_id, null), settlement, ownDivisionId: ownDivision,
      });
    });
  }
  // Money returned to chit members (2 Jan 2027, migration 162). Before 162 the table does not exist: none.
  for (const f of await selectOptional(
    conn,
    `SELECT f.id, f.refund_no, DATE_FORMAT(f.refund_date, '%Y-%m-%d') AS d, f.amount, f.paid_from, f.bank_account_id, f.cash_account_id, f.member_id,
            g.group_name, g.division_id, m.member_name
       FROM acct_chit_refunds f
       JOIN acct_chit_groups g ON g.legal_business_id = f.legal_business_id AND g.id = f.group_id
       JOIN acct_chit_members m ON m.legal_business_id = f.legal_business_id AND m.id = f.member_id
      WHERE f.legal_business_id = ? AND f.status = 'RECORDED' ORDER BY f.refund_date, f.id`,
    [businessId]
  )) {
    const label = `Chit refund ${str(f.refund_no)}`;
    add(label, () => {
      const own = str(f.paid_from) === "OWN_DIVISION";
      const ownDivision = own ? ownTicket.get(Number(f.member_id)) ?? null : null;
      if (own && ownDivision === null) throw new Error(`${label}: returned inside the books, but the ticket is not held by one of our divisions`);
      const bank = str(f.paid_from) === "BANK";
      const settlement = own ? null : settle(label, bank ? "BANK" : "CASH", bank ? f.bank_account_id : null, bank ? null : f.cash_account_id);
      if (!own && !settlement) return null;
      return chitRefundEntry({ id: Number(f.id), refundNo: str(f.refund_no), groupName: str(f.group_name), memberName: str(f.member_name), date: str(f.d), amount: str(f.amount), dims: dims(f.division_id, null), settlement, ownDivisionId: ownDivision });
    });
  }
  // Money transferred to the chit holder (2 Jan 2027, migration 161). Before 161 the table does not exist: none.
  for (const h of await selectOptional(
    conn,
    `SELECT h.id, h.payment_no, DATE_FORMAT(h.payment_date, '%Y-%m-%d') AS d, h.amount, h.paid_from, h.bank_account_id, h.cash_account_id,
            g.group_name, g.division_id
       FROM acct_chit_holder_payments h
       JOIN acct_chit_groups g ON g.legal_business_id = h.legal_business_id AND g.id = h.group_id
      WHERE h.legal_business_id = ? AND h.status = 'RECORDED' ORDER BY h.payment_date, h.id`,
    [businessId]
  )) {
    const label = `Chit holder payment ${str(h.payment_no)}`;
    add(label, () => {
      const bank = str(h.paid_from) === "BANK";
      const settlement = settle(label, bank ? "BANK" : "CASH", bank ? h.bank_account_id : null, bank ? null : h.cash_account_id);
      if (!settlement) return null;
      return chitHolderPaymentEntry({ id: Number(h.id), paymentNo: str(h.payment_no), groupName: str(h.group_name), date: str(h.d), amount: str(h.amount), dims: dims(h.division_id, null), settlement });
    });
  }

  // ------------------------------------ investor money received / paid back
  const fundingSql = (treatment: string) =>
    `SELECT t.id, t.transaction_no, t.transaction_type, t.bank_account_id, t.cash_account_id, t.amount, ${treatment} AS return_treatment,
            DATE_FORMAT(t.transaction_date, '%Y-%m-%d') AS d, a.agreement_no, a.funding_type, a.division_id, a.branch_id
     FROM acct_funding_transactions t
     JOIN acct_funding_agreements a ON a.legal_business_id = t.legal_business_id AND a.id = t.agreement_id
     WHERE t.legal_business_id = ? AND t.status = 'VERIFIED' ORDER BY t.transaction_date, t.id`;
  const funding = await ifNotMigrated(
    () => select(conn, fundingSql("t.return_treatment"), [businessId]),
    () => select(conn, fundingSql("NULL"), [businessId]), // before migration 047 is run
    noted
  );
  for (const f of funding) {
    const label = `Funding ${str(f.transaction_no)}`;
    add(label, () => {
      const type = str(f.transaction_type);
      const treatment = str(f.return_treatment);
      if (type === "RETURN_PAID" && treatment !== "PROFIT_SHARE" && treatment !== "COST") throw new Error("a return paid to an investor needs 'share of profit' or 'cost' chosen (migration 047)");
      const settlement = settle(label, str(f.bank_account_id) ? "BUSINESS_BANK" : "BUSINESS_CASH", f.bank_account_id, f.cash_account_id);
      if (!settlement) return null;
      return fundingReceiptEntry({
        id: Number(f.id), txNo: str(f.transaction_no), kind: type === "PRINCIPAL_REPAID" ? "REPAID" : type === "RETURN_PAID" ? (treatment === "COST" ? "RETURN_COST" : "RETURN_SHARE") : "RECEIVED", date: str(f.d),
        amount: str(f.amount), agreementNo: str(f.agreement_no), dims: dims(f.division_id, f.branch_id), settlement, loan: str(f.funding_type) === "LOAN",
      });
    });
  }

  // ------------------------------------------------- GST paid (090)
  const gstPayments = await selectOptional(
    conn,
    `SELECT id, payment_no, DATE_FORMAT(paid_on, '%Y-%m-%d') AS d, settled_cgst, settled_sgst, settled_igst,
            itc_cgst, itc_sgst, itc_igst, rcm_cash, composition_tax, interest_fee, cash_total, paid_from, bank_account_id, cash_account_id
       FROM acct_gst_payments WHERE legal_business_id = ? AND status = 'ACTIVE' ORDER BY paid_on, id`,
    [businessId]
  );
  for (const g of gstPayments) {
    const label = `GST paid ${str(g.payment_no)}`;
    add(label, () => {
      const settlement = settle(label, str(g.paid_from) === "CASH" ? "BUSINESS_CASH" : "BUSINESS_BANK", g.bank_account_id, g.cash_account_id);
      if (!settlement) return null;
      return gstPaymentEntry({
        id: Number(g.id), paymentNo: str(g.payment_no), date: str(g.d), dims: dims(null, null),
        settled: gstOf(g, "settled_")!, credit: gstOf(g, "itc_")!, rcmCash: str(g.rcm_cash), compositionTax: str(g.composition_tax),
        interestFee: str(g.interest_fee), cashTotal: str(g.cash_total), settlement,
      });
    });
  }

  // ------------------------------------------- cash taken away at closing
  const takenRows = await ifNotMigrated(
    () => select(
      conn,
      `SELECT id, cash_account_id, taken_to, taken_bank_id, taken_cash_id, taken_out, DATE_FORMAT(closing_date, '%Y-%m-%d') AS d
       FROM acct_cash_closings WHERE legal_business_id = ? AND taken_out > 0 AND taken_to IS NOT NULL ORDER BY closing_date, id`,
      [businessId]
    ),
    // before migration 076 (no taken_cash_id) or before 039 (no taken_to at all); other failures stop the run
    () => selectOptional(
      conn,
      `SELECT id, cash_account_id, taken_to, taken_bank_id, NULL AS taken_cash_id, taken_out, DATE_FORMAT(closing_date, '%Y-%m-%d') AS d
       FROM acct_cash_closings WHERE legal_business_id = ? AND taken_out > 0 AND taken_to IS NOT NULL ORDER BY closing_date, id`,
      [businessId]
    ),
    noted
  );
  for (const t of takenRows) {
    const label = `Cash taken ${str(t.d)}`;
    add(label, () => {
      const cash = settle(label, "BUSINESS_CASH", null, t.cash_account_id);
      if (!cash) return null;
      const kind = str(t.taken_to);
      const to = kind === "BANK" ? "BANK" : kind === "CASH" ? "CASH" : "OWNER";
      const target =
        to === "BANK" ? settle(label, "BUSINESS_BANK", t.taken_bank_id, null)
        : to === "CASH" ? settle(label, "BUSINESS_CASH", null, t.taken_cash_id)
        : null;
      if (to !== "OWNER" && !target) return null;
      const drawer = cashAccounts.get(Number(t.cash_account_id));
      return cashTakenEntry({
        id: Number(t.id), date: str(t.d), amount: str(t.taken_out), to, dims: dims(drawer?.division_id, drawer?.branch_id), cash, target,
      });
    });
  }

  // ------------------------------------- cash deposited to the bank (131)
  for (const c of await selectOptional(conn,
    `SELECT id, deposit_no, cash_account_id, bank_account_id, amount, DATE_FORMAT(deposit_date, '%Y-%m-%d') AS d
       FROM acct_cash_deposits WHERE legal_business_id = ? AND status = 'ACTIVE' ORDER BY deposit_date, id`, [businessId])) {
    const label = `Cash deposit ${str(c.deposit_no)}`;
    add(label, () => {
      const cash = settle(label, "BUSINESS_CASH", null, c.cash_account_id);
      const bank = settle(label, "BUSINESS_BANK", c.bank_account_id, null);
      if (!cash || !bank) return null;
      const drawer = cashAccounts.get(Number(c.cash_account_id));
      return cashDepositEntry({ id: Number(c.id), depositNo: str(c.deposit_no), date: str(c.d), amount: str(c.amount), dims: dims(drawer?.division_id, drawer?.branch_id), cash, bank });
    });
  }

  // ------------------------------------- change settled by UPI on a cash payment (116)
  for (const c of await selectOptional(conn,
    `SELECT id, cash_account_id, bank_account_id, direction, amount, source_type, source_id, DATE_FORMAT(moved_on, '%Y-%m-%d') AS d
       FROM acct_change_settlements cs WHERE legal_business_id = ? AND ${liveChangeSql("cs")} ORDER BY moved_on, id`, [businessId])) {
    const label = `Change by UPI ${str(c.d)}`;
    add(label, () => {
      const cash = settle(label, "BUSINESS_CASH", null, c.cash_account_id);
      const bank = settle(label, "BUSINESS_BANK", c.bank_account_id, null);
      if (!cash || !bank) return null;
      const drawer = cashAccounts.get(Number(c.cash_account_id));
      return changeSettlementEntry({
        id: Number(c.id), date: str(c.d), amount: str(c.amount), direction: str(c.direction) === "BANK_TO_CASH" ? "BANK_TO_CASH" : "CASH_TO_BANK",
        dims: dims(drawer?.division_id, drawer?.branch_id), cash, bank, ref: `${str(c.source_type).toLowerCase().replace(/_/g, " ")} ${str(c.source_id)}`,
      });
    });
  }

  // ----------------------------------------- fixed assets and depreciation
  const assets = await select(
    conn,
    `SELECT id, asset_no, asset_name, division_id, paid_from, bank_account_id, cash_account_id, status,
            DATE_FORMAT(purchase_date, '%Y-%m-%d') AS d, cost,
            DATE_FORMAT(disposed_on, '%Y-%m-%d') AS disposed_d, proceeds,
            proceeds_bank_account_id, proceeds_cash_account_id,
            COALESCE((SELECT SUM(x.amount) FROM acct_asset_depreciation x WHERE x.asset_id = acct_fixed_assets.id), 0) AS accumulated
     FROM acct_fixed_assets WHERE legal_business_id = ? ORDER BY id`,
    [businessId]
  );
  for (const a of assets) {
    const label = `Asset ${str(a.asset_no)}`;
    if (str(a.paid_from) !== "EARLIER") {
      add(label, () => {
        const settlement = settle(label, str(a.paid_from) === "BANK" ? "BUSINESS_BANK" : "BUSINESS_CASH", a.bank_account_id, a.cash_account_id);
        if (!settlement) return null;
        return fixedAssetPurchaseEntry({
          id: Number(a.id), assetNo: str(a.asset_no), name: str(a.asset_name), date: str(a.d), cost: str(a.cost),
          dims: dims(a.division_id, null), settlement,
        });
      });
    }
    if (str(a.status) === "DISPOSED") {
      add(`${label} disposal`, () => {
        const hasProceeds = Number(a.proceeds) > 0;
        const settlement = hasProceeds
          ? settle(`${label} disposal`, a.proceeds_bank_account_id ? "BUSINESS_BANK" : "BUSINESS_CASH", a.proceeds_bank_account_id, a.proceeds_cash_account_id)
          : null;
        if (hasProceeds && !settlement) return null;
        return assetDisposalEntry({
          id: Number(a.id), assetNo: str(a.asset_no), name: str(a.asset_name), date: str(a.disposed_d), cost: str(a.cost),
          accumulated: str(a.accumulated), proceeds: str(a.proceeds), dims: dims(a.division_id, null), proceedsSettlement: settlement,
        });
      });
    }
  }
  const depRuns = await select(
    conn,
    `SELECT id, division_id, period, total, DATE_FORMAT(LAST_DAY(CONCAT(period, '-01')), '%Y-%m-%d') AS d
     FROM acct_asset_dep_runs WHERE legal_business_id = ? AND total > 0 ORDER BY period, id`,
    [businessId]
  );
  for (const r of depRuns) {
    add(`Depreciation ${str(r.period)}`, () =>
      assetDepreciationEntry({ id: Number(r.id), period: str(r.period), date: str(r.d), total: str(r.total), dims: dims(r.division_id, null) })
    );
  }

  // ------------------------------------------------------------ expenses
  const expenses = await select(
    conn,
    `SELECT id, expense_no, division_id, branch_id, category, is_setup_cost, description,
            DATE_FORMAT(expense_date, '%Y-%m-%d') AS d, amount
     FROM acct_expenses
     WHERE legal_business_id = ? AND status = 'CONFIRMED'
     ORDER BY expense_date, id`,
    [businessId]
  );

  const expenseGst = new Map(
    (await selectOptional(conn, `SELECT id, gst_mode, cgst_amount AS cgst, sgst_amount AS sgst, igst_amount AS igst FROM acct_expenses WHERE legal_business_id = ? AND status = 'CONFIRMED' AND gst_mode <> 'NONE'`, [businessId]))
      .map((r) => [Number(r.id), r])
  );
  // Salaries split across branches by days worked (migration 110).
  const expenseShares = new Map<number, Array<{ dims: ReturnType<typeof dims>; amount: string }>>();
  for (const sh of await selectOptional(conn, `SELECT expense_id, division_id, branch_id, amount FROM acct_expense_shares WHERE legal_business_id = ? ORDER BY id`, [businessId])) {
    const list = expenseShares.get(Number(sh.expense_id)) ?? [];
    list.push({ dims: dims(sh.division_id, sh.branch_id), amount: str(sh.amount) });
    expenseShares.set(Number(sh.expense_id), list);
  }
  // 2 Jan 2027 (owner 19:33): expenses for a chitti run for the chit holder come out of the holder's money. Read
  // separately (migrations 161 and 162), so before they are run every expense posts as before.
  const chargedToHolder = new Set(
    (await selectOptional(conn,
      `SELECT e.id FROM acct_expenses e JOIN acct_chit_groups g ON g.legal_business_id = e.legal_business_id AND g.id = e.chit_group_id
        WHERE e.legal_business_id = ? AND e.status = 'CONFIRMED' AND g.run_for = 'HOLDER'`, [businessId])).map((r) => Number(r.id))
  );
  const expenseById = new Map<number, Row>();
  for (const e of expenses) {
    const eg = expenseGst.get(Number(e.id));
    const gst = eg ? { mode: str(eg.gst_mode) as "ITC" | "RCM", amounts: gstOf(eg)! } : undefined;
    // With GST claimed back, the cost (and a set-up asset) is the bill less that GST.
    const netAmount = gst?.mode === "ITC" ? formatMoney(parseMoney(str(e.amount)) - parseMoney(gst.amounts.cgst) - parseMoney(gst.amounts.sgst) - parseMoney(gst.amounts.igst)) : str(e.amount);
    expenseById.set(Number(e.id), e);
    add(`Expense ${str(e.expense_no)}`, () =>
      expenseEntry({
        id: Number(e.id),
        expenseNo: str(e.expense_no),
        date: str(e.d),
        category: str(e.category),
        description: str(e.description),
        amount: str(e.amount),
        dims: dims(e.division_id, e.branch_id),
        isSetupCost: Number(e.is_setup_cost) === 1,
        gst,
        shares: expenseShares.get(Number(e.id)),
        chargedToChitHolder: chargedToHolder.has(Number(e.id)),
      })
    );
    if (Number(e.is_setup_cost) === 1) {
      add(`Set-up cost ${str(e.expense_no)}`, () =>
        setupCapitalisationEntry({
          id: Number(e.id),
          expenseNo: str(e.expense_no),
          date: str(e.d),
          amount: netAmount,
          dims: dims(e.division_id, e.branch_id),
        })
      );
    }
  }

  const expensePayments = await select(
    conn,
    `SELECT p.id, p.expense_id, DATE_FORMAT(p.payment_date, '%Y-%m-%d') AS d,
            p.amount, p.payment_method, p.payment_source, p.bank_account_id, p.cash_account_id
     FROM acct_expense_payments p
     JOIN acct_expenses e
       ON e.legal_business_id = p.legal_business_id AND e.id = p.expense_id
     WHERE p.legal_business_id = ? AND p.status = 'RECORDED'
       AND e.status = 'CONFIRMED'
     ORDER BY p.payment_date, p.id`,
    [businessId]
  );

  for (const p of expensePayments) {
    const expense = expenseById.get(Number(p.expense_id));
    const label = `Expense payment ${str(p.id)}`;
    add(label, () => {
      if (!expense) throw new Error("its expense is not confirmed");
      // Part of a salary settled by taking back an advance: no cash or bank moves.
      const settlement: Settlement | null = str(p.payment_method) === "ADVANCE"
        ? { kind: "ACCOUNT", accountCode: ACCOUNT.STAFF_ADVANCES }
        : settle(
        label,
        str(p.payment_source),
        p.bank_account_id,
        p.cash_account_id
      );
      if (!settlement) return null;
      return expensePaymentEntry({
        id: Number(p.id),
        expenseNo: str(expense.expense_no),
        date: str(p.d),
        amount: str(p.amount),
        dims: dims(expense.division_id, expense.branch_id),
        settlement,
      });
    });
  }

  // --------------------------------------------------- refundable deposits
  const deposits = await select(
    conn,
    `SELECT t.id, t.transaction_type, DATE_FORMAT(t.transaction_date, '%Y-%m-%d') AS d,
            t.amount, t.payment_source, t.bank_account_id, t.cash_account_id,
            a.advance_no, a.division_id, a.branch_id
     FROM acct_advance_transactions t
     JOIN acct_advances a
       ON a.legal_business_id = t.legal_business_id AND a.id = t.advance_id
     WHERE t.legal_business_id = ? AND t.status = 'CONFIRMED'
     ORDER BY t.transaction_date, t.id`,
    [businessId]
  );

  for (const t of deposits) {
    const type = str(t.transaction_type);
    const label = `Advance ${str(t.advance_no)} ${type}`;

    if (type !== "ADVANCE_PAID" && type !== "REFUND_RECEIVED") {
      problems.push(`${label}: no ledger rule defined yet for ${type}`);
      continue;
    }

    add(label, () => {
      const settlement = settle(
        label,
        t.payment_source === null ? null : str(t.payment_source),
        t.bank_account_id,
        t.cash_account_id
      );
      if (!settlement) return null;
      const input = {
        id: Number(t.id),
        advanceNo: str(t.advance_no),
        date: str(t.d),
        amount: str(t.amount),
        dims: dims(t.division_id, t.branch_id),
        settlement,
      };
      return type === "ADVANCE_PAID"
        ? depositPaidEntry(input)
        : depositRefundEntry(input);
    });
  }

  // ----------------------------- supplier returns, refunds, free stock
  const supplierReturns = await select(
    conn,
    `SELECT id, return_no, division_id, cost_value, agreed_value,
            DATE_FORMAT(return_date, '%Y-%m-%d') AS d
     FROM acct_supplier_returns
     WHERE legal_business_id = ? AND status = 'POSTED'
     ORDER BY return_date, id`,
    [businessId]
  );

  const supplierReturnCredit = new Map(
    (await selectOptional(conn, `SELECT id, itc_cgst AS cgst, itc_sgst AS sgst, itc_igst AS igst FROM acct_supplier_returns WHERE legal_business_id = ? AND status = 'POSTED'`, [businessId]))
      .map((r) => [Number(r.id), r])
  );
  const supplierReturnById = new Map<number, Row>();
  for (const r of supplierReturns) {
    supplierReturnById.set(Number(r.id), r);
    add(`Supplier return ${str(r.return_no)}`, () =>
      supplierReturnEntry({
        id: Number(r.id),
        returnNo: str(r.return_no),
        date: str(r.d),
        dims: dims(r.division_id, null),
        costValue: str(r.cost_value),
        agreedValue: str(r.agreed_value),
        credit: gstOf(supplierReturnCredit.get(Number(r.id))),
      })
    );
  }

  const supplierRefunds = await select(
    conn,
    `SELECT f.id, f.division_id, f.amount, f.bank_account_id, f.cash_account_id,
            ca.branch_id AS cash_branch_id,
            DATE_FORMAT(f.refund_date, '%Y-%m-%d') AS d
     FROM acct_supplier_refunds f
     LEFT JOIN acct_cash_accounts ca
       ON ca.id = f.cash_account_id AND ca.legal_business_id = f.legal_business_id
     WHERE f.legal_business_id = ? AND f.status = 'RECORDED'
     ORDER BY f.refund_date, f.id`,
    [businessId]
  );

  for (const f of supplierRefunds) {
    const label = `Supplier refund ${str(f.id)}`;
    add(label, () => {
      const settlement = settle(label, null, f.bank_account_id, f.cash_account_id);
      if (!settlement) return null;
      return supplierRefundEntry({
        id: Number(f.id),
        date: str(f.d),
        amount: str(f.amount),
        // A cash account belongs to one branch, so cash coming in is booked to that branch.
        dims: dims(f.division_id, f.cash_branch_id),
        settlement,
      });
    });
  }

  const freeStock = await select(
    conn,
    `SELECT id, entry_no, division_id, branch_id, given_to, total_cost,
            DATE_FORMAT(given_date, '%Y-%m-%d') AS d
     FROM acct_free_stock
     WHERE legal_business_id = ? AND status = 'APPROVED'
     ORDER BY given_date, id`,
    [businessId]
  );

  for (const g of freeStock) {
    add(`Free stock ${str(g.entry_no)}`, () =>
      freeStockEntry({
        id: Number(g.id),
        entryNo: str(g.entry_no),
        date: str(g.d),
        cost: str(g.total_cost),
        givenTo: str(g.given_to),
        dims: dims(g.division_id, g.branch_id),
      })
    );
  }

  // --------------------------------------------- the company's own account codes (migration 085)
  const codeMap = await loadCodeMap(conn, businessId);
  for (let i = 0; i < drafts.length; i++) drafts[i] = mapDraftCodes(drafts[i], codeMap);

  // --------------------------------------------- chart-of-accounts checks
  for (const draft of drafts) {
    for (const line of draft.lines) {
      const account = chart.get(line.accountCode);
      const where = `${draft.sourceType} ${draft.sourceId} (${draft.description})`;

      if (!account) {
        problems.push(`${where}: account ${line.accountCode} does not exist`);
        continue;
      }
      if (!account.active || !account.isPosting) {
        problems.push(`${where}: account ${line.accountCode} cannot be posted to`);
      }
      if (account.requiresDivision && line.divisionId === null) {
        problems.push(`${where}: ${line.accountCode} requires a division`);
      }
      if (account.requiresBranch && line.branchId === null) {
        problems.push(`${where}: ${line.accountCode} requires a branch`);
      }
      if (line.branchId !== null && line.divisionId === null) {
        problems.push(`${where}: a branch needs a division`);
      }
    }
  }

  drafts.sort(
    (a, b) =>
      a.entryDate.localeCompare(b.entryDate) ||
      SOURCE_ORDER.indexOf(a.sourceType) - SOURCE_ORDER.indexOf(b.sourceType) ||
      a.sourceId - b.sourceId
  );

  return { drafts, chart, warnings, problems, compat };
}
