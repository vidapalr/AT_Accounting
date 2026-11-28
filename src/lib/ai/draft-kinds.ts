/**
 * What the AI assistant may prepare, as plain data (pure; no database). A draft never changes anything by
 * itself: approving it fills in the normal screen's form and runs that screen's own save code as the person
 * who approves. `draftForm` turns a checked draft into those form fields.
 */

export type DraftKind = "SALE" | "PURCHASE" | "PURCHASE_ORDER" | "SHOP_SPENDING" | "STAFF_ADVANCE" | "ATTENDANCE" | "PAYROLL" | "LETTER" | "NOTE";

export const DRAFT_WORDS: Record<DraftKind, string> = {
  SALE: "Bill (as a draft bill)",
  PURCHASE: "Supplier bill (as a purchase waiting for goods)",
  PURCHASE_ORDER: "Purchase order to a supplier",
  SHOP_SPENDING: "Money spent from a shop drawer",
  STAFF_ADVANCE: "Salary advance to staff",
  ATTENDANCE: "Attendance correction",
  PAYROLL: "Work out pay slips for a month",
  LETTER: "Staff letter or document",
  NOTE: "Message for you",
};

/** Where approving takes you, and the access the approver needs there. */
export const DRAFT_FEATURE: Record<DraftKind, string | null> = {
  SALE: "sales", PURCHASE: "purchases", PURCHASE_ORDER: "purchases", SHOP_SPENDING: "expenses",
  STAFF_ADVANCE: "salary", ATTENDANCE: "salary", PAYROLL: "salary", LETTER: "salary", NOTE: null,
};

export type Line = { variantId: number; name: string; quantity: number; price: number };
export type DraftPayload = Record<string, unknown>;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;
const ATTENDANCE_STATUSES = new Set(["PRESENT", "HALF_DAY", "ABSENT", "LEAVE", "WEEKLY_OFF", "HOLIDAY"]);
const SPEND_KINDS = new Set(["DAILYWAGES", "TRANSPORT", "PACKING", "REPAIR", "SUPPLIES", "PHONE", "ADVERT", "OTHER"]);

const id = (v: unknown) => (Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : null);
const str = (v: unknown, max: number) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);
const rupees = (v: unknown): string | null => {
  const n = Number(String(v ?? "").replace(/[,₹\s]/g, ""));
  return Number.isFinite(n) && n > 0 && n < 1e11 ? n.toFixed(2) : null;
};

function lines(v: unknown, priceKey: "price" | "cost"): Line[] | string {
  if (!Array.isArray(v) || v.length === 0) return "Add at least one item.";
  if (v.length > 40) return "At most 40 items in one draft.";
  const out: Line[] = [];
  const seen = new Set<number>();
  for (const raw of v as Array<Record<string, unknown>>) {
    const variantId = id(raw.variantId);
    const quantity = Number(raw.quantity);
    const price = Number(raw[priceKey] ?? raw.price);
    if (!variantId) return "Each item must be one found with find_items (its variantId).";
    if (seen.has(variantId)) return "The same item is listed twice; add the quantities together.";
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 100000) return "Each item needs a quantity above zero.";
    if (!Number.isFinite(price) || price < 0 || price > 1e9) return "Each item needs a price (0 or more).";
    seen.add(variantId);
    out.push({ variantId, name: str(raw.name, 120), quantity, price: Math.round(price * 100) / 100 });
  }
  return out;
}

