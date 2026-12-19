/**
 * Author: Ravi Shanker Vidapalapati
 * Created (19 Dec 2026, tracker 1.73, owner 19 Dec 12:57 "Unable to save the funding receipt"): saving investor
 * money received (a draft receipt), moved out of funding-receipt-actions.ts unchanged in its rules, so it runs on a
 * real test database through the same code the screen uses, and so an error shows its reason and is checked for a
 * lost reply (see the catch). The action only reads the form and shows the outcome.
 */
import "server-only";
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";

import { findAfterError, NOT_SAVED_AFTER_ERROR, WAITING_TO_CONFIRM } from "@/lib/commit-recovery";
import { claimRequiredOperation, recordOperation, ReferenceRequired, type UsedOperation } from "@/lib/operation-keys";
import { checkSavedRecord, field } from "@/lib/saved-record-check";

type AgreementRow = RowDataPacket & {
  id: number; status: string; committed_amount: string; funding_type: string; party_status: string;
  division_status: string | null; branch_status: string | null; division_id: number | null; branch_id: number | null;
};
type PolicyRow = RowDataPacket & { version_id: number; funding_model: string; policy_status: string; maximum_outstanding: string | null; additional_funding_allowed: number };
type BalanceRow = RowDataPacket & { verified_amount: string; draft_amount: string };

function toPaise(value: string): bigint | null {
  if (!/^\d{1,16}(\.\d{1,2})?$/.test(value)) return null;
  const [whole, decimals = ""] = value.split(".");
  return BigInt(whole) * BigInt(100) + BigInt(decimals.padEnd(2, "0"));
}

export type ReceiptInput = {
  agreementId: number; transactionNo: string; transactionDate: string; amount: string; amountPaise: bigint;
  paymentMethod: string; bankId: number | null; cashId: number | null; paymentReference: string; remarks: string;
  /** The form's one-time reference (tracker 1.70 part 2c); none -> nothing is saved. */
  opKey: string | null;
};

