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
      if (!locationId) return bad("Choose where the goods arrive: a warehouse or a shop (locationId from find_places).");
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
      const payload = { employeeId, employeeName: str(p.employeeName, 150), amount, account, accountName: str(p.accountName, 100), how, date, instalment: rupees(p.instalment) ?? "", note: str(p.note, 300) };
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
export function draftForm(kind: DraftKind, p: DraftPayload, token: string, draftId?: number): Record<string, string> {
  const origin = draftId ? `From assistant draft #${draftId}` : "Prepared by the assistant";
  const ls = (p.lines as Line[] | undefined) ?? [];
  const lineFields = (priceKey: "cost") => Object.fromEntries(ls.flatMap((l, i) => [
    [`line_${i}_variant`, String(l.variantId)], [`line_${i}_quantity`, String(l.quantity)], [`line_${i}_${priceKey}`, l.price.toFixed(2)],
  ]));
  const note = (extra: string) => [String(p.note ?? ""), extra].filter(Boolean).join(" · ").slice(0, 500);
  switch (kind) {
    case "SALE":
      return {
        mode: "DRAFT", branch_id: String(p.branchId), customer_name: String(p.customerName ?? ""), customer_phone: String(p.customerPhone ?? ""),
        invoice_date: String(p.date), submit_token: token, remarks: note(origin),
        lines_json: JSON.stringify(ls.map((l) => ({ variantId: l.variantId, quantity: String(l.quantity), price: l.price.toFixed(2), discount: "0" }))),
        payments_json: "[]",
      };
    case "PURCHASE":
      return {
        supplier_id: String(p.supplierId), location_id: String(p.locationId), supplier_invoice_no: String(p.invoiceNo ?? ""),
        invoice_date: String(p.date), remarks: note(origin), ...lineFields("cost"),
      };
    case "PURCHASE_ORDER":
      return {
        supplier_id: String(p.supplierId), location_id: String(p.locationId), order_date: String(p.date), expected_date: String(p.expectedDate ?? ""),
        remarks: note(origin), ...lineFields("cost"),
      };
    case "STAFF_ADVANCE":
      return {
        employee_id: String(p.employeeId), amount: String(p.amount), account: String(p.account), how: String(p.how), given_on: String(p.date),
        instalment: String(p.instalment ?? ""), note: note(origin),
      };
    case "ATTENDANCE":
      return {
        employee_id: String(p.employeeId), work_date: String(p.date), status: String(p.status), in_time: String(p.inTime ?? ""),
        out_time: String(p.outTime ?? ""), note: note(origin), month: String(p.date).slice(0, 7),
      };
    case "PAYROLL":
      return { month: String(p.month) };
    default:
      return {};
  }
}

/**
 * What happened when an approved draft ran the normal screen's save code, read from where that screen sent
 * the person afterwards. ok = the record was made (link = where to see it); otherwise the screen's message.
 */
export function draftOutcome(kind: DraftKind, url: string): { ok: boolean; link: string | null; message: string } {
  const [path, query = ""] = url.split("?");
  const q = new URLSearchParams(query);
  const error = q.get("error");
  if (error) return { ok: false, link: null, message: error };
  if (kind === "SALE") {
    const id = q.get("id");
    if (q.get("result") === "created" && id && /^\d+$/.test(id)) return { ok: true, link: `/accounting/sales/${id}`, message: "Draft bill made" };
    return { ok: false, link: null, message: `The bill was not made (${q.get("result") ?? "unknown reason"}).` };
  }
  if (kind === "PURCHASE") {
    if (/\/accounting\/purchases\/\d+$/.test(path) && q.get("result") === "draft-saved") return { ok: true, link: path, message: "Purchase saved, waiting for goods" };
    return { ok: false, link: null, message: `The purchase was not saved (${q.get("result") ?? "unknown reason"}).` };
  }
  if (kind === "PURCHASE_ORDER") {
    if (/\/accounting\/purchase-orders\/\d+$/.test(path)) return { ok: true, link: path, message: "Purchase order saved" };
    return { ok: false, link: null, message: "The purchase order was not saved." };
  }
  const saved = q.get("saved");
  if (saved) return { ok: true, link: url.slice(0, 300), message: saved.slice(0, 250) };
  return { ok: false, link: null, message: "It was not saved." };
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, review D26-02): what makes two drafts of one request the same action: the facts that would be
 * saved (who, how much, which items and quantities, which account or drawer, which date), never the assistant's own
 * wording (notes, descriptions, names it spelled). Before: the draft key used the whole payload, so "Auto fare ₹200"
 * and "Auto transport fare ₹200" from the same request became two drafts. A note's text is its fact.
 * Limitation: two genuinely separate items with the same facts in one message (₹200 on auto twice) count as one.
 */
