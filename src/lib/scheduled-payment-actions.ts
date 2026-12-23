"use server";
/**
 * Author: Ravi Shanker Vidapalapati
 * Created (22 Dec 2026, tracker 1.71): Accounting > Due to pay: plan a payment for a later day, change it, cancel it.
 * Every action is checked on the server: expense plans need "Expenses" change access, supplier plans "Buying stock";
 * divisions and branches as on every other screen. Paying is done on the normal payment screen (see the page's Pay
 * link), never here.
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { getActiveDivisionId } from "@/lib/division-context";
import { moneyFormKey } from "@/lib/operation-keys";
import { parseRupees } from "@/lib/reports/money";
import { todayInIndia } from "@/lib/format";
import { cancelSchedule, changeSchedule, createSchedule, loadSchedules, planRemainder, reopenSchedule, type ScheduleUser } from "@/lib/scheduled-payments";
import type { ScheduleInput, ScheduleKind } from "@/lib/scheduled-payment-rules";

const PAGE = "/accounting/due-to-pay";
const go = (q: string): never => redirect(`${PAGE}?${q}`);
const text = (form: FormData, k: string, n = 300) => String(form.get(k) ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/** May this person change plans of this kind? (Seeing the page is not enough.) */
async function editor(kind: ScheduleKind): Promise<ScheduleUser> {
  const user = await requireUser();
  if (!canAccess(user, kind === "EXPENSE" ? "expenses" : "purchases", "EDIT")) go(`error=${encodeURIComponent("You can look at this page but not plan or change these payments. Ask the owner for access.")}`);
  return user as ScheduleUser;
}

function inputOf(form: FormData): ScheduleInput {
  const account = text(form, "account", 40);
  const m = /^(BANK|CASH):([1-9]\d{0,15})$/.exec(account);
  const amountText = text(form, "amount", 20);
  return {
    amount: amountText === "" ? null : parseRupees(amountText),
    dueDate: text(form, "due_date", 10), source: text(form, "payment_source", 20), method: text(form, "payment_method", 20),
    bankAccountId: m && m[1] === "BANK" ? Number(m[2]) : null, cashAccountId: m && m[1] === "CASH" ? Number(m[2]) : null,
    note: String(form.get("note") ?? "").replace(/\s+/g, " ").trim(),
  };
}

export async function createScheduleAction(form: FormData): Promise<void> {
  const kind = text(form, "kind", 10) === "SUPPLIER" ? "SUPPLIER" : "EXPENSE";
  const user = await editor(kind);
  const targetId = Number(text(form, "target_id", 16));
  const back = `add=${kind}&target=${Number.isSafeInteger(targetId) ? targetId : ""}`;
  if (!Number.isSafeInteger(targetId) || targetId <= 0) return go(`${back}&error=${encodeURIComponent(kind === "EXPENSE" ? "Choose the expense to pay." : "Choose the supplier to pay.")}`);
  const opKey = moneyFormKey(form);
  if (!opKey) return go(`${back}&error=${encodeURIComponent("This form is out of date. Open the page again.")}`);
  const divisionId = kind === "SUPPLIER" ? await getActiveDivisionId(user) : null;
  const r = await createSchedule(db, user, { kind, targetId, divisionId, input: inputOf(form), opKey, today: todayInIndia() });
  if (!r.ok) return go(`${back}&error=${encodeURIComponent(r.problem)}`);
  revalidatePath(PAGE);
  go(`saved=${r.already ? "already" : "planned"}&id=${r.id}`);
}

/** The plan as this person may see it, with change access for its kind; or back with a plain message. */
async function planFor(form: FormData): Promise<{ user: ScheduleUser; id: number; version: number }> {
  const who = await requireUser();
  const user = who as ScheduleUser;
  const id = Number(text(form, "id", 16));
  const version = Number(text(form, "version", 10));
  if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(version)) return go(`error=${encodeURIComponent("Open the page again.")}`);
  const kinds: ScheduleKind[] = [];
  if (canAccess(who, "expenses", "EDIT")) kinds.push("EXPENSE");
  if (canAccess(who, "purchases", "EDIT")) kinds.push("SUPPLIER");
  const rows = await loadSchedules(db, user, "due", kinds, id);
  if (rows === "needs-151" || rows.length === 0) return go(`error=${encodeURIComponent("That scheduled payment was not found, or you cannot change it.")}`);
  return { user, id, version };
}

export async function changeScheduleAction(form: FormData): Promise<void> {
  const { user, id, version } = await planFor(form);
  const r = await changeSchedule(db, user, { id, version, input: inputOf(form), today: todayInIndia() });
  if (!r.ok) return go(`edit=${id}&error=${encodeURIComponent(r.problem)}`);
  revalidatePath(PAGE);
  go(`saved=changed&id=${id}`);
}

export async function cancelScheduleAction(form: FormData): Promise<void> {
  const { user, id, version } = await planFor(form);
  const r = await cancelSchedule(db, user, { id, version, reason: text(form, "reason") });
  if (!r.ok) return go(`error=${encodeURIComponent(r.problem)}`);
  revalidatePath(PAGE);
  go(`saved=cancelled&id=${id}`);
}

/** Review D33-06 (23 Dec 2026): put back to To pay a plan whose payment is no longer recorded. */
export async function reopenScheduleAction(form: FormData): Promise<void> {
  const { user, id, version } = await planFor(form);
  const r = await reopenSchedule(db, user, { id, version });
  if (!r.ok) return go(`error=${encodeURIComponent(r.problem)}`);
  revalidatePath(PAGE);
  go(`saved=reopened&id=${id}`);
}

/** Review D34 on D33-06 (23 Dec 2026): plan again the part of a paid plan its payment no longer covers, once. */
export async function planRemainderAction(form: FormData): Promise<void> {
  const { user, id, version } = await planFor(form);
  const r = await planRemainder(db, user, { id, version, dueDate: text(form, "due_date", 10), today: todayInIndia(), opKey: moneyFormKey(form) });
  if (!r.ok) return go(`error=${encodeURIComponent(r.problem)}`);
  revalidatePath(PAGE);
  go(`saved=${r.already ? "already" : "rest"}&id=${r.id}`);
}
