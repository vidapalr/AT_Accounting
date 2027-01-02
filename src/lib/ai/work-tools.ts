import "server-only";

/**
 * The tools that let the assistant prepare work. Lookups only read. `save_draft` writes ONLY to the
 * assistant's own draft list (acct_ai_drafts): nothing reaches the books, stock or staff records until a
 * person approves the draft on "Assistant drafts to approve", which runs the normal screen's own save code.
 */
import { createHash } from "node:crypto";
import { isMissingColumn } from "@/lib/db-errors";
import type { Pool, RowDataPacket } from "mysql2/promise";

import { actionFingerprint, checkDraft, DRAFT_WORDS, draftFacts, expectedOf, type Expected } from "./draft-kinds";
import { addToPlan, matchAction, planOf, tickOff } from "./action-plan";
import { LETTER_TYPES } from "@/lib/staff-letters";
import { customerBalances } from "@/lib/customer-balance";
import { duesReminderText, waLink } from "./dues";

type Row = RowDataPacket & Record<string, string | number | null>;
/**
 * `seeCosts`: the person may see buying costs (review D25, AI-01). Left out (staff on WhatsApp, anyone without the
 * purchases screen) means no buying cost ever reaches the assistant. `messageId`: the WhatsApp message being answered
 * (review D25, AI-02), so one message can make one draft of each thing however often it arrives.
 */
export type WorkContext = { businessId: number; userId: number | null; source: "CHAT" | "PHOTO" | "WHATSAPP"; fromPhone?: string | null; today: string; shop: string; seeCosts?: boolean; messageId?: string | null; requestId?: string | null };

const like = (s: unknown) => `%${String(s ?? "").trim().slice(0, 40).replace(/[%_]/g, "")}%`;

export const WORK_TOOL_DEFS = [
  {
    name: "find_items",
    description: "Find products by name, code or barcode words. Returns variantId (needed for drafts), name, size, colour, code, shop price, suggested price and stock in hand (and the last buying cost, only for people allowed to see it).",
    input_schema: { type: "object", properties: { search: { type: "string" } }, required: ["search"] },
  },
  {
    name: "find_customers",
    description: "Find customers by name or phone. Returns name, phone and what they owe (positive) or are owed (negative).",
    input_schema: { type: "object", properties: { search: { type: "string" } }, required: ["search"] },
  },
  {
    name: "find_suppliers",
    description: "Find suppliers by name or phone. Returns supplierId (needed for drafts) and name.",
    input_schema: { type: "object", properties: { search: { type: "string" } }, required: ["search"] },
  },
  {
    name: "find_staff",
    description: "Find staff by name or phone. Returns employeeId (needed for drafts), name, job, type of work.",
    input_schema: { type: "object", properties: { search: { type: "string" } }, required: [] },
  },
  {
    name: "find_places",
    description: "Shops (branchId), warehouses (locationId), cash drawers and bank accounts that can pay (account like CASH:1 or BANK:2, and drawerId for spending), plus the staff letter types.",
    input_schema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "dues_reminders",
    description: "Customers who owe money, largest first, each with a polite WhatsApp reminder ready to send with one tap (a link). Use to chase dues.",
    input_schema: { type: "object", properties: { limit: { type: "number" } }, required: [] },
  },
  {
    // Review D27-04 (21 Dec 2026): the list of separate actions, written down before any draft (action-plan.ts).
    name: "plan_actions",
    description: [
      "Call this FIRST, before any save_draft: list every separate action this message asks for (one item per draft to save), e.g. stock received AND money spent are two items.",
      "Items already on the list are kept; you may add missing ones but never remove any. Each item is finished only by a saved draft.",
      "Give each item's expect: the amount exactly as the message says (required when money moves), and the person and date if given. A draft is accepted only if it matches.",
      "If the message asks for no work (only a question), do not call this.",
    ].join(" "),
    input_schema: {
      type: "object",
      properties: { actions: { type: "array", items: { type: "object", properties: {
        kind: { type: "string", enum: Object.keys(DRAFT_WORDS) }, summary: { type: "string" },
        // Review D29-02 (21 Dec 2026): the facts the message gives, checked against the saved draft.
        expect: { type: "object", description: "What the message says: amount (total rupees; required for SALE, PURCHASE, PURCHASE_ORDER, SHOP_SPENDING, STAFF_ADVANCE), person (name, if given), date (YYYY-MM-DD, only if the message names a day), account (drawer or bank, if named)", properties: { amount: { type: "number" }, person: { type: "string" }, date: { type: "string" }, account: { type: "string", description: "the drawer or bank account named in the message, if any" } } },
      }, required: ["kind", "summary"] } } },
      required: ["actions"],
    },
  },
  {
    name: "save_draft",
    description: [
      "Save a piece of work as a DRAFT for a person to approve. It changes nothing by itself. Look up every id first; never invent one.",
      "kinds and details:",
      "SALE {branchId, customerName, customerPhone?, date?, lines:[{variantId, name, quantity, price}], note?}",
      "PURCHASE (a supplier bill, e.g. read from a photo) {supplierId, supplierName, locationId (warehouse), invoiceNo?, date?, lines:[{variantId, name, quantity, cost}], note?}",
      "PURCHASE_ORDER {supplierId, supplierName, locationId, date?, expectedDate?, lines:[{variantId, name, quantity, cost}], note?}",
      "SHOP_SPENDING {amount, drawerId, drawerName, kind: DAILYWAGES|TRANSPORT|PACKING|REPAIR|SUPPLIES|PHONE|ADVERT|OTHER, payee?, note?}",
      "STAFF_ADVANCE {employeeId, employeeName, amount, account (CASH:n or BANK:n), accountName (the drawer or bank's name), how? (UPI|BANK_TRANSFER|CHEQUE for a bank), instalment?, date?, note?}",
      "ATTENDANCE {employeeId, employeeName, date, status: PRESENT|HALF_DAY|ABSENT|LEAVE|WEEKLY_OFF|HOLIDAY, inTime? HH:MM, outTime? HH:MM, note?}",
      "PAYROLL {month: YYYY-MM} (works out the pay slips from attendance; nothing is paid)",
      "LETTER {employeeId, employeeName, letterType (a key from find_places letters)}",
      "NOTE {text} (anything else the owner should see)",
    ].join("\n"),
    input_schema: {
      type: "object",
      properties: { kind: { type: "string", enum: Object.keys(DRAFT_WORDS) }, details: { type: "object" }, action: { type: "integer", description: "the number of the item on plan_actions' list that this draft does" } },
      required: ["kind", "details"],
    },
  },
] as const;

