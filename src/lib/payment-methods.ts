/**
 * Author: Ravi Shanker Vidapalapati
 * Created (17 Dec 2026, tracker 1.70, review D18 "use one shared account-and-method rule"): the one rule for which
 * payment methods fit which kind of account, used by the screens (AccountMethodSelect) and checked again on the
 * server (new expense, refunds). Pure, no database, safe in the browser and a future mobile app.
 *
 * Before: each screen had its own list; the new-expense form accepted a bank account with the method "Cash", and a
 * refund form had its own copy of the lists. Now: a cash drawer pays only in cash; a bank account pays by UPI, bank
 * transfer, card, cheque or other, never cash; money from the owner's own pocket may be any method.
 */
export type AccountKind = "CASH" | "BANK" | "OWN";

export const METHOD_LABELS: Record<string, string> = {
  CASH: "Cash", UPI: "UPI", BANK_TRANSFER: "Bank transfer", CARD: "Card", CHEQUE: "Cheque", OTHER: "Other",
};
export const CASH_METHODS: readonly string[] = ["CASH"];
export const BANK_METHODS: readonly string[] = ["UPI", "BANK_TRANSFER", "CARD", "CHEQUE", "OTHER"];

/** The methods that fit an account kind. */
export function methodsFor(kind: AccountKind | null): readonly string[] {
  if (kind === "CASH") return CASH_METHODS;
  if (kind === "BANK") return BANK_METHODS;
  if (kind === "OWN") return [...CASH_METHODS, ...BANK_METHODS];
  return [];
}

/** True when the method fits the account kind. A blank method never fits (it must be chosen). */
export function methodFits(kind: AccountKind | null, method: string): boolean {
  return method !== "" && methodsFor(kind).includes(method);
}

/** The account kind of an expense's source of money (new expense form). */
export function kindOfExpenseSource(source: string): AccountKind | null {
  if (source === "BUSINESS_BANK" || source === "INVESTOR_BANK") return "BANK";
  if (source === "BUSINESS_CASH" || source === "INVESTOR_CASH") return "CASH";
  if (source === "OWNER_PERSONAL") return "OWN";
  return null;
}

/** The account kind of a "cash:<id>" / "bank:<id>" choice (refund forms; either case). */
export function kindOfAccountChoice(choice: string): AccountKind | null {
  const c = choice.toLowerCase();
  return c.startsWith("cash:") ? "CASH" : c.startsWith("bank:") ? "BANK" : null;
}
