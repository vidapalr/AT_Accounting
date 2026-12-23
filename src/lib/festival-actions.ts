"use server";
/**
 * Author: Ravi Shanker Vidapalapati
 * Created (23 Dec 2026, tracker 4.5): add and remove festival dates from the Running low page. Owner only, checked on
 * the server (the list decides what is suggested for buying for every place).
 */
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { todayInIndia } from "@/lib/reports/money";
import { removeFestival, saveFestival } from "@/lib/festival-data";

const PAGE = "/accounting/low-stock";
function go(kind: "saved" | "error", message: string): never {
  redirect(`${PAGE}?${kind}=${encodeURIComponent(message.slice(0, 220))}#festivals`);
}

export async function addFestivalAction(formData: FormData) {
  const user = await requireAccess("stock");
  if (user.role !== "GROUP_OWNER") go("error", "Only the owner can change the festival list.");
  const r = await saveFestival(db, user.legal_business_id, user.id, {
    name: String(formData.get("name") ?? ""), startsOn: String(formData.get("starts_on") ?? ""), endsOn: String(formData.get("ends_on") ?? ""),
  }, todayInIndia());
  revalidatePath(PAGE);
  if (!r.ok) go("error", r.error);
  go("saved", "Festival saved.");
}

export async function removeFestivalAction(formData: FormData) {
  const user = await requireAccess("stock");
  if (user.role !== "GROUP_OWNER") go("error", "Only the owner can change the festival list.");
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) go("error", "That festival was not found.");
  const r = await removeFestival(db, user.legal_business_id, user.id, id);
  revalidatePath(PAGE);
  if (!r.ok) go("error", r.error);
  go("saved", "Festival removed.");
}