export const WORK_TOOL_NAMES = new Set<string>(WORK_TOOL_DEFS.map((t) => t.name));

export async function runWorkTool(db: Pool, ctx: WorkContext, name: string, input: Record<string, unknown>): Promise<unknown> {
  const b = ctx.businessId;
  switch (name) {
    case "find_items": {
      const [rows] = await db.query<Row[]>(
        `SELECT v.id, p.product_name, v.sku, v.barcode, v.size_label, v.color_name, v.shop_price, sp.suggested_price,
                (SELECT m.unit_cost FROM acct_stock_movements m WHERE m.legal_business_id = v.legal_business_id AND m.variant_id = v.id AND m.quantity_change > 0 AND m.unit_cost IS NOT NULL ORDER BY m.movement_date DESC, m.id DESC LIMIT 1) AS last_cost,
                (SELECT COALESCE(SUM(m2.quantity_change), 0) FROM acct_stock_movements m2 WHERE m2.legal_business_id = v.legal_business_id AND m2.variant_id = v.id) AS qty
           FROM acct_product_variants v
           JOIN acct_products p ON p.id = v.product_id AND p.legal_business_id = v.legal_business_id
           LEFT JOIN acct_selling_prices sp ON sp.legal_business_id = v.legal_business_id AND sp.variant_id = v.id
          WHERE v.legal_business_id = ? AND v.status = 'ACTIVE' AND (p.product_name LIKE ? OR v.sku LIKE ? OR v.barcode = ?)
          ORDER BY p.product_name LIMIT 15`,
        [b, like(input.search), like(input.search), String(input.search ?? "").trim()]
      );
      // Review D25 (AI-01): the buying cost is added only for a person allowed to see it; never for staff.
      return rows.map((r) => ({
        variantId: Number(r.id), name: [r.product_name, r.size_label, r.color_name].filter(Boolean).join(" "), code: r.sku,
        shopPrice: r.shop_price == null ? null : Number(r.shop_price), suggestedPrice: r.suggested_price == null ? null : Number(r.suggested_price),
        ...(ctx.seeCosts === true ? { lastCost: r.last_cost == null ? null : Number(r.last_cost) } : {}), inStock: Number(r.qty),
      }));
    }
    case "find_customers": {
      const [rows] = await db.query<Row[]>(
        `SELECT id, full_name, phone FROM acct_customers WHERE legal_business_id = ? AND status = 'ACTIVE' AND (full_name LIKE ? OR phone LIKE ?) ORDER BY full_name LIMIT 10`,
        [b, like(input.search), like(input.search)]
      );
      const bal = await customerBalances(db, b, { customerIds: rows.map((r) => Number(r.id)), includeSupplier: true }).catch(() => new Map<number, { net: bigint }>());
      return rows.map((r) => {
        const x = bal.get(Number(r.id));
        return { name: r.full_name, phone: r.phone, owes: x?.net != null ? Number(x.net) / 100 : null };
      });
    }
    case "find_suppliers": {
      const [rows] = await db.query<Row[]>(
        `SELECT id, supplier_name, mobile FROM acct_suppliers WHERE legal_business_id = ? AND status = 'ACTIVE' AND (supplier_name LIKE ? OR mobile LIKE ?) ORDER BY supplier_name LIMIT 10`,
        [b, like(input.search), like(input.search)]
      );
      return rows.map((r) => ({ supplierId: Number(r.id), name: r.supplier_name, phone: r.mobile }));
    }
    case "find_staff": {
      const [rows] = await db.query<Row[]>(
        `SELECT id, full_name, job_title, employment_type, phone FROM acct_employees WHERE legal_business_id = ? AND status = 'ACTIVE' AND (full_name LIKE ? OR phone LIKE ?) ORDER BY full_name LIMIT 15`,
        [b, like(input.search), like(input.search)]
      );
      return rows.map((r) => ({ employeeId: Number(r.id), name: r.full_name, job: r.job_title, type: r.employment_type }));
    }
    case "find_places": {
      const [branches] = await db.query<Row[]>(`SELECT id, branch_name FROM acct_branches WHERE legal_business_id = ? AND status = 'ACTIVE' ORDER BY id`, [b]);
      const [locs] = await db.query<Row[]>(`SELECT id, location_name, location_type FROM acct_inventory_locations WHERE legal_business_id = ? AND status = 'ACTIVE' ORDER BY id`, [b]);
      const [cash] = await db.query<Row[]>(`SELECT id, cash_name FROM acct_cash_accounts WHERE legal_business_id = ? AND status = 'ACTIVE' ORDER BY id`, [b]);
      const [banks] = await db.query<Row[]>(
        `SELECT id, bank_name FROM acct_bank_accounts WHERE legal_business_id = ? AND status = 'ACTIVE' AND ownership_type = 'BUSINESS' AND verification_status = 'VERIFIED' AND can_send = 1 ORDER BY id`, [b]
      ).catch(() => [[] as Row[]]);
      return {
        shops: branches.map((r) => ({ branchId: Number(r.id), name: r.branch_name })),
        warehouses: locs.filter((r) => r.location_type === "CENTRAL_WAREHOUSE").map((r) => ({ locationId: Number(r.id), name: r.location_name })),
        // Tracker 1.79 (22 Dec 2026): goods can arrive straight into a shop too (purchases and purchase orders).
        shopStockPlaces: locs.filter((r) => r.location_type === "RETAIL").map((r) => ({ locationId: Number(r.id), name: r.location_name })),
        cashDrawers: cash.map((r) => ({ drawerId: Number(r.id), account: `CASH:${r.id}`, name: r.cash_name })),
        banksThatPay: banks.map((r) => ({ account: `BANK:${r.id}`, name: r.bank_name })),
        letters: LETTER_TYPES.map((t) => ({ letterType: t.key, name: t.label })),
      };
    }
    case "dues_reminders": {
      const limit = Math.min(30, Math.max(1, Number(input.limit) || 10));
      const owing = await customersWhoOwe(db, b, limit);
      return owing.map((c) => ({ ...c, message: duesReminderText(c.name, c.owes, ctx.shop), sendLink: c.phone ? waLink(c.phone, duesReminderText(c.name, c.owes, ctx.shop)) : null }));
    }
    case "plan_actions": {
      const ref = ctx.messageId ? `wa:${ctx.messageId}` : ctx.requestId ? `chat:${ctx.requestId}` : null;
      if (!ref) return { listed: false, note: "No list is kept for this request; save the drafts directly." };
      const raw = Array.isArray(input.actions) ? (input.actions as Array<Record<string, unknown>>) : [];
      const listed = raw.map((a) => ({ kind: String(a.kind ?? ""), summary: String(a.summary ?? "").trim(), expect: a.expect })).filter((a) => Object.hasOwn(DRAFT_WORDS, a.kind) && a.summary.length > 0).slice(0, 20);
      // Review D29-02: every action's facts are checked first; one wrong item and nothing is listed (ask again whole).
      const actions: Array<{ kind: string; summary: string; expected: Expected }> = [];
      for (const a of listed) {
        const e = expectedOf(a.kind, a.expect);
        if (!e.ok) return { listed: false, problem: `${a.summary}: ${e.error}` };
        actions.push({ kind: a.kind, summary: a.summary, expected: e.expected });
      }
      const plan = await addToPlan(db, b, ref, actions);
      if (plan === "unavailable") return { listed: false, note: "No list is kept yet; save the drafts directly." };
      return { listed: true, list: plan.map((i) => ({ action: i.seq, kind: i.kind, summary: i.summary, expect: i.expected, done: i.draftId !== null })) };
    }
    case "save_draft": {
      const kind = String(input.kind ?? "");
      const checked = checkDraft(kind, (input.details ?? {}) as Record<string, unknown>, ctx.today);
      if (!checked.ok) return { saved: false, problem: checked.error };
      /*
       * Author: Ravi Shanker Vidapalapati
       * Change (20 Dec 2026, review D25: AI-02): the same request never makes a second draft.
       *  - From a WhatsApp message: the draft's key is made from the message id and the draft itself, and is unique per
       *    company (migration 143), so the same message delivered again, or the assistant saving the same thing twice
       *    for it, finds the first draft. Two different messages make two drafts.
       * Change (21 Dec 2026, review D25-F05): a chat request carries its own reference from the screen (requestId), used
       *    the same way as a WhatsApp message id. Before: chat drafts were matched by reading for an identical waiting
       *    draft, so two identical requests arriving at the same moment both saved one. Now: the unique key decides, so
       *    two at once give one draft, and two separate requests (two references) with the same words give two.
       *    Without a reference (a page opened before this release), the earlier 10-minute check is kept.
       *  - Each draft records where it came from (source_ref, migration 144): wa:<message id> or chat:<request id>, so a
       *    later attempt of the same WhatsApp message can see that its draft is already saved (staff-whatsapp.ts).
       * Before 143/144 are run, the draft is saved with what the table has (no key, or no source).
       */
      /*
       * Author: Ravi Shanker Vidapalapati
       * Change (22 Dec 2026, review D29-02 retest): the money account is read from the database by its number, and the
       * draft carries the real name. Before: the name the assistant wrote was trusted, so a draft saying "Drawer 1" with
       * the number of Drawer 2 matched an action for Drawer 1. Now: an unknown or closed account refuses the draft, and
       * the comparison uses the real name of the account the number points to.
       */
      const real = await realAccount(db, b, kind, checked.payload);
      if (!real.ok) return { saved: false, problem: real.problem };
      const payloadJson = JSON.stringify(checked.payload);
      const ref = ctx.messageId ? `wa:${ctx.messageId}` : ctx.requestId ? `chat:${ctx.requestId}` : null;
      const sender = ref ?? `who:${ctx.userId ?? ""}:${ctx.fromPhone ?? ""}`;
      // Review D26-02 (21 Dec 2026): the key is made from the action's facts (actionFingerprint), not the assistant's
      // wording, so one request asking the same thing twice in other words still gives one draft.
      const key = ref ? createHash("sha256").update(JSON.stringify([b, ctx.source, sender, kind, actionFingerprint(kind, checked.payload)])).digest("hex") : null;
      /*
       * Change (21 Dec 2026, review D27-01): a draft saved by the earlier version (migration 144's key, made from the
       * whole draft) is found too, by that key and by the action's facts among the drafts of the same request; before,
       * a retry after the upgrade saved a second draft. Nothing is deleted, and separate requests still make their own.
       */
      const legacyKey = ref ? createHash("sha256").update(JSON.stringify([b, ctx.source, sender, kind, payloadJson])).digest("hex") : null;
      const byKey = async (k: string) => {
        const [rows] = await db.execute<Row[]>(`SELECT id FROM acct_ai_drafts WHERE legal_business_id = ? AND draft_key = ? LIMIT 1`, [b, k]);
        return Array.isArray(rows) && rows[0] ? Number(rows[0].id) : null;
      };
      const already = async (): Promise<number | null> => {
        if (key && legacyKey) {
          const found = (await byKey(key)) ?? (await byKey(legacyKey));
          if (found !== null) return found;
          const [mine] = await db.execute<Row[]>(
            `SELECT id, payload_json FROM acct_ai_drafts WHERE legal_business_id = ? AND source_ref = ? AND kind = ? ORDER BY id`, [b, (ref as string).slice(0, 140), kind]);
          const fp = actionFingerprint(kind, checked.payload);
          const hit = Array.isArray(mine) ? mine.find((d) => { try { return actionFingerprint(kind, JSON.parse(String(d.payload_json))) === fp; } catch { return false; } }) : undefined;
          return hit ? Number(hit.id) : null;
        }
        const [rows] = await db.execute<Row[]>(
          `SELECT id FROM acct_ai_drafts WHERE legal_business_id = ? AND kind = ? AND payload_json = ? AND source = ? AND status = 'WAITING'
              AND created_by <=> ? AND from_phone <=> ? AND created_at >= NOW() - INTERVAL 10 MINUTE ORDER BY id DESC LIMIT 1`,
          [b, kind, payloadJson, ctx.source, ctx.userId, ctx.fromPhone ?? null]);
        return Array.isArray(rows) && rows[0] ? Number(rows[0].id) : null;
      };
      const wanted = Number.isInteger(input.action) ? Number(input.action) : null;
      const facts = draftFacts(kind, checked.payload, ctx.today); // review D29-02: compared with the listed action
      const same = await already().catch((e) => { if (isMissingColumn(e)) return null; throw e; });
      if (same !== null) {
        if (ref) await tickOff(db, b, ref, kind, same, wanted, facts);
        return { saved: true, draftId: same, already: true, summary: checked.summary, next: "The same draft is already waiting on 'Assistant drafts to approve'. Nothing was saved twice." };
      }
      // Review D27-04: with a list (migration 147), a new draft must do an action on it that is still to do.
      if (ref) {
        const plan = await planOf(db, b, ref);
        if (plan !== "unavailable") {
          if (plan.length === 0) return { saved: false, problem: "First call plan_actions with every separate action this message asks for, then save each one." };
          /*
           * Author: Ravi Shanker Vidapalapati
           * Change (2 Jan 2027, GitHub run 53272836578 "three at once still give one draft": expected 1, actual 2).
           * Before: an attempt that found no draft, then found the list's action already ticked off by another attempt
           * of the same message saving at that moment, answered "There is no NOTE action still to do" (13 of 300
           * rounds of five saves at once; never two drafts). Now: before that refusal the draft is looked for again;
           * when the other attempt saved it, the same draft is returned as "already saved". Why: the assistant must
           * not tell the person the work is not there when it has just been saved.
           */
          if (!plan.some((i) => i.draftId === null && i.kind === kind)) {
            const savedMeanwhile = await already().catch((e) => { if (isMissingColumn(e)) return null; throw e; });
            if (savedMeanwhile !== null) {
              await tickOff(db, b, ref, kind, savedMeanwhile, wanted, facts);
              return { saved: true, draftId: savedMeanwhile, already: true, summary: checked.summary, next: "The same draft is already waiting on 'Assistant drafts to approve'. Nothing was saved twice." };
            }
            return { saved: false, problem: `There is no ${kind} action still to do on this message's list. Add it with plan_actions if the message asks for it.` };
          }
          // Review D29-02: the draft must match an open action's facts (amount, person, date), not only its kind.
          const m = matchAction(plan, kind, facts, wanted);
          if ("problems" in m) return { saved: false, problem: `This draft does not match the message: ${m.problems.join(" | ")}. Correct the draft to what the message says; nothing was saved.` };
        }
      }
      const base = [b, kind, checked.summary.slice(0, 400), payloadJson, ctx.source, ctx.userId, ctx.fromPhone ?? null];
      const attempts: Array<[string, unknown[]]> = [
        [`INSERT INTO acct_ai_drafts (legal_business_id, kind, summary, payload_json, source, created_by, from_phone, draft_key, source_ref) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [...base, key, ref?.slice(0, 140) ?? null]],
        [`INSERT INTO acct_ai_drafts (legal_business_id, kind, summary, payload_json, source, created_by, from_phone, draft_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [...base, key]],
        [`INSERT INTO acct_ai_drafts (legal_business_id, kind, summary, payload_json, source, created_by, from_phone) VALUES (?, ?, ?, ?, ?, ?, ?)`, base],
      ];
      let res: unknown;
      for (const [sql, values] of attempts) {
        try {
          [res] = await db.execute(sql, values as never[]);
          break;
        } catch (e) {
          if (isMissingColumn(e) && sql !== attempts[attempts.length - 1][0]) continue; // an older table: fewer columns
          if ((e as { code?: string }).code === "ER_DUP_ENTRY") {
            // The same request's draft was saved at the same moment by another attempt: that one stands.
            const first = await already();
            if (ref && first !== null) await tickOff(db, b, ref, kind, first, wanted, facts);
            return { saved: true, draftId: first, already: true, summary: checked.summary, next: "The same draft is already waiting on 'Assistant drafts to approve'. Nothing was saved twice." };
          }
          throw e;
        }
      }
      const newId = Number((res as { insertId: number }).insertId);
      if (ref) await tickOff(db, b, ref, kind, newId, wanted, facts);
      return { saved: true, draftId: newId, summary: checked.summary, next: "It waits on 'Assistant drafts to approve'. Nothing changed yet." };
    }
    default:
      return { error: `Unknown tool ${name}` };
  }
}

/** Customers who owe money (after returns and credit), largest first, with their phone. */
export async function customersWhoOwe(db: Pool, businessId: number, limit: number): Promise<Array<{ customerId: number; name: string; phone: string | null; owes: number }>> {
  const [rows] = await db.query<Row[]>(
    `SELECT DISTINCT c.id, c.full_name, c.phone FROM acct_customers c
       JOIN acct_sales_headers h ON h.customer_id = c.id AND h.legal_business_id = c.legal_business_id AND h.status = 'POSTED'
      WHERE c.legal_business_id = ? AND c.status = 'ACTIVE'`,
    [businessId]
  );
  if (rows.length === 0) return [];
  const bal = await customerBalances(db, businessId, { customerIds: rows.map((r) => Number(r.id)), includeSupplier: true });
  return rows
    .map((r) => ({ customerId: Number(r.id), name: String(r.full_name), phone: r.phone ? String(r.phone) : null, owes: Number(bal.get(Number(r.id))?.net ?? 0n) / 100 }))
    .filter((c) => c.owes > 0.5)
    .sort((a, b) => b.owes - a.owes)
    .slice(0, limit);
}

/** Puts the real name of the draft's money account (by its number, this company, active) into the draft. */
async function realAccount(db: Pool, b: number, kind: string, p: Record<string, unknown>): Promise<{ ok: true } | { ok: false; problem: string }> {
  const cash = async (id: number) => {
    const [r] = await db.execute<Row[]>(`SELECT cash_name FROM acct_cash_accounts WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE'`, [b, id]);
    return r[0] ? String(r[0].cash_name) : null;
  };
  if (kind === "SHOP_SPENDING") {
    const name = await cash(Number(p.drawerId));
    if (name === null) return { ok: false, problem: `There is no open cash drawer number ${String(p.drawerId)}. Use find_places; nothing was saved.` };
    p.drawerName = name;
  } else if (kind === "STAFF_ADVANCE") {
    const m = /^(CASH|BANK):(\d+)$/.exec(String(p.account ?? ""));
    if (!m) return { ok: false, problem: "The account must be CASH:n or BANK:n from find_places; nothing was saved." };
    let name: string | null;
    if (m[1] === "CASH") name = await cash(Number(m[2]));
    else {
      const [r] = await db.execute<Row[]>(
        `SELECT bank_name FROM acct_bank_accounts WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE' AND ownership_type = 'BUSINESS'`, [b, Number(m[2])]);
      name = r[0] ? String(r[0].bank_name) : null;
    }
    if (name === null) return { ok: false, problem: `There is no open account ${String(p.account)}. Use find_places; nothing was saved.` };
    p.accountName = name;
  }
  return { ok: true };
}
