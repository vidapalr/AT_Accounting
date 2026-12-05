"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { scopeOf } from "@/lib/scope";
import { parseRupees, todayInIndia } from "@/lib/reports/money";
import { COST_ROWS, inputsToJson, nextFinancialYearStart, type CostKind, type CostLine, type Inputs } from "@/lib/bank-report/engine";

const PAGE = "/accounting/bank-report";

function back(result: string, id?: number | null): never {
  redirect(`${PAGE}?${id ? `id=${id}&` : ""}result=${result}`);
}

/** Owner or accountant, for the whole group (a login limited to some branches cannot speak for the business). */
async function whoMayEdit() {
  const user = await requireAccess("reports");
  if ((user.role !== "GROUP_OWNER" && user.role !== "ACCOUNTANT") || !scopeOf(user).all) back("not-allowed");
  return user;
}

const pct = (raw: FormDataEntryValue | null, fallback: number, min: number, max: number): number => {
  const n = Number(String(raw ?? "").replace(/[%\s]/g, ""));
  if (String(raw ?? "").trim() === "" || !Number.isFinite(n)) return fallback;
  return Math.round(Math.max(min, Math.min(max, n)) * 100);
};
const maybePct = (raw: FormDataEntryValue | null): number | null => {
  const s = String(raw ?? "").replace(/[%\s]/g, "");
  const n = Number(s);
  return s === "" || !Number.isFinite(n) ? null : Math.round(Math.max(0, Math.min(95, n)) * 100);
};
const whole = (raw: FormDataEntryValue | null, fallback: number, min: number, max: number): number => {
  const n = Number(String(raw ?? "").trim());
  return String(raw ?? "").trim() === "" || !Number.isFinite(n) ? fallback : Math.round(Math.max(min, Math.min(max, n)));
};
const maybeDays = (raw: FormDataEntryValue | null): number | null => {
  const s = String(raw ?? "").trim();
  const n = Number(s);
  return s === "" || !Number.isFinite(n) ? null : Math.round(Math.max(0, Math.min(365, n)));
};
const money = (raw: FormDataEntryValue | null): bigint => {
  const v = parseRupees(String(raw ?? ""));
  return v !== null && v > 0n ? v : 0n;
};
const maybeMoney = (raw: FormDataEntryValue | null): bigint | null => {
  const v = parseRupees(String(raw ?? ""));
  return v !== null && v > 0n ? v : null;
};

/** Read the form into report inputs (pure apart from today's date). Out-of-range numbers are pulled into range. */
function readInputs(form: FormData): Inputs {
  const costLines: CostLine[] = [];
  for (let k = 0; k < COST_ROWS; k++) {
    const label = String(form.get(`cost_label_${k}`) ?? "").trim().slice(0, 80);
    const amount = money(form.get(`cost_amount_${k}`));
    const kind: CostKind = form.get(`cost_kind_${k}`) === "WORKING" ? "WORKING" : "FIXED";
    if (label && amount > 0n) costLines.push({ label, amount, kind });
  }
  const tenureMonths = whole(form.get("tenure_months"), 60, 1, 360);
  return {
    purpose: String(form.get("purpose") ?? "").trim().slice(0, 140),
    loanAmount: money(form.get("loan_amount")),
    rateBp: pct(form.get("rate"), 11, 0, 40),
    tenureMonths,
    moratoriumMonths: whole(form.get("moratorium_months"), 0, 0, Math.min(36, tenureMonths)),
    costLines,
    ownMoney: money(form.get("own_money")),
    projectSales: money(form.get("project_sales")),
    firstYearSales: maybeMoney(form.get("first_year_sales")),
    monthlyRunningCosts: maybeMoney(form.get("monthly_running_costs")),
    salesGrowthBp: pct(form.get("sales_growth"), 10, -50, 200),
    expenseGrowthBp: pct(form.get("expense_growth"), 7, -50, 200),
    grossMarginBp: maybePct(form.get("gross_margin")),
    depreciationBp: pct(form.get("depreciation"), 15, 0, 100),
    taxBp: pct(form.get("tax"), 25, 0, 50),
    years: whole(form.get("years"), 5, 3, 7),
    stockDays: maybeDays(form.get("stock_days")),
    debtorDays: maybeDays(form.get("debtor_days")),
    creditorDays: maybeDays(form.get("creditor_days")),
    startsOn: /^\d{4}-04-01$/.test(String(form.get("starts_on") ?? "")) ? String(form.get("starts_on")) : nextFinancialYearStart(todayInIndia()),
  };
}

