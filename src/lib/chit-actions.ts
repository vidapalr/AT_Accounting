"use server";
/**
 * Author: Ravi Shanker Vidapalapati
 * Created (1 Jan 2027, owner 1 Jan 18:59 "Abhiram Chits", migration 159): the Chits screens' actions. Each reads the
 * form, checks access on the server ("chits": owner and accountant) and calls the save routine in chit-save.ts. A money
 * save that stops with an unclear error is looked up by the form's reference before anything is said, so "not saved"
 * is never shown for something that was saved.
 */
import { redirect, unstable_rethrow } from "next/navigation";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { parseRupees } from "@/lib/reports/money";
import { isMissingTable } from "@/lib/db-errors";
import { moneyFormKey } from "@/lib/operation-keys";
import { findAfterError, NOT_SAVED_AFTER_ERROR, WAITING_TO_CONFIRM } from "@/lib/commit-recovery";
import { refreshScreens } from "@/lib/refresh";
import { loadChitGroup, NEEDS_159 } from "@/lib/chit-data";
import { canManageChits } from "@/lib/access";
import { visibleDivisions } from "@/lib/scope";
import { parsePercent } from "@/lib/chit";
import { cookies } from "next/headers";
import { ACTIVE_DIVISION_COOKIE, divisionsFor } from "@/lib/division-context";
import {
  cancelChitGroup, cancelChitRefund, compareRefund, recordChitRefund, saveChitMemberDetails,
  ChitStop, cancelChitHolderPayment, cancelChitLift, cancelChitReceipt, compareHolderPayment, compareLift, compareReceipt, createChitGroup,
  IN_BOOKS, recordChitHolderPayment, recordChitLift, recordChitReceipt, saveChitMembers, saveChitRunFor, saveChitSchedule, type MoneyPlace,
} from "@/lib/chit-save";

const text = (f: FormData, k: string, max = 200) => String(f.get(k) ?? "").trim().slice(0, max);
const int = (f: FormData, k: string) => { const v = text(f, k, 12); return /^\d{1,9}$/.test(v) ? Number(v) : NaN; };
const money = (f: FormData, k: string) => { const v = text(f, k, 20); return v ? parseRupees(v) : null; };
/*
 * Change (2 Jan 2027, migration 161), Ravi Shanker Vidapalapati: "OWN:<division>" = inside the books, for a ticket held
 * by our own division; its method is always IN_BOOKS (the save checks it against the ticket). Before: bank or cash only.
 */
const place = (f: FormData): MoneyPlace | null => {
  const m = /^(CASH|BANK|OWN):([1-9]\d{0,9})$/.exec(text(f, "account", 30));
  if (!m) return null;
  return { kind: m[1] === "OWN" ? "OWN_DIVISION" : (m[1] as "CASH" | "BANK"), id: Number(m[2]) };
};
const methodFor = (f: FormData, where: MoneyPlace | null) => (where?.kind === "OWN_DIVISION" ? IN_BOOKS : text(f, "method", 20));
const go = (path: string, key: "saved" | "error", msg: string): never => {
  if (key === "saved") refreshScreens("/chits");
  redirect(`${path}${path.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(msg)}`);
};
/*
 * Change (1 Jan 2027, owner 19:45), Ravi Shanker Vidapalapati: the chit division's cashier and manager may take
 * members' payments in the groups of their own divisions. Setting up groups, the schedule, members, lifts and
 * cancelling stay with the owner and the accountant. Checked here on the server, whatever the screen showed.
 */
type ChitUser = Awaited<ReturnType<typeof requireAccess>>;
async function manager(path: string): Promise<ChitUser> {
  const user = await requireAccess("chits");
  if (!canManageChits(user.role)) go(path, "error", "Only the owner or the accountant can do this.");
  return user;
}
async function inMyDivisions(user: ChitUser, groupId: number): Promise<void> {
  const g = await loadChitGroup(db, user.legal_business_id, groupId, visibleDivisions(user)).catch((e) => { if (isMissingTable(e)) go("/chits", "error", NEEDS_159); throw e; });
  if (!g) go("/chits", "error", "That chit group is not in your division.");
}

