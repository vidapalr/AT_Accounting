import "server-only";

import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { loadSupplierEvents } from "@/lib/supplier-ledger";
import { buildStatement, type StatementRow } from "@/lib/supplier-statement";
import { accountLabel } from "@/lib/person-statement";

type Row = RowDataPacket & Record<string, string | number | null>;

export type PersonAccount = { id: number; label: string };
export type LinkedSupplier = { id: number; name: string; code: string };

/** True when migration 130 (supplier link, paid to, transfer number) has been run. */
export async function personLinksReady(): Promise<boolean> {
  try {
    await db.execute(`SELECT funding_party_id FROM acct_suppliers LIMIT 0`);
    await db.execute(`SELECT paid_to_bank_account_id, transfer_no FROM acct_funding_transactions LIMIT 0`);
    return true;
  } catch {
    return false;
  }
}

/** The person's own bank accounts, registered on Bank accounts (investor-owned, active): where we can pay them. */
export async function loadPersonAccounts(businessId: number, partyId: number): Promise<PersonAccount[]> {
  const [rows] = await db.execute<Row[]>(
    `SELECT id, bank_name, account_number_last4 FROM acct_bank_accounts
      WHERE legal_business_id = ? AND ownership_type = 'INVESTOR' AND funding_party_id = ? AND status = 'ACTIVE' ORDER BY bank_name`,
    [businessId, partyId]
  );
  return rows.map((r) => ({ id: Number(r.id), label: accountLabel(r.bank_name === null ? null : String(r.bank_name), r.account_number_last4 === null ? null : String(r.account_number_last4)) }));
}

/** Suppliers linked to this person (same person, kept as a separate account). */
export async function loadLinkedSuppliers(businessId: number, partyId: number): Promise<LinkedSupplier[]> {
  try {
    const [rows] = await db.execute<Row[]>(
      `SELECT id, supplier_name, supplier_code FROM acct_suppliers WHERE legal_business_id = ? AND funding_party_id = ? ORDER BY supplier_name`,
      [businessId, partyId]
    );
    return rows.map((r) => ({ id: Number(r.id), name: String(r.supplier_name), code: String(r.supplier_code) }));
  } catch (e) {
    if ((e as { code?: string }).code === "ER_BAD_FIELD_ERROR") return [];
    throw e;
  }
}

export type SupplierSide = {
  supplier: LinkedSupplier;
  rows: (StatementRow & { paidTo: string | null; transferNo: string | null })[];
  balance: bigint; // > 0 we owe them
};

/** The supplier account of a linked supplier: bills, returns, payments, with where each payment went. */
export async function loadSupplierSide(businessId: number, supplier: LinkedSupplier): Promise<SupplierSide> {
  const { rows, balance } = buildStatement(await loadSupplierEvents(db, businessId, supplier.id));
  const extra = new Map<string, { paidTo: string | null; transferNo: string | null }>();
  try {
    const [p] = await db.execute<Row[]>(
      `SELECT p.payment_no, p.transfer_no, b.bank_name, b.account_number_last4, p.paid_to_bank_account_id
         FROM acct_purchase_payments p
         JOIN acct_purchase_headers h ON h.id = p.purchase_id AND h.legal_business_id = p.legal_business_id
         LEFT JOIN acct_bank_accounts b ON b.id = p.paid_to_bank_account_id AND b.legal_business_id = p.legal_business_id
        WHERE p.legal_business_id = ? AND h.supplier_id = ?`,
      [businessId, supplier.id]
    );
    for (const r of p) {
      extra.set(String(r.payment_no), {
        paidTo: r.paid_to_bank_account_id === null ? null : accountLabel(r.bank_name === null ? null : String(r.bank_name), r.account_number_last4 === null ? null : String(r.account_number_last4)),
        transferNo: r.transfer_no === null ? null : String(r.transfer_no),
      });
    }
  } catch (e) {
    if ((e as { code?: string }).code !== "ER_BAD_FIELD_ERROR") throw e;
  }
  return { supplier, rows: rows.map((r) => ({ ...r, paidTo: extra.get(r.ref)?.paidTo ?? null, transferNo: extra.get(r.ref)?.transferNo ?? null })), balance };
}
