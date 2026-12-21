/**
 * Author: Ravi Shanker Vidapalapati
 * Created (17 Dec 2026, tracker 1.70, review D18 "GST concurrency"): recording a GST payment, moved out of
 * gst-actions.ts unchanged except for the check under the lock (marked below), so it runs on a real test database
 * through the same code the screen uses. Returns the screen words; the action only shows them.
 */
import "server-only";

import { drawerCashOutProblem } from "@/lib/cash-deposit";
import { todayInIndia } from "@/lib/format";
import { paidDateProblem } from "@/lib/money-date";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { isMissingTable } from "@/lib/db-errors";
import { nextCode } from "@/lib/codes";
import { parseRupees } from "@/lib/reports/money";
import { loadGstConfig } from "@/lib/gst/data";
import { gstPeriod, paymentFigures } from "@/lib/gst/period";
import { periodRange } from "@/lib/gst/returns";

class Stop extends Error {}
const pText = (p: bigint) => `${p < 0n ? "-" : ""}${(p < 0n ? -p : p) / 100n}.${String((p < 0n ? -p : p) % 100n).padStart(2, "0")}`;
export async function recordGstPaymentCore(user: { id: number; legal_business_id: number }, formData: FormData): Promise<{ ok: boolean; message: string }> {
  try {
    return { ok: true, message: await save(user, formData) };
  } catch (e) {
    if (e instanceof Stop) return { ok: false, message: e.message };
    throw e;
  }
}