/** Checks a draft the assistant wants to save. Returns the cleaned payload and a one-line summary, or the problem in plain words. */
export function checkDraft(kind: string, p: DraftPayload, today: string): { ok: true; payload: DraftPayload; summary: string } | { ok: false; error: string } {
  const bad = (error: string) => ({ ok: false as const, error });
  const total = (ls: Line[]) => ls.reduce((s, l) => s + l.quantity * l.price, 0);
  const inr = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  switch (kind) {
    case "SALE": {
      const ls = lines(p.lines, "price");
      if (typeof ls === "string") return bad(ls);
      const branchId = id(p.branchId);
      if (!branchId) return bad("Choose the shop (branchId from find_places).");
      const date = DATE.test(String(p.date ?? "")) && String(p.date) <= today ? String(p.date) : today;
      const customerName = str(p.customerName, 150) || "Walk-in";
      const payload = { branchId, customerName, customerPhone: str(p.customerPhone, 20).replace(/[^\d+]/g, ""), date, lines: ls, note: str(p.note, 300) };
      return { ok: true, payload, summary: `Bill for ${customerName}: ${ls.length} item(s), about ${inr(total(ls))}` };
    }
    case "PURCHASE":
    case "PURCHASE_ORDER": {
      const ls = lines(p.lines, "cost");
      if (typeof ls === "string") return bad(ls);
      const supplierId = id(p.supplierId);
      const locationId = id(p.locationId);
      if (!supplierId) return bad("Choose the supplier (supplierId from find_suppliers).");
      if (!locationId) return bad("Choose the warehouse (locationId from find_places).");
      const date = DATE.test(String(p.date ?? "")) && String(p.date) <= today ? String(p.date) : today;
      const payload: DraftPayload = {
        supplierId, supplierName: str(p.supplierName, 150), locationId, date, lines: ls, note: str(p.note, 300),
        ...(kind === "PURCHASE" ? { invoiceNo: str(p.invoiceNo, 60) } : { expectedDate: DATE.test(String(p.expectedDate ?? "")) ? String(p.expectedDate) : "" }),
      };
      const what = kind === "PURCHASE" ? "Supplier bill" : "Purchase order";
      return { ok: true, payload, summary: `${what} from ${payload.supplierName || "supplier"}: ${ls.length} item(s), about ${inr(total(ls))}` };
    }
    case "SHOP_SPENDING": {
      const amount = rupees(p.amount);
      const drawerId = id(p.drawerId);
      const spendKind = String(p.kind ?? "OTHER").toUpperCase();
      if (!amount) return bad("Type the amount spent.");
      if (!drawerId) return bad("Choose the cash drawer (drawerId from find_places).");
      if (!SPEND_KINDS.has(spendKind)) return bad("kind must be one of DAILYWAGES, TRANSPORT, PACKING, REPAIR, SUPPLIES, PHONE, ADVERT, OTHER.");
      const payload = { kind: spendKind, amount, payee: str(p.payee, 150), note: str(p.note, 160), drawerId, drawerName: str(p.drawerName, 100) };
      return { ok: true, payload, summary: `Spent ₹${amount} from ${payload.drawerName || "a drawer"}${payload.note ? `: ${payload.note}` : ""}` };
    }
    case "STAFF_ADVANCE": {
      const employeeId = id(p.employeeId);
      const amount = rupees(p.amount);
      const account = String(p.account ?? "");
      if (!employeeId) return bad("Choose the person (employeeId from find_staff).");
      if (!amount) return bad("Type the advance amount.");
      if (!/^(CASH|BANK):[1-9]\d*$/.test(account)) return bad("Choose where it is paid from (account like CASH:1 from find_places).");
      const how = account.startsWith("CASH") ? "CASH" : ["UPI", "BANK_TRANSFER", "CHEQUE"].includes(String(p.how)) ? String(p.how) : "UPI";
      const date = DATE.test(String(p.date ?? "")) && String(p.date) <= today ? String(p.date) : today;
      const payload = { employeeId, employeeName: str(p.employeeName, 150), amount, account, how, date, instalment: rupees(p.instalment) ?? "", note: str(p.note, 300) };
      return { ok: true, payload, summary: `Advance ₹${amount} to ${payload.employeeName || "staff"}` };
    }
    case "ATTENDANCE": {
      const employeeId = id(p.employeeId);
      const status = String(p.status ?? "").toUpperCase();
      const date = String(p.date ?? "");
      if (!employeeId) return bad("Choose the person (employeeId from find_staff).");
      if (!DATE.test(date) || date > today) return bad("Choose the date (not in the future).");
      if (!ATTENDANCE_STATUSES.has(status)) return bad("status must be PRESENT, HALF_DAY, ABSENT, LEAVE, WEEKLY_OFF or HOLIDAY.");
      const inTime = TIME.test(String(p.inTime ?? "")) ? String(p.inTime) : "";
      const outTime = TIME.test(String(p.outTime ?? "")) ? String(p.outTime) : "";
      const payload = { employeeId, employeeName: str(p.employeeName, 150), date, status, inTime, outTime, note: str(p.note, 200) };
      return { ok: true, payload, summary: `${payload.employeeName || "Staff"} on ${date}: ${status.replace("_", " ").toLowerCase()}${inTime ? ` ${inTime}` : ""}${outTime ? `-${outTime}` : ""}` };
    }
    case "PAYROLL": {
      const month = String(p.month ?? "");
      if (!MONTH.test(month) || month > today.slice(0, 7)) return bad("month must look like 2026-11 (not in the future).");
      return { ok: true, payload: { month }, summary: `Work out pay slips for ${month}` };
    }
    case "LETTER": {
      const employeeId = id(p.employeeId);
      const letterType = str(p.letterType, 40);
      if (!employeeId) return bad("Choose the person (employeeId from find_staff).");
      if (!/^[a-z_]{3,40}$/.test(letterType)) return bad("letterType must be one of the letter types (offer, appointment, warning, experience...).");
      const payload = { employeeId, employeeName: str(p.employeeName, 150), letterType };
      return { ok: true, payload, summary: `${letterType.replace(/_/g, " ")} letter for ${payload.employeeName || "staff"}` };
    }
    case "NOTE": {
      const text = str(p.text, 1000);
      if (!text) return bad("Nothing to note.");
      return { ok: true, payload: { text }, summary: text.slice(0, 200) };
    }
    default:
      return bad("Unknown kind of draft.");
  }
}