/** A plain refusal, a missing table (159 not run), or an unexpected error: said in plain words. */
function said(e: unknown): string {
  if (e instanceof ChitStop) return e.message;
  if (isMissingTable(e)) return NEEDS_159;
  console.error("Chits:", e);
  return "It could not be saved. Nothing was changed.";
}

export async function createChitGroupAction(form: FormData): Promise<void> {
  const user = await manager("/chits");
  const startMonth = text(form, "start_month", 7);
  let id = 0;
  try {
    const r = await createChitGroup(db, user, {
      name: text(form, "group_name", 120), value: money(form, "chit_value"), members: int(form, "members_count"), months: int(form, "months_count"),
      startMonth: /^\d{4}-\d{2}$/.test(startMonth) ? `${startMonth}-01` : "", dueDay: int(form, "due_day"), divisionId: int(form, "division_id"),
      note: text(form, "note", 300) || null, runFor: text(form, "run_for", 10) === "HOLDER" ? "HOLDER" : "OWN",
    });
    id = r.id;
  } catch (e) {
    unstable_rethrow(e);
    go("/chits", "error", said(e));
  }
  go(`/chits/${id}?tab=schedule`, "saved", "Group created. Enter the schedule from your sheet, then the members.");
}

export async function saveChitScheduleAction(form: FormData): Promise<void> {
  const user = await manager(`/chits/${Number(form.get("group_id"))}?tab=schedule`);
  const groupId = int(form, "group_id");
  const months = int(form, "months_count");
  if (!groupId || !months) redirect("/chits");
  const rows = Array.from({ length: months }, (_, i) => ({
    month: i + 1, notLifted: money(form, `not_lifted_${i + 1}`), lifted: money(form, `lifted_${i + 1}`), payout: money(form, `payout_${i + 1}`),
  }));
  try { await saveChitSchedule(db, user, groupId, rows); }
  catch (e) { unstable_rethrow(e); go(`/chits/${groupId}?tab=schedule`, "error", said(e)); }
  go(`/chits/${groupId}?tab=members`, "saved", "Schedule saved.");
}

export async function saveChitMembersAction(form: FormData): Promise<void> {
  const user = await manager(`/chits/${Number(form.get("group_id"))}?tab=members`);
  const groupId = int(form, "group_id");
  const members = int(form, "members_count");
  if (!groupId || !members) redirect("/chits");
  const rows = Array.from({ length: members }, (_, i) => ({
    ticketNo: i + 1, name: text(form, `name_${i + 1}`, 120), phone: text(form, `phone_${i + 1}`, 20), isOwner: form.get(`owner_${i + 1}`) === "1",
    heldBy: Number.isInteger(int(form, `held_by_${i + 1}`)) && int(form, `held_by_${i + 1}`) > 0 ? int(form, `held_by_${i + 1}`) : null,
  }));
  try { await saveChitMembers(db, user, groupId, rows); }
  catch (e) { unstable_rethrow(e); go(`/chits/${groupId}?tab=members`, "error", said(e)); }
  go(`/chits/${groupId}`, "saved", "Members saved.");
}

