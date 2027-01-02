/**
 * Who may open what.
 *
 * Deny by default: every page and action that is not listed under a feature
 * here stays Group Owner only. Features map to roles below; the sidebar and
 * the server-side checks both read this one table, so they cannot disagree.
 */

export type Role =
  | "GROUP_OWNER"
  | "ACCOUNTANT"
  | "DIVISION_MANAGER"
  | "CASHIER"
  | "INVESTOR"
  | "LENDER"
  | "AUDITOR";

/** Who may approve stock given away free (others can only ask). */
export function canApproveFreeStock(role: string): boolean {
  return role === "GROUP_OWNER" || role === "ACCOUNTANT";
}

/** Turning count shortages into lost stock changes the books: not for the cashier. */
export function canWriteOffStockCount(role: string): boolean {
  return role === "GROUP_OWNER" || role === "ACCOUNTANT";
}

/** The most a cashier can note as shop spending in one entry, in rupees. Above this the owner or accountant records it. */
export const CASHIER_SPENDING_LIMIT = 5000;

/** Joining two customer records into one is not for the cashier. */
export function canMergeCustomers(role: string): boolean {
  return role === "GROUP_OWNER" || role === "ACCOUNTANT";
}

/** Roles that can sign in to this portal today. */
export const LOGIN_ROLES: Role[] = ["GROUP_OWNER", "ACCOUNTANT", "CASHIER", "DIVISION_MANAGER", "AUDITOR", "INVESTOR"];

/** Roles the owner can hand out from the Users page. */
export const ASSIGNABLE_ROLES: Role[] = ["ACCOUNTANT", "CASHIER", "DIVISION_MANAGER", "AUDITOR", "INVESTOR"];

export const ROLE_LABELS: Record<string, string> = {
  GROUP_OWNER: "Group Owner (full access)",
  ACCOUNTANT: "Accountant",
  CASHIER: "Cashier / Billing",
  DIVISION_MANAGER: "Manager",
  AUDITOR: "Auditor (view only)",
  INVESTOR: "Investor (own investment only)",
};

export const ROLE_SUMMARY: Record<string, string> = {
  GROUP_OWNER: "Everything, including opening balances, posting, periods, investors and users.",
  ACCOUNTANT:
    "Dashboard, reports, sales, returns, purchases, suppliers, products, expenses and advances. Cannot post to the ledger, change opening balances, periods, investors, bank set-up or users.",
  CASHIER: "Sales and billing, sales returns and customers. Nothing else.",
  DIVISION_MANAGER:
    "Runs the shop floor of the branches (or divisions) chosen under Where they work: sales and billing, returns, customers, stock, stock bought by their shop, stock count, cash closing, shop spending and free-stock requests. Every page shows only those places. No paying suppliers, reports, profit, bank or user set-up.",
  INVESTOR:
    "Sees only their own investment: money put in and paid back, their profit share for any period, and their agreement terms. Nothing else in the portal.",
  AUDITOR:
    "Can only look: reports, every ledger entry, account balances and the change history. Cannot add, change or post anything.",
};

export type Feature =
  | "dashboard"
  | "division_dashboard"
  | "reports"
  | "sales"
  | "returns"
  | "purchases"
  | "shop_buying"
  | "products"
  | "expenses"
  | "stock"
  | "supplier_returns"
  | "free_stock"
  | "approval_items"
  | "approval_requests"
  | "cash_closing"
  | "stock_count"
  | "audit_view"
  | "shop_spending"
  | "salary"
  | "both_sides"
  | "online_orders"
  | "investor_view"
  | "customers"
  | "tax"
  | "ai_work"
  | "quality"
  | "chits";