export async function saveFundingReceiptCore(pool: Pool, user: { id: number; legal_business_id: number }, i: ReceiptInput): Promise<{ outcome: string; why: string; no?: string }> {
  const businessId = user.legal_business_id;
  const { agreementId, transactionNo, transactionDate, amount, amountPaise, paymentMethod, bankId, cashId, paymentReference, remarks } = i;
  let why = "";
  let no = "";
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (19 Dec 2026, tracker 1.70 part 2c): the form's one-time reference. A repeat of the same form, or a lost
   * reply, is answered by reading the saved receipt back and comparing every field that decides the money: the kind
   * (money received), agreement, date, amount, method, bank or drawer and the reference; a cancelled (VOID) receipt is
   * "needs checking". Before: none, so a double press saved two receipts.
   */
  const compareSaved = (q: Pick<PoolConnection, "execute">, used: UsedOperation) => checkSavedRecord(q, "acct_funding_transactions", businessId, used.recordId, {
    transaction_type: field.text("FUNDING_RECEIVED"), agreement_id: field.id(agreementId), transaction_date: field.date(transactionDate),
    amount: field.money(amountPaise), payment_method: field.text(paymentMethod),
    bank_account_id: field.id(bankId, bankId !== null), cash_account_id: field.id(cashId, cashId !== null), payment_reference: field.ref(paymentReference || null),
  }, { label: `Receipt ${used.recordNo ?? ""}`.trim(), type: "FUNDING_RECEIPT", usedType: used.recordType, cancelled: { column: "status", values: ["VOID"] },
    words: { transaction_type: "kind", agreement_id: "agreement", transaction_date: "date", payment_method: "how", bank_account_id: "bank", cash_account_id: "cash drawer", payment_reference: "reference" } });
  let outcome = "failed";
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();
    // Tracker 1.70 part 2c: the company lock first (the order every money save uses), then the form's reference.
    await connection.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    const used = await claimRequiredOperation(connection, businessId, i.opKey, user.id);
    if (used) {
      const v = await compareSaved(connection, used);
      await connection.rollback();
      return v.ok ? { outcome: "already", why: "", no: used.recordNo ?? "" } : { outcome: "needs-check", why: v.reason, no: used.recordNo ?? "" };
    }

    const [accountRows] = bankId !== null
      ? await connection.execute<RowDataPacket[]>(
          `SELECT id
           FROM acct_bank_accounts
           WHERE legal_business_id = ?
             AND id = ?
             AND ownership_type = 'BUSINESS'
             AND status = 'ACTIVE'
             AND verification_status = 'VERIFIED'
             AND can_receive = 1
           FOR UPDATE`,
          [businessId, bankId]
        )
      : await connection.execute<RowDataPacket[]>(
          `SELECT id
           FROM acct_cash_accounts
           WHERE legal_business_id = ?
             AND id = ?
             AND status = 'ACTIVE'
           FOR UPDATE`,
          [businessId, cashId]
        );
    const accountValid = accountRows.length === 1;

    // Lock the agreement so concurrent receipt creation
    // for this agreement cannot bypass outstanding limits.
    const [agreements] =
      await connection.execute<AgreementRow[]>(
        `SELECT
           a.id,
           a.status,
           a.funding_type,
           a.committed_amount,
           a.division_id,
           a.branch_id,
           p.status AS party_status,
           d.status AS division_status,
           b.status AS branch_status
         FROM acct_funding_agreements a
         JOIN acct_funding_parties p
           ON p.id = a.party_id
          AND p.legal_business_id = a.legal_business_id
         LEFT JOIN acct_divisions d
           ON d.id = a.division_id
          AND d.legal_business_id = a.legal_business_id
         LEFT JOIN acct_branches b
           ON b.id = a.branch_id
          AND b.division_id = a.division_id
          AND b.legal_business_id = a.legal_business_id
         WHERE a.id = ?
           AND a.legal_business_id = ?
         FOR UPDATE`,
        [agreementId, businessId]
      );

    const agreement = agreements[0];

    if (!accountValid) {
      outcome = "invalid-account";
    } else if (!agreement || agreement.status !== "ACTIVE") {
      outcome = "not-active";
    } else if (
      agreement.party_status !== "ACTIVE" ||
      (agreement.division_id !== null &&
        agreement.division_status !== "ACTIVE") ||
      (agreement.branch_id !== null &&
        agreement.branch_status !== "ACTIVE")
    ) {
      outcome = "inactive-scope";
    } else {
      const [versions] =
        await connection.execute<PolicyRow[]>(
          `SELECT
             v.id AS version_id,
             fp.funding_model,
             fp.policy_status,
             fp.maximum_outstanding,
             fp.additional_funding_allowed
           FROM acct_agreement_versions v
           JOIN acct_agreement_funding_policies fp
             ON fp.agreement_version_id = v.id
            AND fp.agreement_id = v.agreement_id
            AND fp.legal_business_id = v.legal_business_id
           WHERE v.agreement_id = ?
             AND v.legal_business_id = ?
             -- Current approved version; amendments supersede v1.
             AND v.version_status = 'APPROVED'
             AND fp.policy_status = 'CONFIRMED'
           LIMIT 1`,
          [agreementId, businessId]
        );

      const policy = versions[0];

      const [pending] =
        await connection.execute<RowDataPacket[]>(
          `SELECT id
           FROM acct_agreement_amendments
           WHERE agreement_id = ?
             AND legal_business_id = ?
             AND status = 'PENDING'
           LIMIT 1`,
          [agreementId, businessId]
        );

      if (!policy || pending.length > 0) {
        outcome = "policy-not-ready";
      } else {
        const [balances] =
          await connection.execute<BalanceRow[]>(
            `SELECT
               COALESCE(SUM(
                 CASE
                   WHEN status = 'VERIFIED'
                    AND transaction_type = 'FUNDING_RECEIVED'
                     THEN amount
                   WHEN status = 'VERIFIED'
                    AND transaction_type = 'PRINCIPAL_REPAID'
                     THEN -amount
                   ELSE 0
                 END
               ), 0) AS verified_amount,

               COALESCE(SUM(
                 CASE
                   WHEN status = 'DRAFT'
                    AND transaction_type = 'FUNDING_RECEIVED'
                     THEN amount
                   ELSE 0
                 END
               ), 0) AS draft_amount
             FROM acct_funding_transactions
             WHERE legal_business_id = ?
               AND agreement_id = ?`,
            [businessId, agreementId]
          );

        const verifiedPaise =
          toPaise(balances[0].verified_amount);

        const draftPaise =
          toPaise(balances[0].draft_amount);

        if (
          verifiedPaise === null ||
          draftPaise === null
        ) {
          throw new Error("Invalid existing funding balance.");
        }

        const model = policy.funding_model;

        const commitmentPaise =
          toPaise(agreement.committed_amount);

        const maximumPaise =
          policy.maximum_outstanding === null
            ? null
            : toPaise(policy.maximum_outstanding);

        // The current foundation assumes a FIXED model uses
        // its committed amount as the receipt ceiling.
        // REVOLVING uses maximum outstanding.
        // Other models may have no numeric ceiling unless
        // an explicit maximum was configured.
        const limitPaise =
          model === "FIXED"
            ? commitmentPaise
            : maximumPaise;

        const projected =
          verifiedPaise + draftPaise + amountPaise;

        const firstFunding =
          verifiedPaise === BigInt(0) &&
          draftPaise === BigInt(0);

        const additionalAllowed =
          Number(policy.additional_funding_allowed) === 1;

        if (
          !firstFunding &&
          !additionalAllowed &&
          model !== "REVOLVING"
        ) {
          outcome = "additional-not-allowed";
        } else if (
          limitPaise !== null &&
          projected > limitPaise
        ) {
          outcome = "limit-exceeded";
        } else {
          const [existing] =
            await connection.execute<RowDataPacket[]>(
              `SELECT id
               FROM acct_funding_transactions
               WHERE legal_business_id = ?
                 AND transaction_no = ?
               LIMIT 1`,
              [businessId, transactionNo]
            );

          if (existing.length) {
            outcome = "duplicate";
          } else {
            const [result] =
              await connection.execute<ResultSetHeader>(
                `INSERT INTO acct_funding_transactions
                 (
                   legal_business_id,
                   agreement_id,
                   agreement_version_id,
                   transaction_no,
                   transaction_date,
                   transaction_type,
                   amount,
                   payment_method,
                   bank_account_id,
                   cash_account_id,
                   payment_reference,
                   remarks,
                   status,
                   created_by
                 )
                 VALUES (
                   ?, ?, ?, ?, ?,
                   'FUNDING_RECEIVED',
                   ?, ?, ?, ?, ?, ?,
                   'DRAFT', ?
                 )`,
                 /*
                  * Author: Ravi Shanker Vidapalapati
                  * Change (19 Dec 2026, tracker 1.73, owner 19 Dec 12:57): one placeholder was missing since the first
                  * version (14 columns, 13 values), so every receipt failed with "Column count doesn't match
                  * value count" and the screen said only "Unable to save". Now: 14 values, one per column.
                  */
                [
                  businessId,
                  agreementId,
                  policy.version_id,
                  transactionNo,
                  transactionDate,
                  amount,
                  paymentMethod,
                  bankId,
                  cashId,
                  paymentReference || null,
                  remarks || null,
                  user.id,
                ]
              );

            await connection.execute(
              `INSERT INTO acct_audit_events
               (
                 legal_business_id,
                 actor_user_id,
                 action,
                 subject_type,
                 subject_id,
                 details_json
               )
               VALUES (?, ?, ?, ?, ?, ?)`,
              [
                businessId,
                user.id,
                "FUNDING_RECEIPT_DRAFT_CREATED",
                "FUNDING_TRANSACTION",
                result.insertId,
                JSON.stringify({
                  agreement_id: agreementId,
                  agreement_version_id: policy.version_id,
                  transaction_no: transactionNo,
                  transaction_type: "FUNDING_RECEIVED",
                  bank_account_id: bankId,
                  cash_account_id: cashId,
                  status: "DRAFT",
                }),
              ]
            );

            await recordOperation(connection, businessId, i.opKey, { type: "FUNDING_RECEIPT", id: result.insertId, no: transactionNo, link: "/funding/transactions" });
            await connection.commit();
            outcome = "created";
            no = transactionNo;
          }
        }
      }
    }

    if (outcome !== "created") {
      await connection.rollback();
    }
  } catch (error) {
    await connection.rollback().catch(() => {});
    console.error("Funding receipt creation failed:", error);
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (19 Dec 2026, tracker 1.73, owner 19 Dec 12:57 "Unable to save the funding receipt"): after an error the
     * receipt is looked for before anything is said. Before: every error said "Unable to save" with no reason, even
     * when the commit had gone through (a lost reply). Now (1.70 part 2c, same day): by the form's reference, then
     * compared in full: same -> "created"; different -> "needs-check"; certainly not saved -> "failed" with the
     * database's own words; the lookup itself failing -> "unknown".
     */
    if (error instanceof ReferenceRequired) {
      outcome = error.why === "missing" ? "reload-form" : "no-protection";
    } else {
      // The receipt is looked for by the form's reference (and so by its number) before anything is said.
      const f = await findAfterError(pool, businessId, i.opKey);
      if (f.state === "unknown") { outcome = "unknown"; why = WAITING_TO_CONFIRM; }
      else if (f.state === "not-saved") {
        outcome = "failed";
        const e = error as { code?: string; sqlMessage?: string; message?: string };
        why = `${NOT_SAVED_AFTER_ERROR} (${e.code ?? "error"}: ${String(e.sqlMessage ?? e.message ?? "").slice(0, 200)})`;
      } else {
        const c = await pool.getConnection().catch(() => null);
        if (!c) { outcome = "unknown"; why = WAITING_TO_CONFIRM; }
        else {
          try {
            const v = await compareSaved(c, f.used);
            if (v.ok) { outcome = "created"; no = f.used.recordNo ?? ""; } else { outcome = "needs-check"; why = v.reason; no = f.used.recordNo ?? ""; }
          } catch { outcome = "unknown"; why = WAITING_TO_CONFIRM; } finally { c.release(); }
        }
      }
    }
  } finally {
    connection.release();
  }

  return { outcome, why, no };
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (19 Dec 2026, tracker 1.70 part 2c): "Confirm: it is in the bank" (to VERIFIED) and "Cancel" (to VOID) of a
 * draft receipt, each in ONE transaction with its history line, under the company lock. Before: the status was
 * changed and the history written as two separate saves (a failure between them left a confirmed receipt with no
 * history), and any refusal said only "failed". Now: both together or neither; a receipt that is no longer a draft is
 * refused with its real status; after an unclear error the receipt is read again (done / not done / not known).
 */
