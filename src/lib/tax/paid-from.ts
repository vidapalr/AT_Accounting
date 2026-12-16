/**
 * Author: Ravi Shanker Vidapalapati
 * Created (16 Dec 2026, tracker 1.61 part C): what "Paid from" on an income tax payment means. Pure.
 * Owner's decision (16 Dec 2026): tax may be paid from a business bank account, a business cash drawer, or the
 * owner's own money (cash or bank). Business money is posted as the owner's drawings; the owner's own money is not a
 * business movement and is never posted.
 */
export type PaidFrom =
  | { paidFrom: "BUSINESS_BANK"; bankAccountId: number; cashAccountId: null }
  | { paidFrom: "BUSINESS_CASH"; bankAccountId: null; cashAccountId: number }
  | { paidFrom: "OWNER_OWN"; bankAccountId: null; cashAccountId: null }
  // Already entered as "Owner money taken out" (the Tax screen's earlier advice): booked there, nothing more here.
  | { paidFrom: "OWNER_MONEY_ENTRY"; bankAccountId: null; cashAccountId: null };

/** The form value: "BANK:<id>", "CASH:<id>", "OWN" or "OWNER_MONEY" (already in Owner money). Anything else (blank, investor banks, ids that are not
 *  whole numbers) is null: the caller refuses it. */
export function parsePaidFrom(value: string): PaidFrom | null {
  const v = value.trim();
  if (v === "OWN") return { paidFrom: "OWNER_OWN", bankAccountId: null, cashAccountId: null };
  if (v === "OWNER_MONEY") return { paidFrom: "OWNER_MONEY_ENTRY", bankAccountId: null, cashAccountId: null };
  const m = /^(BANK|CASH):([1-9]\d{0,17})$/.exec(v);
  if (!m) return null;
  return m[1] === "BANK"
    ? { paidFrom: "BUSINESS_BANK", bankAccountId: Number(m[2]), cashAccountId: null }
    : { paidFrom: "BUSINESS_CASH", bankAccountId: null, cashAccountId: Number(m[2]) };
}

/** Plain words for the list. */
export function paidFromWords(p: string | null, accountLabel: string | null): string {
  if (p === "OWNER_OWN") return "Owner's own money (not in the business books)";
  if (p === "OWNER_MONEY_ENTRY") return "Entered in Owner money (booked there)";
  if (p === "BUSINESS_BANK" || p === "BUSINESS_CASH") return `${accountLabel ?? (p === "BUSINESS_BANK" ? "Business bank" : "Business cash")} (owner's drawings)`;
  return "Not recorded";
}

/** True when this choice books money in the business (and so must not also be in Owner money). */
export const isBusinessMoney = (p: PaidFrom) => p.paidFrom === "BUSINESS_BANK" || p.paidFrom === "BUSINESS_CASH";