/**
 * Save the loan details and assumptions. Any change clears "Accountant reviewed", because the report the
 * accountant looked at is no longer the one that would go to the bank.
 */
export async function saveBankReportAction(form: FormData): Promise<void> {
  const user = await whoMayEdit();
  const biz = user.legal_business_id;
  const id = Number(form.get("id")) || null;
  const inputs = readInputs(form);
  const title = (String(form.get("title") ?? "").trim() || inputs.purpose || "Bank project report").slice(0, 150);
  const json = inputsToJson(inputs);

  let savedId = id;
  try {
    if (id) {
      const [res] = await db.execute<RowDataPacket[] & { affectedRows?: number }>(
        // MySQL applies SET left to right, so the review columns are compared before the text is replaced.
        `UPDATE acct_bank_reports SET
                reviewed_by = IF(inputs_json = ? AND title = ?, reviewed_by, NULL),
                reviewed_at = IF(inputs_json = ? AND title = ?, reviewed_at, NULL),
                title = ?, inputs_json = ?, updated_by = ?
          WHERE id = ? AND legal_business_id = ? AND status = 'ACTIVE'`,
        [json, title, json, title, title, json, user.id, id, biz]
      );
      if (!(res as unknown as { affectedRows: number }).affectedRows) back("missing");
    } else {
      const [res] = await db.execute(
        `INSERT INTO acct_bank_reports (legal_business_id, title, inputs_json, created_by, updated_by) VALUES (?, ?, ?, ?, ?)`,
        [biz, title, json, user.id, user.id]
      );
      savedId = Number((res as unknown as { insertId: number }).insertId);
    }
  } catch (e) {
    if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") back("no-table", id);
    throw e;
  }
  await db.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'BANK_REPORT_SAVED', 'BANK_REPORT', ?, ?)`,
    [biz, user.id, savedId, JSON.stringify({ title })]
  ).catch(() => {});
  revalidatePath(PAGE);
  back("saved", savedId);
}

/** Accountant (or owner) confirms they checked the figures. Pressing again takes the tick off. */
export async function reviewBankReportAction(form: FormData): Promise<void> {
  const user = await whoMayEdit();
  const biz = user.legal_business_id;
  const id = Number(form.get("id"));
  if (!Number.isInteger(id) || id <= 0) back("missing");
  const undo = form.get("undo") === "1";
  await db.execute(
    `UPDATE acct_bank_reports SET reviewed_by = ?, reviewed_at = ${undo ? "NULL" : "CURRENT_TIMESTAMP"}
      WHERE id = ? AND legal_business_id = ? AND status = 'ACTIVE'`,
    [undo ? null : user.id, id, biz]
  );
  await db.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, ?, 'BANK_REPORT', ?, '{}')`,
    [biz, user.id, undo ? "BANK_REPORT_REVIEW_REMOVED" : "BANK_REPORT_REVIEWED", id]
  ).catch(() => {});
  revalidatePath(PAGE);
  back(undo ? "unreviewed" : "reviewed", id);
}

/** Put a report away (it stays in the database, just off the list). */
export async function removeBankReportAction(form: FormData): Promise<void> {
  const user = await whoMayEdit();
  const id = Number(form.get("id"));
  if (!Number.isInteger(id) || id <= 0) back("missing");
  await db.execute(`UPDATE acct_bank_reports SET status = 'INACTIVE', updated_by = ? WHERE id = ? AND legal_business_id = ?`, [user.id, id, user.legal_business_id]);
  revalidatePath(PAGE);
  back("removed");
}