export function actionFingerprint(kind: string, p: DraftPayload): string {
  const lines = (v: unknown) => (Array.isArray(v) ? (v as Line[]).map((l) => [l.variantId, l.quantity, l.price]).sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) : []);
  const words = (v: unknown) => String(v ?? "").toLowerCase().replace(/\s+/g, " ").trim();
  switch (kind) {
    case "SALE": return JSON.stringify([p.branchId, String(p.customerPhone ?? "") || words(p.customerName), p.date, lines(p.lines)]);
    case "PURCHASE": return JSON.stringify([p.supplierId, p.locationId, p.date, words(p.invoiceNo), lines(p.lines)]);
    case "PURCHASE_ORDER": return JSON.stringify([p.supplierId, p.locationId, p.date, lines(p.lines)]);
    case "SHOP_SPENDING": return JSON.stringify([p.kind, p.amount, p.drawerId]);
    case "STAFF_ADVANCE": return JSON.stringify([p.employeeId, p.amount, p.account, p.date]);
    case "ATTENDANCE": return JSON.stringify([p.employeeId, p.date, p.status, p.inTime, p.outTime]);
    case "PAYROLL": return JSON.stringify([p.month]);
    case "LETTER": return JSON.stringify([p.employeeId, p.letterType]);
    case "NOTE": return JSON.stringify([words(p.text)]);
    default: return JSON.stringify(p);
  }
}

/*
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, review D29-02): the facts of an action, so a saved draft is checked against what the message
 * asked for, not only its kind. Before: any draft of the right kind ticked an action off (a ₹2,000 draft finished a
 * ₹200 request). Now: an action that moves money must say its amount when it is listed (plan_actions), and only a draft
 * with exactly that amount (to the paisa), and the same person and date when they were given, ticks it off.
 */
export type Expected = { amount?: string; person?: string; date?: string; account?: string };
export const MONEY_KINDS = new Set(["SALE", "PURCHASE", "PURCHASE_ORDER", "SHOP_SPENDING", "STAFF_ADVANCE"]);

/** The facts the assistant listed for an action, checked; an action that moves money must have its amount. */
export function expectedOf(kind: string, raw: unknown): { ok: true; expected: Expected } | { ok: false; error: string } {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const out: Expected = {};
  if (r.amount !== undefined && r.amount !== null && String(r.amount).trim() !== "") {
    const a = rupees(r.amount);
    if (!a) return { ok: false, error: "The amount must be a number above zero." };
    out.amount = a;
  }
  const person = str(r.person, 150);
  if (person) out.person = person;
  const date = str(r.date, 10);
  if (date) { if (!DATE.test(date)) return { ok: false, error: "The date must be YYYY-MM-DD." }; out.date = date; }
  const account = str(r.account, 100);
  if (account) out.account = account;
  if (MONEY_KINDS.has(kind) && !out.amount) return { ok: false, error: `A ${kind} action must say its amount (expect.amount: the total in rupees, as the message says).` };
  return { ok: true, expected: out };
}

