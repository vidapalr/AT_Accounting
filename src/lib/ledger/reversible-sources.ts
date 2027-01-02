/**
 * Journals the app creates itself from operational records. The owner may reverse
 * them: the record is then shown as waiting to be posted again (see sync-status),
 * so the books and the records can never silently disagree.
 */
export const APP_POSTED_SOURCES = [
  "DEPOSIT_PAID", "DEPOSIT_REFUND", "EXPENSE", "EXPENSE_PAYMENT",
  "PURCHASE_RECEIPT", "PURCHASE_PAYMENT", "SALES_INVOICE", "SALES_RECEIPT",
  "SALES_RETURN", "SALES_REFUND", "STOCK_DAMAGE", "STOCK_FIND", "SETUP_CAPITALISATION",
  "SUPPLIER_RETURN", "SUPPLIER_REFUND", "FREE_STOCK", "PARTY_SETOFF",
  "FIXED_ASSET", "ASSET_DEPRECIATION", "ASSET_DISPOSAL", "STAFF_ADVANCE", "OWNER_MONEY", "CASH_TAKEN", "CHANGE_SETTLEMENT", "CASH_DEPOSIT", "FUNDING_RECEIPT",
  "CUSTOMER_CREDIT_IN", "CUSTOMER_CREDIT_REFUND", "GST_PAYMENT", "OPENING_STOCK",
  "TAX_CHALLAN", // tracker 1.61 part C (16 Dec 2026): income tax paid from the business
  "CHIT_LIFT", "CHIT_RECEIPT", // 1 Jan 2027, migration 159: chit funds run by the business
  "CHIT_HOLDER_PAYMENT", // 2 Jan 2027, migration 161: money transferred to the chit holder
  "CHIT_REFUND", // 2 Jan 2027, migration 162: money returned to a chit member
] as const;

export const isAppPostedSource = (source: string | null): boolean =>
  source !== null && (APP_POSTED_SOURCES as readonly string[]).includes(source);

/** Adjustment entries the owner records on the auditor's advice. Reversible, but never "re-posted" from a record. */
export const AUDITOR_ADJUSTMENT_SOURCE = "AUDITOR_ADJUSTMENT";

/** Journals the owner may reverse from the journal page. */
export const isReversibleSource = (source: string | null): boolean =>
  isAppPostedSource(source) || source === AUDITOR_ADJUSTMENT_SOURCE;