export async function recordChitLiftAction(form: FormData): Promise<void> {
  const user = await manager(`/chits/${Number(form.get("group_id"))}`);
  const groupId = int(form, "group_id");
  const month = int(form, "month_no");
  const back = `/chits/${groupId}?month=${month}`;
  const where = place(form);
  if (!where) go(back, "error", "Choose where the money is paid from.");
  // 2 Jan 2027 (161): a group run for the chit holder sends this month's fee percentage; a wrong figure is refused.
  const feeTyped = form.has("fee_pct") ? text(form, "fee_pct", 10) : null;
  const feePct = feeTyped === null ? null : parsePercent(feeTyped);
  if (feeTyped !== null && feePct === null) go(back, "error", "Type the fee as a percentage from 0 to 100, for example 1 or 1.5.");
  const input = { groupId, month, memberId: int(form, "member_id"), date: text(form, "lift_date", 10), place: where as MoneyPlace, method: methodFor(form, where), reference: text(form, "reference", 60), opKey: moneyFormKey(form), feePct };
  let msg = "";
  let unclear = false;
  try {
    const r = await recordChitLift(db, user, input);
    msg = r.state === "already" ? `Already saved as ${r.no}. Nothing was paid twice.` : `${r.no} saved: month ${month} lifted.`;
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof ChitStop || isMissingTable(e)) go(back, "error", said(e));
    console.error("Chit lift stopped:", e);
    unclear = true;
  }
  if (unclear) {
    const f = await findAfterError(db, user.legal_business_id, input.opKey);
    if (f.state === "not-saved") go(back, "error", NOT_SAVED_AFTER_ERROR);
    if (f.state === "unknown") go(back, "error", WAITING_TO_CONFIRM);
    const v = f.state === "saved" ? await compareLift(db, user.legal_business_id, f.used, input).catch(() => null) : null;
    go(back, v?.ok ? "saved" : "error", v?.ok ? `Saved as ${f.state === "saved" ? f.used.recordNo : ""} (checked after the error).` : WAITING_TO_CONFIRM);
  }
  go(back, "saved", msg);
}

export async function recordChitReceiptAction(form: FormData): Promise<void> {
  const user = await requireAccess("chits");
  const groupId = int(form, "group_id");
  const month = int(form, "month_no");
  const back = `/chits/${groupId}?month=${month}`;
  await inMyDivisions(user, groupId);
  const where = place(form);
  if (!where) go(back, "error", "Choose where the money came into.");
  const input = { groupId, memberId: int(form, "member_id"), month, date: text(form, "receipt_date", 10), amount: money(form, "amount"), place: where as MoneyPlace, method: methodFor(form, where), reference: text(form, "reference", 60), opKey: moneyFormKey(form) };
  let msg = "";
  let unclear = false;
  try {
    const r = await recordChitReceipt(db, user, input);
    msg = r.state === "already" ? `Already saved as ${r.no}. Nothing was taken twice.` : `${r.no} saved.`;
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof ChitStop || isMissingTable(e)) go(back, "error", said(e));
    console.error("Chit receipt stopped:", e);
    unclear = true;
  }
  if (unclear) {
    const f = await findAfterError(db, user.legal_business_id, input.opKey);
    if (f.state === "not-saved") go(back, "error", NOT_SAVED_AFTER_ERROR);
    if (f.state === "unknown") go(back, "error", WAITING_TO_CONFIRM);
    const v = f.state === "saved" ? await compareReceipt(db, user.legal_business_id, f.used, input).catch(() => null) : null;
    go(back, v?.ok ? "saved" : "error", v?.ok ? `Saved as ${f.state === "saved" ? f.used.recordNo : ""} (checked after the error).` : WAITING_TO_CONFIRM);
  }
  go(back, "saved", msg);
}

export async function cancelChitReceiptAction(form: FormData): Promise<void> {
  const user = await manager(`/chits/${Number(form.get("group_id"))}`);
  const groupId = int(form, "group_id");
  const back = `/chits/${groupId}?month=${int(form, "month_no") || 1}`;
  let no = "";
  try { no = await cancelChitReceipt(db, user, groupId, int(form, "receipt_id"), text(form, "reason", 300)); }
  catch (e) { unstable_rethrow(e); go(back, "error", said(e)); }
  go(back, "saved", `${no} cancelled.`);
}