const FEATURE_ROLES: Record<Feature, Role[]> = {
  dashboard: ["GROUP_OWNER", "ACCOUNTANT"],
  // 2 Jan 2027 (owner 14:29 "separate dashboards for each division ... for others we need to have separate"): one
  // division's dashboard. Not group-wide: a division manager sees only their own divisions there.
  division_dashboard: ["GROUP_OWNER", "ACCOUNTANT", "DIVISION_MANAGER"],
  reports: ["GROUP_OWNER", "ACCOUNTANT", "AUDITOR"],
  sales: ["GROUP_OWNER", "ACCOUNTANT", "CASHIER", "DIVISION_MANAGER"],
  returns: ["GROUP_OWNER", "ACCOUNTANT", "CASHIER", "DIVISION_MANAGER"],
  purchases: ["GROUP_OWNER", "ACCOUNTANT"],
  // Stock bought by a branch for its own shop (owner, 5 Dec 2026): the purchase page shows only their shops.
  shop_buying: ["GROUP_OWNER", "ACCOUNTANT", "DIVISION_MANAGER"],
  products: ["GROUP_OWNER", "ACCOUNTANT"],
  expenses: ["GROUP_OWNER", "ACCOUNTANT"],
  stock: ["GROUP_OWNER", "ACCOUNTANT", "DIVISION_MANAGER"],
  supplier_returns: ["GROUP_OWNER", "ACCOUNTANT"],
  // Everyone can ask for free stock; only owner and accountant approve it.
  free_stock: ["GROUP_OWNER", "ACCOUNTANT", "CASHIER", "DIVISION_MANAGER"],
  approval_items: ["GROUP_OWNER", "ACCOUNTANT", "CASHIER", "DIVISION_MANAGER"],
  // Money entries above a limit wait here for a check and a final approval.
  approval_requests: ["GROUP_OWNER", "ACCOUNTANT", "CASHIER", "DIVISION_MANAGER"],
  cash_closing: ["GROUP_OWNER", "ACCOUNTANT", "CASHIER", "DIVISION_MANAGER"],
  stock_count: ["GROUP_OWNER", "ACCOUNTANT", "CASHIER", "DIVISION_MANAGER"],
  // Read-only pages for the auditor (every ledger line, change history).
  audit_view: ["GROUP_OWNER", "AUDITOR"],
  // Anyone at the counter can note small cash spending (the cashier has a limit); salary is for owner and accountant.
  shop_spending: ["GROUP_OWNER", "ACCOUNTANT", "CASHIER", "DIVISION_MANAGER"],
  salary: ["GROUP_OWNER", "ACCOUNTANT"],
  // Suppliers who are also customers: link them and set one amount off against the other.
  both_sides: ["GROUP_OWNER", "ACCOUNTANT"],
  // Orders customers place on the public shop; staff confirm and reply.
  online_orders: ["GROUP_OWNER", "ACCOUNTANT", "CASHIER"],
  // An investor sees only their own investment (the page filters to the investor tied to the login).
  investor_view: ["INVESTOR"],
  customers: ["GROUP_OWNER", "ACCOUNTANT", "CASHIER", "DIVISION_MANAGER"],
  // Income tax and year-end pack: advance tax, tax statement, loans, papers for the accountant.
  tax: ["GROUP_OWNER", "ACCOUNTANT"],
  // The assistant prepares drafts (bills, purchases, spending, staff work) and dues reminders; a person approves.
  ai_work: ["GROUP_OWNER", "ACCOUNTANT"],
  // Quality (ISO 9001): anyone records a complaint or a problem; owner, accountant and managers work it through.
  quality: ["GROUP_OWNER", "ACCOUNTANT", "CASHIER", "DIVISION_MANAGER", "AUDITOR"],
  // Chit funds run by the business (1 Jan 2027, migration 159): groups, members' payments and the monthly lift.
  // Change (1 Jan 2027, owner 19:45): the chit division's cashier and manager take members' payments in their own
  // division; groups, the schedule, members, lifts and cancelling stay with owner and accountant (canManageChits).
  chits: ["GROUP_OWNER", "ACCOUNTANT", "CASHIER", "DIVISION_MANAGER"],
};

/** May this role work a quality problem through (cause, action, check, close)? Recording is open to all staff. */
export function canHandleQuality(role: string): boolean {
  return role === "GROUP_OWNER" || role === "ACCOUNTANT" || role === "DIVISION_MANAGER";
}

/** How far a person may go in a part of the app: look only, or look and change. */
export type AccessLevel = "VIEW" | "EDIT";

/**
 * Who is asking: a role on its own (the role's usual access), or a signed-in person whose owner may have set
 * their own access, part by part (Users > Access). `access` null or missing = the role's usual access.
 */
export type Who = string | { role: string; access?: Partial<Record<Feature, AccessLevel>> | null; scope?: { all: boolean } | null; onlyFeatures?: Feature[] | null };

const roleOf = (who: Who) => (typeof who === "string" ? who : who.role);

/** The usual access of a role, part by part. The auditor only looks; every other role may change what it can open. */
export function roleDefaults(role: string): Partial<Record<Feature, AccessLevel>> {
  const out: Partial<Record<Feature, AccessLevel>> = {};
  for (const f of Object.keys(FEATURE_ROLES) as Feature[]) {
    if ((FEATURE_ROLES[f] as string[]).includes(role)) out[f] = role === "AUDITOR" ? "VIEW" : "EDIT";
  }
  return out;
}