export async function setReceiptStatusCore(pool: Pool, user: { id: number; legal_business_id: number }, id: number, to: "VERIFIED" | "VOID"): Promise<{ outcome: "done" | "refused" | "unknown"; message: string }> {
  const businessId = user.legal_business_id;
  if (!Number.isSafeInteger(id) || id <= 0) return { outcome: "refused", message: "That receipt was not found." };
  const done = to === "VERIFIED" ? "confirmed" : "cancelled";
  let conn: PoolConnection | null = null;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT transaction_no, status FROM acct_funding_transactions WHERE legal_business_id = ? AND id = ? FOR UPDATE`, [businessId, id]);
    const r = rows[0];
    if (!r) { await conn.rollback(); return { outcome: "refused", message: "That receipt was not found." }; }
    if (r.status !== "DRAFT") {
      await conn.rollback();
      return { outcome: "refused", message: `${r.transaction_no} is already ${r.status === "VERIFIED" ? "confirmed" : "cancelled"}; nothing was changed.` };
    }
    if (to === "VERIFIED") {
      await conn.execute(`UPDATE acct_funding_transactions SET status = 'VERIFIED', verified_by = ?, verified_at = NOW() WHERE id = ? AND legal_business_id = ? AND status = 'DRAFT'`, [user.id, id, businessId]);
    } else {
      await conn.execute(`UPDATE acct_funding_transactions SET status = 'VOID' WHERE id = ? AND legal_business_id = ? AND status = 'DRAFT'`, [id, businessId]);
    }
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, ?, 'FUNDING_TRANSACTION', ?, ?)`,
      [businessId, user.id, to === "VERIFIED" ? "FUNDING_RECEIPT_CONFIRMED" : "FUNDING_RECEIPT_CANCELLED", id,
        JSON.stringify({ transactionNo: r.transaction_no, before: { status: "DRAFT" }, after: { status: to }, ...(to === "VERIFIED" ? { checkedAgainst: "bank statement" } : {}) })]);
    await conn.commit();
    return { outcome: "done", message: `${r.transaction_no} ${done}.` };
  } catch (e) {
    await conn?.rollback().catch(() => {});
    console.error(`Receipt ${done} stopped:`, e);
    const after = await pool.query<RowDataPacket[]>(`SELECT transaction_no, status FROM acct_funding_transactions WHERE legal_business_id = ? AND id = ?`, [businessId, id])
      .then(([x]) => x[0], () => undefined);
    if (!after) return { outcome: "unknown", message: "The connection was lost, and it could not yet be confirmed whether it was done. Look at the receipt in the list in a minute before trying again." };
    if (after.status === to) return { outcome: "done", message: `${after.transaction_no} ${done} (confirmed after a connection problem).` };
    return { outcome: "refused", message: `It was not ${done} (checked after the error). Nothing was changed; you can try again.` };
  } finally {
    conn?.release();
  }
}
