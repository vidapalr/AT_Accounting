"use server";
/**
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, tracker 1.77): the owner's buttons for the Plans and ideas notebook and the clean start of
 * My money. Owner only (requireGroupOwner, on the server); everything is the owner's own (scoped to them). Like the
 * rest of My money, nothing is written to the shared audit log, because others with audit access would see it; the
 * notebook keeps its own dated history, and the start keeps the typed and found balances.
 */
import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";

import { db } from "@/lib/db";
import { requireGroupOwner } from "@/lib/auth";
import { isDate, parseRupees, todayInIndia } from "@/lib/reports/money";
import { isNoteKind, isNoteStage } from "@/lib/plans-notebook";
import { addNote, updateNote } from "@/lib/plans-notebook-data";
import { setStart, StartChanged, setStartDateOnly } from "@/lib/my-money-start-data";
import { shortDate } from "@/lib/my-money-start";

const PAGE = "/accounting/my-money";
const text = (f: FormData, k: string, max: number) => String(f.get(k) ?? "").trim().slice(0, max);
const oneLine = (f: FormData, k: string, max: number) => text(f, k, max).replace(/\s+/g, " ");
function fail(tab: string, message: string): never { redirect(`${PAGE}?tab=${tab}&error=${encodeURIComponent(message)}`); }
function done(tab: string, message: string): never { revalidatePath(PAGE); redirect(`${PAGE}?tab=${tab}&saved=${encodeURIComponent(message)}`); }
const NEEDS = "Run the new database step 146_my_money_start_and_plans in phpMyAdmin first.";
const missing = (e: unknown) => ["ER_NO_SUCH_TABLE", "ER_BAD_FIELD_ERROR"].includes(String((e as { code?: string }).code));

export async function addPlanNoteAction(form: FormData): Promise<void> {
  const user = await requireGroupOwner();
  const today = todayInIndia();
  const title = oneLine(form, "title", 150);
  const body = text(form, "body", 4000) || null;
  const kind = text(form, "kind", 20);
  const stage = text(form, "stage", 10) || "IDEA";
  const notedOn = text(form, "noted_on", 10) || today;
  const target = text(form, "target_date", 10) || null;
  if (title.length < 2) fail("plans", "Give the idea a short title.");
  if (!isNoteKind(kind)) fail("plans", "Choose what kind of idea it is.");
  if (!isNoteStage(stage)) fail("plans", "Choose the stage.");
  if (!isDate(notedOn) || notedOn > today) fail("plans", "The date it was thought of cannot be in the future.");
  if (target !== null && !isDate(target)) fail("plans", "Choose a proper target date, or leave it empty.");
  try {
    await addNote(db, user.legal_business_id, user.id, { notedOn, title, body, kind, stage, targetDate: target });
  } catch (e) {
    unstable_rethrow(e);
    fail("plans", missing(e) ? NEEDS : "It could not be saved. Nothing was changed.");
  }
  done("plans", `Saved: ${title}`);
}

export async function updatePlanNoteAction(form: FormData): Promise<void> {
  const user = await requireGroupOwner();
  const today = todayInIndia();
  const id = Number(text(form, "id", 20));
  const words = text(form, "words", 2000) || null;
  const stageText = text(form, "stage", 10);
  const stage = stageText && isNoteStage(stageText) ? stageText : null;
  const targetGiven = form.has("target_date");
  const target = text(form, "target_date", 10) || null;
  if (!Number.isSafeInteger(id) || id <= 0) fail("plans", "That idea was not found.");
  if (stageText && !stage) fail("plans", "Choose the stage.");
  if (target !== null && !isDate(target)) fail("plans", "Choose a proper target date, or leave it empty.");
  let ok = false;
  try {
    ok = await updateNote(db, user.legal_business_id, user.id, id, { notedOn: today, words, stage, ...(targetGiven ? { targetDate: target } : {}) });
  } catch (e) {
    unstable_rethrow(e);
    fail("plans", missing(e) ? NEEDS : "It could not be saved. Nothing was changed.");
  }
  if (!ok) fail("plans", "That idea was not found.");
  done("plans", "Updated. The change is kept with today's date.");
}

/**
 * The clean start. Without balances: only the start date is set (it can be set ahead, e.g. now for 1 Jan 2027).
 * With balances: only on or after the start date (they are the balances of that morning), each account's balance is
 * set with one correcting line where My money differs.
 */
export async function setMyMoneyStartAction(form: FormData): Promise<void> {
  const user = await requireGroupOwner();
  const today = todayInIndia();
  const start = text(form, "start_date", 10);
  if (!isDate(start)) fail("overview", "Choose the start date.");
  const typed = new Map<number, bigint>();
  for (const [key, value] of form.entries()) {
    const m = /^bal_(\d+)$/.exec(key);
    const raw = String(value).trim().replace(/,/g, "");
    if (!m || raw === "") continue;
    const negative = raw.startsWith("-");
    const amount = parseRupees(negative ? raw.slice(1) : raw);
    if (amount === null) fail("overview", `"${raw}" is not an amount. Type the balance as a number, for example 25400.50.`);
    typed.set(Number(m[1]), negative ? -amount : amount);
  }
  if (typed.size > 0 && start > today) fail("overview", `The balances are the ones on the morning of ${shortDate(start)}. Type them on that day or later; for now you can set the start date alone.`);
  let added = 0;
  try {
    if (typed.size === 0) await setStartDateOnly(db, user.legal_business_id, user.id, start);
    // Review D28 follow-up: the balances belong to the start date the screen showed them for (hidden balances_for).
    else ({ added } = await setStart(db, user.legal_business_id, user.id, start, today, typed, text(form, "balances_for", 10)));
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof StartChanged) fail("overview", `${e.message} Nothing was saved. To use a new date: save the date first with the balance boxes empty, then type that morning's balances.`);
    fail("overview", missing(e) ? NEEDS : e instanceof Error && /not one of yours/.test(e.message) ? "One of those accounts was not found. Nothing was changed." : "It could not be saved. Nothing was changed.");
  }
  done("overview", typed.size === 0
    ? `My money starts on ${shortDate(start)}. On that morning, come back here and type each account's balance.`
    : `Start set for ${shortDate(start)}: ${typed.size} balance${typed.size === 1 ? "" : "s"} checked, ${added} correcting line${added === 1 ? "" : "s"} added.`);
}