/** May this person open (VIEW) or change (EDIT) this part? The Group Owner always may. */
/**
 * Parts that show the whole business at once (all branches' money, staff costs, the books). A login limited to some
 * branches or divisions cannot open them, whatever its access form says, until they have branch views of their own.
 */
export const GROUP_WIDE_FEATURES: Feature[] = ["dashboard", "reports", "audit_view", "both_sides", "tax", "ai_work", "salary", "expenses", "purchases", "supplier_returns"];

/** Setting up chit groups, lifts and cancelling: owner and accountant only (1 Jan 2027). */
export function canManageChits(role: string): boolean {
  return role === "GROUP_OWNER" || role === "ACCOUNTANT";
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (1 Jan 2027, owner 1 Jan 19:45, migration 160): staff signed in at a division's own web address see only
 * that kind of division's screens. Kinds not listed keep every screen their role allows.
 */
export const DIVISION_FEATURES: Partial<Record<string, Feature[]>> = {
  // 2 Jan 2027: the division's own dashboard too (the first screen stays the landing page).
  CHITS: ["chits", "cash_closing", "division_dashboard"],
  CONSTRUCTION: ["cash_closing", "shop_spending", "division_dashboard"],
};

export function canAccess(who: Who, feature: Feature, level: AccessLevel = "VIEW"): boolean {
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (20 Dec 2026, review D25: AI-04): "Assistant work" is only ever doing (preparing and approving drafts), so
   * it always needs EDIT; a VIEW grant gives nothing. Before: a VIEW grant let a person prepare drafts.
   */
  if (feature === "ai_work") level = "EDIT";
  const role = roleOf(who);
  if (feature === "investor_view") return role === "INVESTOR";
  if (role === "GROUP_OWNER") return true;
  // 1 Jan 2027 (migration 160): at a division's own address, only that kind of division's screens.
  if (typeof who !== "string" && who.onlyFeatures && !who.onlyFeatures.includes(feature)) return false;
  if (typeof who !== "string" && who.scope && who.scope.all === false && GROUP_WIDE_FEATURES.includes(feature)) return false;
  const own = typeof who === "string" ? null : who.access ?? null;
  const has = own ? own[feature] : roleDefaults(role)[feature];
  if (!has) return false;
  return level === "VIEW" || has === "EDIT";
}

/** The parts the owner can hand out on the access form, in plain words, in menu order. */
export const ACCESS_MODULES: { feature: Feature; name: string; hint: string }[] = [
  { feature: "dashboard", name: "Dashboard", hint: "Today's sales, money and alerts" },
  { feature: "sales", name: "Billing and invoices", hint: "Make bills, estimates, take payments" },
  { feature: "returns", name: "Customer returns", hint: "Take goods back, refunds and exchanges" },
  { feature: "customers", name: "Customers", hint: "Customer list, leads, follow-ups, tickets" },
  { feature: "online_orders", name: "Website orders and chats", hint: "Shop orders, WhatsApp chats" },
  { feature: "cash_closing", name: "Cash closing", hint: "Count the drawer at the end of the day" },
  { feature: "shop_spending", name: "Shop spending", hint: "Small cash spent from the drawer" },
  { feature: "stock", name: "Stock", hint: "Stock in each place, low stock, lots" },
  { feature: "stock_count", name: "Stock count", hint: "Count the shelves" },
  { feature: "free_stock", name: "Free stock requests", hint: "Ask to give items away free" },
  { feature: "approval_items", name: "Items waiting for approval", hint: "New items sent for a check" },
  { feature: "approval_requests", name: "Money waiting for approval", hint: "Large entries waiting for a check" },
  { feature: "products", name: "Products and prices", hint: "Items, prices, photos, offers" },
  { feature: "purchases", name: "Buying stock", hint: "Purchases, orders, suppliers, moving stock" },
  { feature: "shop_buying", name: "Stock bought by their shop", hint: "Enter a supplier bill for stock bought by their own branch" },
  { feature: "supplier_returns", name: "Returns to suppliers", hint: "Send goods back, supplier statements" },
  { feature: "both_sides", name: "Customers who are also suppliers", hint: "Set one amount off against the other" },
  { feature: "expenses", name: "Expenses and assets", hint: "Bills for rent, power, assets, deposits" },
  { feature: "salary", name: "Staff and payroll", hint: "Staff records, attendance, pay slips, letters" },
  { feature: "reports", name: "Reports", hint: "Profit, balances, insights, downloads" },
  { feature: "tax", name: "Tax and GST", hint: "Income tax, GST returns, registrations" },
  { feature: "audit_view", name: "Change history", hint: "Every entry and who changed what" },
  { feature: "ai_work", name: "Assistant drafts", hint: "Drafts prepared by the assistant, dues reminders" },
  { feature: "quality", name: "Complaints and problems", hint: "Record complaints and mistakes; managers fix and close them" },
  { feature: "chits", name: "Chit funds", hint: "Chit groups, members' payments and the monthly lift" },
  { feature: "division_dashboard", name: "Division dashboard", hint: "One division's money, income, spending and its own figures" },
];

/** Keep only real parts and levels from a submitted form (pure; used before saving). */
export function cleanAccess(input: Record<string, string>): Partial<Record<Feature, AccessLevel>> {
  const out: Partial<Record<Feature, AccessLevel>> = {};
  for (const m of ACCESS_MODULES) {
    const v = input[m.feature];
    if (v === "VIEW" || v === "EDIT") out[m.feature] = v;
  }
  return out;
}

/** Page prefixes that belong to a feature. Anything not listed is owner only. */
const PATH_FEATURES: Array<[string, Feature]> = [
  ["/dashboard/division", "division_dashboard"], // before "/dashboard": the first prefix that fits wins
  ["/dashboard", "dashboard"],
  ["/accounting/audit", "audit_view"],
  ["/accounting/reports", "reports"],
  ["/accounting/approvals", "approval_requests"],
  ["/accounting/health", "reports"],
  ["/accounting/reconciliation", "reports"],
  ["/accounting/insights", "reports"],
  ["/accounting/assistant", "reports"],
  ["/accounting/ai-drafts", "ai_work"],
  ["/accounting/collect-dues", "ai_work"],
  ["/accounting/budgets", "reports"],
  // 4.7 (23 Dec 2026, Ravi Shanker Vidapalapati): forecasts read the same figures as the reports.
  ["/accounting/forecasts", "reports"],
  ["/accounting/bank-report", "reports"],
  ["/accounting/bank-pack", "reports"],
  ["/accounting/sales-purchase-report", "reports"],
  ["/accounting/product-profitability", "reports"],
  ["/accounting/account-balances", "reports"],
  ["/accounting/documents", "reports"],
  ["/accounting/cash-flow", "reports"],
  ["/accounting/online-orders", "online_orders"],
  ["/accounting/shop-customers", "online_orders"],
  ["/accounting/chatbot", "online_orders"],
  ["/accounting/offers", "products"],
  ["/accounting/sales", "sales"],
  ["/accounting/invoices", "sales"],
  ["/accounting/returns", "returns"],
  ["/accounting/purchases", "purchases"],
  ["/accounting/opening-stock", "purchases"],
  ["/accounting/purchase-management", "purchases"],
  ["/accounting/purchase-orders", "purchases"],
  ["/accounting/purchase-bills", "purchases"], // All purchases list (21 Dec 2026)
  ["/accounting/stock-transfers", "purchases"],
  ["/accounting/suppliers", "purchases"],
  ["/accounting/pay-supplier", "purchases"],
  ["/accounting/products", "products"],
  ["/accounting/product-categories", "products"],
  ["/accounting/catalogue", "products"],
  ["/accounting/customers", "customers"],
  ["/accounting/leads", "customers"],
  ["/accounting/follow-ups", "customers"],
  ["/accounting/tickets", "customers"],
  ["/accounting/deals", "customers"],
  ["/accounting/customer-ageing", "customers"],
  ["/accounting/supplier-returns", "supplier_returns"],
  ["/accounting/supplier-statement", "supplier_returns"],
  ["/accounting/free-stock", "free_stock"],
  ["/accounting/approval-items", "approval_items"],
  ["/accounting/cash-closing", "cash_closing"],
  ["/accounting/cash-deposit", "cash_closing"],
  ["/quality", "quality"],
  ["/accounting/shop-spending", "shop_spending"],
  ["/accounting/salaries", "salary"],
  ["/accounting/reporting", "salary"],
  ["/accounting/stock-value", "reports"],
  ["/accounting/security", "salary"],
  ["/accounting/staff-advances", "salary"],
  ["/chits", "chits"],
  ["/accounting/letter-templates", "salary"],
  ["/accounting/payroll", "salary"],
  ["/accounting/both-sides", "both_sides"],
  ["/accounting/my-investment", "investor_view"],
  ["/accounting/stock-count", "stock_count"],
  ["/accounting/low-stock", "stock"],
  ["/accounting/stock", "stock"],
  ["/accounting/lots", "stock"],
  ["/accounting/expiry", "stock"],
  ["/accounting/serials", "products"],
  ["/accounting/stock-reports", "stock"],
  ["/accounting/warehouse-inventory", "stock"],
  ["/accounting/branch-inventory", "stock"],
  ["/accounting/expenses", "expenses"],
  ["/accounting/fixed-assets", "expenses"],
  ["/accounting/advances-deposits", "expenses"],
  ["/accounting/tax", "tax"],
  ["/accounting/gst", "tax"],
  ["/accounting/attendance", "salary"],
  ["/accounting/staff-performance", "salary"],
  ["/accounting/registrations", "tax"],
];

export function featureForPath(path: string): Feature | null {
  const clean = path.split("?")[0].replace(/\/+$/, "");
  for (const [prefix, feature] of PATH_FEATURES) {
    if (clean === prefix || clean.startsWith(`${prefix}/`)) return feature;
  }
  return null;
}

/** Pages for every staff login, about their own work (each page shows only the person's own things). */
const SELF_SERVICE_PATHS = ["/accounting/requests", "/account", "/home"];

export function canOpenPath(who: Who, path: string): boolean {
  const role = roleOf(who);
  const clean = path.split("?")[0].replace(/\/+$/, "");
  if (clean === "/account" || clean.startsWith("/account/")) return true; // own password: every login, investors too
  if (SELF_SERVICE_PATHS.some((p) => clean === p || clean.startsWith(`${p}/`))) return role !== "INVESTOR";
  // "My investment" is only for investor logins; for everyone else it just bounced to the dashboard.
  if (featureForPath(path) === "investor_view") return role === "INVESTOR";
  if (role === "GROUP_OWNER") return true;
  // The purchase entry and its detail page also serve a branch entering stock it bought itself.
  // Author: Ravi Shanker Vidapalapati. Change (21 Dec 2026): "All purchases" too. Before: only the entry and detail
  // pages. Now: also the list, which shows such a login only the bills of its own shops (requireBuyer + purchase-list).
  if (/^\/accounting\/(purchases(\/\d+)?|purchase-bills)$/.test(clean) && canAccess(who, "shop_buying")) return true;
  // Author: Ravi Shanker Vidapalapati. Added 22 Dec 2026 (tracker 1.71): Due to pay lists planned expense payments and
  // supplier payments; open to anyone who may see either (the page shows each person only the kinds they may see).
  if (clean === "/accounting/due-to-pay") return canAccess(who, "expenses") || canAccess(who, "purchases");
  const feature = featureForPath(path);
  return feature !== null && canAccess(who, feature);
}

/** Where a person lands after sign-in, or when they open something they may not. */
export function homePath(who: Who): string {
  const role = roleOf(who);
  if (canAccess(who, "dashboard")) return "/dashboard";
  if (role === "INVESTOR") return "/accounting/my-investment";
  // 1 Jan 2027 (migration 160): at a division's own address, the first screen of that division (Chits: /chits).
  if (typeof who !== "string" && who.onlyFeatures?.length) {
    const hit = PATH_FEATURES.find(([, f]) => f === who.onlyFeatures?.[0]);
    if (hit) return hit[0];
  }
  // Every other staff login starts on its own home page (owner, 4 Dec 2026).
  if (role !== "AUDITOR" && LOGIN_ROLES.includes(role as Role)) return "/home";
  if (canAccess(who, "sales")) return "/accounting/sales";
  if (canAccess(who, "reports")) return "/accounting/reports";
  // Otherwise the first part they were given, in menu order.
  const first = ACCESS_MODULES.find((m) => canAccess(who, m.feature));
  if (first) {
    const hit = PATH_FEATURES.find(([, f]) => f === first.feature);
    if (hit) return hit[0];
  }
  return "/login";
}

/** Only the owner or accountant can change a day that has already been closed. */
export function canRedoCashClosing(role: string): boolean {
  return role === "GROUP_OWNER" || role === "ACCOUNTANT";
}

/** Only the owner or accountant can give a discount to close a bill. */
export function canGiveBillDiscount(role: string): boolean {
  return role === "GROUP_OWNER" || role === "ACCOUNTANT";
}