async function save(user: { id: number; legal_business_id: number }, formData: FormData): Promise<string> {
  const businessId = user.legal_business_id;
  const ym = String(formData.get("ym") ?? "");
  const fail = (msg: string): never => { throw new Stop(msg); };
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) fail("Choose the month.");
  const paidOn = String(formData.get("paid_on") ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) fail("Write the date the GST was paid.");
  // Review D17 (17 Dec 2026), Ravi Shanker Vidapalapati: no money dated after today (money-date.ts, one rule everywhere).
  { const dp = paidDateProblem(paidOn, todayInIndia(), "The GST payment"); if (dp) fail(dp); }
  const account = String(formData.get("account") ?? "");
  const bank = /^BANK:([1-9]\d*)$/.exec(account);
  const cash = /^CASH:([1-9]\d*)$/.exec(account);
  if (!bank && !cash) fail("Choose the account the GST was paid from.");
  const feeText = String(formData.get("interest_fee") ?? "").trim();
  const fee = feeText ? parseRupees(feeText) : 0n;
  if (fee === null || fee < 0n) fail("Write interest and late fee as a number, or leave it empty.");

  const cfg = await loadGstConfig(db, businessId);
  if (cfg.scheme === "NOT_REGISTERED") fail("GST is not switched on in GST settings.");
  const range = periodRange(cfg.scheme === "COMPOSITION" ? "QUARTER" : "MONTH", ym);

  let done = "";
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (17 Dec 2026, tracker 1.70, review D18 "GST concurrency"): "already paid" is checked again under the
     * company lock, inside the save. Before: it was read only before the save (from the latest 24 payments), so two
     * people pressing Record at the same moment both saved a payment for the same period, and a period paid long ago
     * (beyond the latest 24) was not seen. Now: the company lock first, then any active payment whose period overlaps
     * this one (exact or part, for example a month inside a quarter) refuses the save; nothing is written.
     */
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    const [paidBefore] = await conn.execute<import("mysql2").RowDataPacket[]>(
      `SELECT payment_no FROM acct_gst_payments WHERE legal_business_id = ? AND status = 'ACTIVE' AND period_from <= ? AND period_to >= ? LIMIT 1 FOR UPDATE`,
      [businessId, range.to, range.from]);
    if (paidBefore.length > 0) { await conn.rollback(); fail(`GST for this period (or part of it) is already recorded as ${String(paidBefore[0].payment_no)}. Remove that payment first to record it again.`); }
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (20 Dec 2026, review D25: GST-01 / D25-01, P0): the account the GST is paid from is checked under the lock:
     * a bank must be this company's own, active, verified bank that may pay; a drawer must be this company's own active
     * drawer. Before: the number in the form was saved as it came, so a bank that does not exist, or another company's,
     * was recorded and the payment could not reach the books. Now: refused, nothing saved.
     */
    if (bank) {
      const [b] = await conn.execute<import("mysql2").RowDataPacket[]>(
        `SELECT id FROM acct_bank_accounts WHERE id = ? AND legal_business_id = ? AND ownership_type = 'BUSINESS' AND status = 'ACTIVE' AND verification_status = 'VERIFIED' AND can_send = 1 FOR UPDATE`,
        [Number(bank[1]), businessId]);
      if (b.length !== 1) { await conn.rollback(); fail("That bank account cannot pay GST: it is not one of this company's active, verified bank accounts that can pay. Nothing was saved."); }
    } else if (cash) {
      const [c] = await conn.execute<import("mysql2").RowDataPacket[]>(
        `SELECT id FROM acct_cash_accounts WHERE id = ? AND legal_business_id = ? AND status = 'ACTIVE' FOR UPDATE`, [Number(cash[1]), businessId]);
      if (c.length !== 1) { await conn.rollback(); fail("That cash drawer cannot pay GST: it is not one of this company's active drawers. Nothing was saved."); }
    }
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (20 Dec 2026, review D25-10): the figures are worked out here, after the lock and the checks above.
     * Before: they were worked out before the save started, so a change saved in between could leave the amount out
     * of date. Now: read at the moment of saving, while other GST payments wait.
     */
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (21 Dec 2026, review D25-F06): the GST settings and the whole period are read on this locked connection,
     * inside this save. Before: the settings were read before the lock, and the period through the shared pool, so a
     * settings change or an amendment saved at the same moment could be half seen. Now: the settings are read again
     * here; if the scheme, state or rate changed since the form was checked, nothing is saved.
     */
    const cfgNow = await loadGstConfig(conn, businessId);
    if (cfgNow.scheme !== cfg.scheme || cfgNow.stateCode !== cfg.stateCode || cfgNow.compositionRate !== cfg.compositionRate) {
      await conn.rollback();
      fail("The GST settings were changed while this was being saved. Nothing was saved. Open the page again and check the figures.");
    }
    const p = await gstPeriod(businessId, range.from, range.to, conn);
    if (p.alreadyPaid) { await conn.rollback(); fail("GST for this period is already recorded. Remove that payment first to record it again."); }
    const f = paymentFigures(p);
    const comp = cfg.scheme === "COMPOSITION" ? p.composition.tax.cgst + p.composition.tax.sgst : 0n;
    const settled = cfg.scheme === "COMPOSITION" ? { cgst: 0n, sgst: 0n, igst: 0n } : f.settled;
    const used = cfg.scheme === "COMPOSITION" ? { cgst: 0n, sgst: 0n, igst: 0n } : f.used;
    const cashHeads = cfg.scheme === "COMPOSITION" ? 0n : f.cash.cgst + f.cash.sgst + f.cash.igst;
    const cashTotal = cashHeads + f.rcm + comp + (fee ?? 0n);
    if (cashTotal <= 0n && settled.cgst + settled.sgst + settled.igst === 0n) { await conn.rollback(); fail("There is nothing to pay for this period."); }

    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (17 Dec 2026, tracker 1.70 part 2): GST paid from a cash drawer is checked against the cash in it on every
     * day from the date paid to today (drawerCashOutProblem, under the company lock). Before: not checked.
     */
    if (cash) {
      const problem = await drawerCashOutProblem(conn, { businessId, cashAccountId: Number(cash[1]), date: paidOn, amountPaise: cashTotal });
      if (problem) { await conn.rollback(); fail(problem); }
    }
    const no = await nextCode(conn, { table: "acct_gst_payments", column: "payment_no", prefix: "GSTP-", width: 4, where: "legal_business_id = ?", params: [businessId] });
    const [ins] = await conn.execute<import("mysql2").ResultSetHeader>(
      `INSERT INTO acct_gst_payments (legal_business_id, payment_no, scheme, period_from, period_to, paid_on, settled_cgst, settled_sgst, settled_igst,
         itc_cgst, itc_sgst, itc_igst, rcm_cash, composition_tax, interest_fee, cash_total, paid_from, bank_account_id, cash_account_id, challan_ref, note, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [businessId, no, cfg.scheme, range.from, range.to, paidOn, pText(settled.cgst), pText(settled.sgst), pText(settled.igst),
       pText(used.cgst), pText(used.sgst), pText(used.igst), pText(f.rcm), pText(comp), pText(fee ?? 0n), pText(cashTotal),
       bank ? "BANK" : "CASH", bank ? Number(bank[1]) : null, cash ? Number(cash[1]) : null,
       String(formData.get("challan_ref") ?? "").trim().slice(0, 40) || null, String(formData.get("note") ?? "").trim().slice(0, 250) || null, user.id]
    );
    await audit(conn, { businessId, userId: user.id, action: "GST_PAYMENT_RECORDED", subject: "GST_PAYMENT", subjectId: ins.insertId, details: { payment_no: no, period: range.label, cash_total: pText(cashTotal) } });
    await conn.commit();
    done = `GST paid for ${range.label}: ₹${pText(cashTotal)} from the account; ₹${pText(used.cgst + used.sgst + used.igst)} set off from input credit.`;
  } catch (e) {
    await conn.rollback().catch(() => {});
    if (e instanceof Stop) throw e;
    if (isMissingTable(e)) fail("Run migration 090 in phpMyAdmin first.");
    throw e;
  } finally {
    conn.release();
  }
  return done;
}

