import "server-only";

import { db } from "@/lib/db";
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
export async function staffMessageToDraft(businessId: number, from: string, text: string, messageId: string | null = null): Promise<string | null> {
  if (!assistantReady()) return null;
  if ((await businessSetting(businessId, "ai_staff_whatsapp").catch(() => "")) === "off") return null;
  const staff = await findStaffByPhone(businessId, from);
  if (!staff) return null;
  const brand = await getBrand(businessId);
  try {
    const answer = await askAssistant(db, {
      businessId, shop: brand.groupName, today: todayInIndia(), history: [],
      question: `WhatsApp message from staff member ${staff.name}: ${text.slice(0, 1000)}`,
      // Review D25 (AI-02): the WhatsApp message id makes its drafts once; staff never get buying costs (AI-01).
      work: { userId: null, source: "WHATSAPP", fromPhone: from.replace(/\D/g, "").slice(-10), messageId, seeCosts: false },
      staffName: staff.name,
    });
    return answer.slice(0, 900);
  } catch (error) {
    console.error("Staff WhatsApp assistant failed:", error);
    return null;
  }
}