export async function cancelChitLiftAction(form: FormData): Promise<void> {
  const user = await manager(`/chits/${Number(form.get("group_id"))}`);
  const groupId = int(form, "group_id");
  const back = `/chits/${groupId}?month=${int(form, "month_no") || 1}`;
  let no = "";
  try { no = await cancelChitLift(db, user, groupId, int(form, "lift_id"), text(form, "reason", 300)); }
  catch (e) { unstable_rethrow(e); go(back, "error", said(e)); }
  go(back, "saved", `${no} cancelled. The month can be lifted again.`);
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (2 Jan 2027, owner 2 Jan 13:31, migration 161): who the chit is run for, and money transferred to the chit
 * holder (owner and accountant only, checked here on the server).
 */
export async function saveChitRunForAction(form: FormData): Promise<void> {
  const groupId = int(form, "group_id");
  const back = `/chits/${groupId}?tab=schedule`;
  const user = await manager(back);
  try { await saveChitRunFor(db, user, groupId, text(form, "run_for", 10)); }
  catch (e) { unstable_rethrow(e); go(back, "error", said(e)); }
  go(back, "saved", "Saved who the chit is run for.");
}

export async function recordChitHolderPaymentAction(form: FormData): Promise<void> {
  const groupId = int(form, "group_id");
  const back = `/chits/${groupId}?tab=holder`;
  const user = await manager(back);
  const where = place(form);
  if (!where || where.kind === "OWN_DIVISION") go(back, "error", "Choose the bank or cash drawer the money is paid from.");
  const input = { groupId, date: text(form, "payment_date", 10), amount: money(form, "amount"), place: where as MoneyPlace, method: text(form, "method", 20), reference: text(form, "reference", 60), opKey: moneyFormKey(form) };
  let msg = "";
  let unclear = false;
  try {
    const r = await recordChitHolderPayment(db, user, input);
    msg = r.state === "already" ? `Already saved as ${r.no}. Nothing was paid twice.` : `${r.no} saved: transferred to the chit holder.`;
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof ChitStop || isMissingTable(e)) go(back, "error", said(e));
    console.error("Chit holder transfer stopped:", e);
    unclear = true;
  }
  if (unclear) {
    const f = await findAfterError(db, user.legal_business_id, input.opKey);
    if (f.state === "not-saved") go(back, "error", NOT_SAVED_AFTER_ERROR);
    if (f.state === "unknown") go(back, "error", WAITING_TO_CONFIRM);
    const v = f.state === "saved" ? await compareHolderPayment(db, user.legal_business_id, f.used, input).catch(() => null) : null;
    go(back, v?.ok ? "saved" : "error", v?.ok ? `Saved as ${f.state === "saved" ? f.used.recordNo : ""} (checked after the error).` : WAITING_TO_CONFIRM);
  }
  go(back, "saved", msg);
}

