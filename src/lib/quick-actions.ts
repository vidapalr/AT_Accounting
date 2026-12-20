/**
 * Author: Ravi Shanker Vidapalapati
 * Created (20 Dec 2026, tracker 1.78, owner 19 Dec 20:50 "icons on the right side for invoice, supplier invoice,
 * supplier payment, expense etc. for fast access"): the quick-access icons beside every screen. Pure, no database,
 * so the same list serves the web screens and the future phone app.
 *
 * A person sees an icon only when (a) that page is in their own menu (the company has the module switched on and
 * their role may open it) and (b) they may ENTER there, not only look (a see-only login gets no icons). Deny by
 * default: an action whose page has no known rule is not shown.
 */
import { canAccess, featureForPath, type Who } from "./access.ts";

export type QuickIcon = "invoice" | "supplierBill" | "supplierPay" | "expense" | "order";
export type QuickAction = { key: string; label: string; href: string; icon: QuickIcon };

/** In the order shown: the jobs done most often first. */
export const QUICK_ACTIONS: readonly QuickAction[] = [
  { key: "invoice", label: "New bill", href: "/accounting/sales", icon: "invoice" },
  { key: "supplier-bill", label: "Supplier bill", href: "/accounting/purchases", icon: "supplierBill" },
  { key: "supplier-pay", label: "Pay supplier", href: "/accounting/pay-supplier", icon: "supplierPay" },
  { key: "expense", label: "Expense", href: "/accounting/expenses", icon: "expense" },
  { key: "order", label: "Purchase order", href: "/accounting/purchase-orders/new", icon: "order" },
];

/** The icons this person gets. `menuHrefs`: every link in their menu (already filtered by role and modules). */
export function quickActionsFor(who: Who, menuHrefs: ReadonlySet<string>): QuickAction[] {
  return QUICK_ACTIONS.filter((a) => {
    const page = a.href.replace(/\/new$/, "");
    if (!menuHrefs.has(page)) return false;
    const feature = featureForPath(a.href);
    if (feature === null) return false;
    // A branch entering stock it bought itself may use the purchase page (as canOpenPath allows).
    if (page === "/accounting/purchases" && canAccess(who, "shop_buying", "EDIT")) return true;
    return canAccess(who, feature, "EDIT");
  });
}
