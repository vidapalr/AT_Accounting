import "server-only";

import type { RowDataPacket } from "mysql2/promise";

import { db } from "@/lib/db";
import { isMissingColumn } from "@/lib/db-errors";
import { getBrand } from "@/lib/brand";
import { businessSetting } from "@/lib/business-settings";
import { todayInIndia } from "@/lib/reports/money";
import { findStaffByPhone } from "@/lib/attendance-data";
import { askAssistant, assistantReady } from "./assistant";

/**
 * A staff member's WhatsApp message in plain words becomes a draft for the owner to approve (stock received,
 * a supplier bill, money spent from the drawer, attendance, an advance request, a note). Returns the reply to
 * send, or null when this is not a staff number, the assistant is off, or the owner switched this off
 * (setting ai_staff_whatsapp = off). Staff never see business figures.
 */
/*
 * Author: Ravi Shanker Vidapalapati
 * Change (21 Dec 2026, review D25-F02): a failure is no longer swallowed. Before: when the assistant could not be
 * reached, the error was logged and null returned, so the message went on to the chatbot and counted as done: the
 * staff request was lost. Now: the failure is thrown, so the webhook records the attempt as FAILED and WhatsApp (or a
 * person on "Incoming WhatsApp messages") tries it again. On a later attempt, when a draft was already saved from this
 * message, nothing is asked again: the reply says it is already waiting (the assistant may word a draft differently
 * the second time, so its key alone would not match).
 */
export async function staffMessageToDraft(businessId: number, from: string, text: string, messageId: string | null = null, attempt = 1): Promise<string | null> {
  if (!assistantReady()) return null;
  if ((await businessSetting(businessId, "ai_staff_whatsapp").catch(() => "")) === "off") return null;
  const staff = await findStaffByPhone(businessId, from);
  if (!staff) return null;
  if (messageId && attempt > 1) {
    const saved = await draftsFromMessage(businessId, messageId);
    if (saved.length > 0) return `Already received. Waiting for approval (draft ${saved.join(", ")}).`;
  }
  const brand = await getBrand(businessId);
  const answer = await askAssistant(db, {
    businessId, shop: brand.groupName, today: todayInIndia(), history: [],
    question: `WhatsApp message from staff member ${staff.name}: ${text.slice(0, 1000)}`,
    // Review D25 (AI-02): the WhatsApp message id makes its drafts once; staff never get buying costs (AI-01).
    work: { userId: null, source: "WHATSAPP", fromPhone: from.replace(/\D/g, "").slice(-10), messageId, seeCosts: false },
    staffName: staff.name,
    throwOnFailure: true,
  });
  return answer.slice(0, 900);
}

/** Drafts already saved from this WhatsApp message (needs migration 144; before it, none are known). */
async function draftsFromMessage(businessId: number, messageId: string): Promise<number[]> {
  try {
    const [rows] = await db.execute<RowDataPacket[]>(
      `SELECT id FROM acct_ai_drafts WHERE legal_business_id = ? AND source_ref = ? ORDER BY id`, [businessId, `wa:${messageId}`.slice(0, 140)]);
    return rows.map((r) => Number(r.id));
  } catch (e) {
    if (isMissingColumn(e)) return [];
    throw e;
  }
}