/** The normal screen's form fields for an approved draft (kinds that run a screen's save code). */
export function draftForm(kind: DraftKind, p: DraftPayload, token: string): Record<string, string> {
  const ls = (p.lines as Line[] | undefined) ?? [];
  const lineFields = (priceKey: "cost") => Object.fromEntries(ls.flatMap((l, i) => [
    [`line_${i}_variant`, String(l.variantId)], [`line_${i}_quantity`, String(l.quantity)], [`line_${i}_${priceKey}`, l.price.toFixed(2)],
  ]));
  const note = (extra: string) => [String(p.note ?? ""), extra].filter(Boolean).join(" · ").slice(0, 500);
  switch (kind) {
    case "SALE":
      return {
        mode: "DRAFT", branch_id: String(p.branchId), customer_name: String(p.customerName ?? ""), customer_phone: String(p.customerPhone ?? ""),
        invoice_date: String(p.date), submit_token: token, remarks: note("Prepared by the assistant"),
        lines_json: JSON.stringify(ls.map((l) => ({ variantId: l.variantId, quantity: String(l.quantity), price: l.price.toFixed(2), discount: "0" }))),
        payments_json: "[]",
      };
    case "PURCHASE":
      return {
        supplier_id: String(p.supplierId), location_id: String(p.locationId), supplier_invoice_no: String(p.invoiceNo ?? ""),
        invoice_date: String(p.date), remarks: note("Prepared by the assistant"), ...lineFields("cost"),
      };
    case "PURCHASE_ORDER":
      return {
        supplier_id: String(p.supplierId), location_id: String(p.locationId), order_date: String(p.date), expected_date: String(p.expectedDate ?? ""),
        remarks: note("Prepared by the assistant"), ...lineFields("cost"),
      };
    case "STAFF_ADVANCE":
      return {
        employee_id: String(p.employeeId), amount: String(p.amount), account: String(p.account), how: String(p.how), given_on: String(p.date),
        instalment: String(p.instalment ?? ""), note: note("Prepared by the assistant"),
      };
    case "ATTENDANCE":
      return {
        employee_id: String(p.employeeId), work_date: String(p.date), status: String(p.status), in_time: String(p.inTime ?? ""),
        out_time: String(p.outTime ?? ""), note: note("By the assistant"), month: String(p.date).slice(0, 7),
      };
    case "PAYROLL":
      return { month: String(p.month) };
    default:
      return {};
  }
}