export async function cancelChitHolderPaymentAction(form: FormData): Promise<void> {
  const groupId = int(form, "group_id");
  const back = `/chits/${groupId}?tab=holder`;
  const user = await manager(back);
  let no = "";
  try { no = await cancelChitHolderPayment(db, user, groupId, int(form, "payment_id"), text(form, "reason", 300)); }
  catch (e) { unstable_rethrow(e); go(back, "error", said(e)); }
  go(back, "saved", `${no} cancelled.`);
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (2 Jan 2027, owner 2 Jan 18:02, migration 162): member details, money returned, cancelling a chitti, and
 * opening the Expense form for a chitti. Owner and accountant only (checked here on the server), except the expense
 * form, which needs the usual Expenses access and a chitti in the person's divisions.
 */
export async function saveChitMemberDetailsAction(form: FormData): Promise<void> {
  const groupId = int(form, "group_id"), memberId = int(form, "member_id");
  const back = `/chits/${groupId}?tab=member&member=${memberId}`;
  const user = await manager(back);
  try {
    await saveChitMemberDetails(db, user, groupId, memberId, {
      emergencyPhone: text(form, "emergency_phone", 20), address: text(form, "address", 300), aadhaar: text(form, "aadhaar", 20),
      pan: text(form, "pan", 12), removePan: form.get("remove_pan") === "1",
    });
  } catch (e) { unstable_rethrow(e); go(back, "error", said(e)); }
  go(back, "saved", "Member details saved.");
}

export async function recordChitRefundAction(form: FormData): Promise<void> {
  const groupId = int(form, "group_id"), memberId = int(form, "member_id");
  const back = `/chits/${groupId}?tab=cancel`;
  const user = await manager(back);
  const where = place(form);
  if (!where) go(back, "error", "Choose where the money is paid back from.");
  const input = { groupId, memberId, date: text(form, "refund_date", 10), amount: money(form, "amount"), place: where as MoneyPlace, method: methodFor(form, where), reference: text(form, "reference", 60), opKey: moneyFormKey(form) };
  let msg = "";
  let unclear = false;
  try {
    const r = await recordChitRefund(db, user, input);
    msg = r.state === "already" ? `Already saved as ${r.no}. Nothing was paid back twice.` : `${r.no} saved: money returned.`;
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof ChitStop || isMissingTable(e)) go(back, "error", said(e));
    console.error("Chit refund stopped:", e);
    unclear = true;
  }
  if (unclear) {
    const f = await findAfterError(db, user.legal_business_id, input.opKey);
    if (f.state === "not-saved") go(back, "error", NOT_SAVED_AFTER_ERROR);
    if (f.state === "unknown") go(back, "error", WAITING_TO_CONFIRM);
    const v = f.state === "saved" ? await compareRefund(db, user.legal_business_id, f.used, input).catch(() => null) : null;
    go(back, v?.ok ? "saved" : "error", v?.ok ? `Saved as ${f.state === "saved" ? f.used.recordNo : ""} (checked after the error).` : WAITING_TO_CONFIRM);
  }
  go(back, "saved", msg);
}

export async function cancelChitRefundAction(form: FormData): Promise<void> {
  const groupId = int(form, "group_id");
  const back = `/chits/${groupId}?tab=cancel`;
  const user = await manager(back);
  let no = "";
  try { no = await cancelChitRefund(db, user, groupId, int(form, "refund_id"), text(form, "reason", 300)); }
  catch (e) { unstable_rethrow(e); go(back, "error", said(e)); }
  go(back, "saved", `${no} cancelled.`);
}

export async function cancelChitGroupAction(form: FormData): Promise<void> {
  const groupId = int(form, "group_id");
  const back = `/chits/${groupId}?tab=cancel`;
  const user = await manager(back);
  try { await cancelChitGroup(db, user, groupId, text(form, "reason", 300)); }
  catch (e) { unstable_rethrow(e); go(back, "error", said(e)); }
  go(`/chits/${groupId}`, "saved", "The chitti is cancelled.");
}

/**
 * "Spent for this chitti": makes the chitti's division the one worked in (as the "Working in" box does) and opens the
 * Expense form for this chitti, so the expense is booked to that division and named with the chitti.
 */
export async function spendForChitAction(form: FormData): Promise<void> {
  const groupId = int(form, "group_id");
  const user = await requireAccess("expenses");
  const g = await loadChitGroup(db, user.legal_business_id, groupId, visibleDivisions(user)).catch((e) => { if (isMissingTable(e)) go("/chits", "error", NEEDS_159); throw e; });
  if (!g) go("/chits", "error", "That chit group is not in your division.");
  const mine = await divisionsFor(user);
  if (!mine.some((d) => d.id === g!.group.divisionId)) go(`/chits/${groupId}`, "error", "You cannot book expenses to this chitti's division.");
  const jar = await cookies();
  jar.set(ACTIVE_DIVISION_COOKIE, String(g!.group.divisionId), { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 365 });
  redirect(`/accounting/expenses?chit=${groupId}`);
}