/**
 * The same facts read from a checked draft. Amount: the total in rupees with paise ("200.00").
 * Change (21 Dec 2026, review D29-02 retest): also the money account (a drawer's name and number, or an advance's
 * account), and the date a shop spending draft really gets: the day it is saved (today), as the Shop spending screen
 * records it. Before: a spending draft had no date, so a date in the message was never checked.
 */
export function draftFacts(kind: string, p: DraftPayload, today = ""): Expected {
  const total = (v: unknown) => (Array.isArray(v) ? (v as Line[]).reduce((s, l) => s + Math.round(l.quantity * l.price * 100), 0) : 0);
  const paise = (n: number) => (n / 100).toFixed(2);
  switch (kind) {
    case "SALE": return { amount: paise(total(p.lines)), person: String(p.customerName ?? ""), date: String(p.date ?? "") };
    case "PURCHASE": case "PURCHASE_ORDER": return { amount: paise(total(p.lines)), person: String(p.supplierName ?? ""), date: String(p.date ?? "") };
    // Review D32 round (22 Dec 2026): the account is its real name only (save_draft reads it from the database by the
    // number); before, the number was added, so "Drawer 2" with number 1 could pass as "Drawer 1".
    case "SHOP_SPENDING": return { amount: String(p.amount ?? ""), person: String(p.payee ?? ""), date: today, account: String(p.drawerName ?? "") };
    case "STAFF_ADVANCE": return { amount: String(p.amount ?? ""), person: String(p.employeeName ?? ""), date: String(p.date ?? ""), account: String(p.accountName ?? "") };
    case "ATTENDANCE": return { person: String(p.employeeName ?? ""), date: String(p.date ?? "") };
    case "LETTER": return { person: String(p.employeeName ?? "") };
    default: return {};
  }
}

const nameWords = (v: string) => v.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, " ").split(/\s+/).filter((w) => w.length > 1);
// Accounts keep single digits ("Drawer 1" is not "Drawer 2").
const accountWords = (v: string) => v.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, " ").split(/\s+/).filter((w) => w.length > 0);

/**
 * What differs between the listed facts and the draft, in plain words; empty = they agree. An action that moves money
 * with no listed amount (an older list) never agrees: it waits for the owner. A person agrees when every word of the
 * shorter name is in the other ("Ravi" and "Ravi Kumar"); a date only when both are given and equal.
 */
export function factsProblems(kind: string, expected: Expected | null, facts: Expected): string[] {
  const problems: string[] = [];
  if (MONEY_KINDS.has(kind) && !expected?.amount) return ["the list does not say the amount"];
  if (!expected) return [];
  if (expected.amount && Number(expected.amount).toFixed(2) !== Number(facts.amount ?? NaN).toFixed(2)) {
    problems.push(`amount ₹${facts.amount || "?"} but the message asked for ₹${expected.amount}`);
  }
  // Review D29-02 retest (21 Dec 2026): a fact the message gave must be in the draft too; a blank one does not agree.
  if (expected.person) {
    const a = nameWords(expected.person), b = nameWords(facts.person ?? "");
    const [short, long] = a.length <= b.length ? [a, b] : [b, a];
    if (!facts.person?.trim()) problems.push(`no person in the draft but the message named ${expected.person}`);
    else if (short.length === 0 || !short.every((w) => long.includes(w))) problems.push(`person ${facts.person} but the message named ${expected.person}`);
  }
  if (expected.date) {
    if (!facts.date) problems.push(`this draft keeps no date but the message said ${expected.date}`);
    else if (expected.date !== facts.date) problems.push(`date ${facts.date} but the message said ${expected.date}${kind === "SHOP_SPENDING" ? " (shop spending is dated the day it is saved; enter an older spending on Expenses)" : ""}`);
  }
  if (expected.account) {
    const want = accountWords(expected.account), have = accountWords(facts.account ?? "");
    if (have.length === 0) problems.push(`no account or drawer in the draft but the message said ${expected.account}`);
    else if (!want.every((w) => have.includes(w))) problems.push(`account ${facts.account} but the message said ${expected.account}`);
  }
  return problems;
}
