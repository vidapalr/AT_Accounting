"use server";
/**
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, owner 17:02 contacts import): the two server steps of Customers > Add from phone contacts.
 * Owner only (adding hundreds of people, and saying they agreed to messages, is the owner's call; checked here on the
 * server, not only by hiding the button). The browser reads the file for the preview; the server checks every row again.
 */
import { revalidatePath } from "next/cache";

import { db } from "@/lib/db";
import { requireGroupOwner } from "@/lib/auth";
import { indianMobile, MAX_CONTACTS } from "@/lib/contacts-import";
import { checkRows, saveContacts, whoHas, type SaveResult } from "@/lib/contacts-import-data";
import { todayInIndia } from "@/lib/format";

export type Known = { customer: Record<string, string>; supplier: string[]; staff: string[] };

/** For the preview: which numbers are already a customer (with their name), a supplier or staff. */
export async function checkContactsAction(phones: string[]): Promise<Known> {
  const user = await requireGroupOwner();
  const list = [...new Set((Array.isArray(phones) ? phones : []).slice(0, MAX_CONTACTS).map((p) => indianMobile(String(p))).filter((p): p is string => p !== null))];
  const o = await whoHas(db, user.legal_business_id, list);
  return { customer: Object.fromEntries([...o.customers].map(([p, c]) => [p, c.name])), supplier: [...o.suppliers], staff: [...o.staff] };
}

/** Adds the ticked contacts as customers, all or none. */
export async function importContactsAction(rowsJson: string, agreed: boolean): Promise<SaveResult> {
  const user = await requireGroupOwner();
  let raw: unknown;
  try { raw = JSON.parse(String(rowsJson ?? "")); } catch { return { ok: false, problem: "The list could not be read. Choose the file again." }; }
  const checked = checkRows(raw);
  if (!checked) return { ok: false, problem: "Some numbers in the list are not Indian mobile numbers. Choose the file again." };
  const result = await saveContacts(db, { businessId: user.legal_business_id, userId: user.id, rows: checked.rows, repeats: checked.repeats, optIn: agreed === true, today: todayInIndia() });
  if (result.ok) revalidatePath("/accounting/customers");
  return result;
}
