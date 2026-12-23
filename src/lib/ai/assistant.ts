import "server-only";

/**
 * The assistant: sends the question (and a photo, if given) to the AI service (Claude or Ollama, llm.ts) with the lookup
 * tools in tools.ts and, for people allowed to prepare work, the tools in work-tools.ts. It runs the tools the
 * model asks for (for the signed-in company only) and returns the answer. It can never change the books:
 * the only thing it can write is a draft on "Assistant drafts to approve", which a person approves.
 */
import type { Feature } from "@/lib/access";
import type { Pool } from "mysql2/promise";

import { aiNotReadyWords, aiProvider, aiReady, aiTurn, type AiBlock, type AiMessage, type AiTool } from "./llm";
import { runTool, TOOL_DEFS } from "./tools";
import { runWorkTool, WORK_TOOL_DEFS, WORK_TOOL_NAMES, type WorkContext } from "./work-tools";

export type ChatTurn = { role: "user" | "assistant"; text: string };

/**
 * Change (23 Dec 2026, tracker 1.84), Ravi Shanker Vidapalapati: Before: the Anthropic API was called here directly.
 * Now: through aiTurn (llm.ts), so the server's AI_PROVIDER decides between Claude and Ollama; the tools allowed, the
 * drafts-only rule and the steps are unchanged. On Ollama the whole answer must finish within 100 seconds (the
 * hosting stops a request at 120).
 */
export const assistantReady = aiReady;

const MAX_ROUNDS = 10;

function systemPrompt(shop: string, today: string, canPrepare: boolean): string {
  return [
    `You help the people of ${shop}, a retail and trading business in India. Today is ${today} (India time).`,
    "Use the tools to look figures up; never guess a number. Amounts are in Indian rupees: write them like ₹1,23,456.",
    "The financial year runs 1 April to 31 March. 'This month' means from the 1st of the current month to today.",
    "Answer in short, plain words a shopkeeper uses, with the key numbers first, then one or two practical suggestions if useful.",
    canPrepare
      ? [
          "You can also PREPARE work as drafts with save_draft: a bill, a supplier bill (for example read from a photo), a purchase order, money spent from a drawer, a staff advance, an attendance correction, pay slips for a month, a staff letter, or a note.",
          "Look up every id with the find_ tools first and never invent one. If something needed is missing or unclear (which shop, which supplier, the quantity), ask one short question instead of guessing.",
          "A draft changes nothing: it waits on 'Assistant drafts to approve' until a person approves it. After saving, say in one line what was drafted and that it is waiting for approval.",
          "Before the first save_draft, call plan_actions with every separate action the message asks for (one item per draft); then save each, giving its action number. Never say work is saved unless save_draft said so.",
          "To chase dues, use dues_reminders and give the send links; the person taps a link to send it on WhatsApp.",
          "Never claim that anything was posted, paid, sent or changed. You cannot delete or cancel anything.",
        ].join("\n")
      : "You can only read figures. If asked to change, post, send or delete anything, say that you can only answer questions and point to the screen where it is done.",
    "If the figures cannot answer the question, say so plainly.",
  ].join("\n");
}

export type AskInput = {
  businessId: number; shop: string; today: string; history: ChatTurn[]; question: string;
  /** People allowed to prepare drafts get the work tools (who asked, and from where). */
  work?: Omit<WorkContext, "businessId" | "today" | "shop"> | null;
  /** A staff member on WhatsApp: only the drafting tools (no figures, no dues, no customer balances). */
  staffName?: string | null;
  /** A photo of a bill or receipt to read. */
  image?: { mediaType: "image/jpeg" | "image/png" | "image/webp" | "image/gif"; base64: string } | null;
  /**
   * Review D25-F02 (21 Dec 2026): for a WhatsApp message, a failure is thrown (so the message is tried again) instead
   * of being answered in words. Before: "could not answer just now" was sent and the message counted as done.
   */
  throwOnFailure?: boolean;
  /** Review D27 (21 Dec 2026): told the name of each lookup the answer used, so a stored answer can be checked later. */
  onTool?: (name: string) => void;
  /**
   * Review D25-F03 (21 Dec 2026): what the person may see, as on the screens (canAccess with VIEW). Each lookup tool,
   * and each sensitive part of an answer, is given only when the matching screen would be. Missing = no lookups at all.
   */
  canSee?: (feature: Feature) => boolean;
};

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, review D25-F03): the assistant follows the screens. Each tool is offered, and run, only for a
 * person who may open the screen that shows the same figures; deny by default (a tool not listed here is not given).
 * Before: anyone who could open the assistant (Reports) got every lookup, and only the buying cost was checked.
 * Now:
 *  - sales_and_products, profit, expenses_and_payments: Reports (Sales and purchases report, Profit, Cash flow).
 *  - stock: Stock (stock in hand) or Reports; its cost value only with Reports (the Stock value screen shows it to
 *    Reports), otherwise quantity and shop price only.
 *  - dues: customers' dues with Customers (Who owes, and how long); suppliers owed with Purchases (Suppliers).
 *  - find_items: drafting; its last buying cost only with Purchases (work-tools.ts).
 *  - find_customers and dues_reminders: Customers; find_suppliers: Purchases; find_staff: Salary or drafting
 *    attendance (names and job only, never pay); find_places, save_draft: Assistant work with EDIT (checked in ai-actions).
 */
export const TOOL_ACCESS: Record<string, Feature[]> = {
  sales_and_products: ["reports"], profit: ["reports"], expenses_and_payments: ["reports"],
  stock: ["stock", "reports"], dues: ["customers", "purchases"],
  find_items: ["ai_work"], find_customers: ["customers"], find_suppliers: ["purchases"], find_staff: ["salary", "ai_work"],
  find_places: ["ai_work"], dues_reminders: ["customers"], save_draft: ["ai_work"], plan_actions: ["ai_work"],
};
/**
 * Whether a stored chat answer may be shown again to this person.
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, review D29-01): Before: only the lookups were checked, but the same lookup gives buying costs
 * only to people with Purchases access, so an answer with costs was shown again after Purchases was taken away.
 * Change (21 Dec 2026, review D29-01 retest): Before: "costs" alone was marked, so an answer with customer dues was
 * shown again after Customers access was removed (the dues lookup stays allowed through Purchases). Now: the answer
 * records every access its lookups were given ("f:customers", "f:purchases"...; buying costs as "f:purchases"), and is
 * shown again only to someone who still has every one of them. Answers stored before this (no "v3") are not reused.
 */
export const STORED_ANSWER_VERSION = "v3";
/** What a stored answer depended on: its lookups and every access those lookups were given at the time. */
export function answerDependsOn(used: string[], canSee: ((f: Feature) => boolean) | undefined, seeCosts: boolean): string[] {
  const tools = [...new Set(used.filter((t) => Object.hasOwn(TOOL_ACCESS, t)))];
  const features = new Set<string>();
  for (const t of tools) for (const f of TOOL_ACCESS[t]) if (canSee?.(f)) features.add(f);
  if (seeCosts) features.add("purchases");
  return [STORED_ANSWER_VERSION, ...tools, ...[...features].sort().map((f) => `f:${f}`)];
}
export function storedAnswerAllowed(tools: string[] | null, canSee: ((f: Feature) => boolean) | undefined): boolean {
  if (!tools || !tools.includes(STORED_ANSWER_VERSION)) return false;
  return tools.filter((t) => t !== STORED_ANSWER_VERSION).every((t) => (t.startsWith("f:") ? Boolean(canSee?.(t.slice(2) as Feature)) : toolAllowed(t, canSee)));
}

/** Whether this person may be given this tool: any one of its features, as on the screens. */
export function toolAllowed(name: string, canSee: ((f: Feature) => boolean) | undefined): boolean {
  const needs = TOOL_ACCESS[name];
  return Boolean(canSee && needs && needs.some((f) => canSee(f)));
}

export async function askAssistant(db: Pool, input: AskInput): Promise<string> {
  if (!assistantReady()) return aiNotReadyWords();
  const canPrepare = Boolean(input.work);
  const workCtx: WorkContext | null = input.work ? { ...input.work, businessId: input.businessId, today: input.today, shop: input.shop } : null;
  const staff = Boolean(input.staffName);
  const STAFF_TOOLS = new Set(["find_items", "find_suppliers", "find_staff", "find_places", "plan_actions", "save_draft"]);
  const tools = staff
    ? WORK_TOOL_DEFS.filter((t) => STAFF_TOOLS.has(t.name))
    : (canPrepare ? [...TOOL_DEFS, ...WORK_TOOL_DEFS] : TOOL_DEFS).filter((t) => toolAllowed(t.name, input.canSee)); // review D25-F03
  const allowed = new Set<string>(tools.map((t) => t.name));
  const question = input.question || (input.image ? "Read this photo. If it is a supplier bill or a receipt, prepare the matching draft." : "");
  const messages: AiMessage[] = [
    ...input.history.slice(-8).map((t) => ({ role: t.role, content: t.text })),
    {
      role: "user",
      content: input.image
        ? [{ type: "image", source: { type: "base64", media_type: input.image.mediaType, data: input.image.base64 } }, { type: "text", text: question }]
        : question,
    },
  ];
  const system = systemPrompt(input.shop, input.today, canPrepare) + (staff
    ? `\nYou are replying on WhatsApp to ${input.staffName}, a staff member. Never share sales, profit, money, dues or customer figures with staff. Only prepare drafts (stock received, a supplier bill, money spent from the drawer, attendance, an advance request, or a NOTE for the owner). Reply in one or two short lines.`
    : "");
  const local = aiProvider() === "ollama";
  const deadline = Date.now() + (local ? 100000 : 10 * 60000);
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const left = deadline - Date.now();
    if (left < 5000) break;
    const turn = await aiTurn({ job: staff ? "staff" : "ask", system, messages, tools: tools as AiTool[], maxTokens: 2000, timeoutMs: Math.min(local ? 90000 : 60000, left) });
    if (!turn.ok) {
      console.error("Assistant API error", turn.status, turn.reason);
      if (input.throwOnFailure) throw new Error(`The assistant could not be reached (${turn.unreachable ? "no answer" : `status ${turn.status}`}${turn.reason ? `: ${turn.reason}` : ""}).`);
      if (!local && turn.status === 401) return "The AI key on the server is not accepted. Please check ANTHROPIC_API_KEY.";
      if (local && turn.unreachable) return "The AI server did not answer in time. Please try again in a minute, or ask something shorter.";
      return `The assistant could not answer just now${turn.reason ? ` (${turn.reason})` : ""}. Please try again in a minute.`;
    }
    if (turn.calls.length === 0) return turn.text || "I could not find an answer.";
    messages.push({ role: "assistant", content: turn.assistant });
    const results: AiBlock[] = [];
    for (const b of turn.calls) {
      if (allowed.has(b.name)) input.onTool?.(b.name);
      let out: unknown;
      try {
        out = !allowed.has(b.name)
          ? { error: "Not allowed." }
          : WORK_TOOL_NAMES.has(b.name)
          ? workCtx ? await runWorkTool(db, workCtx, b.name, b.input ?? {}) : { error: "Not allowed." }
          : await runTool(db, input.businessId, b.name, b.input ?? {}, input.canSee ?? (() => false));
      } catch (error) {
        console.error("Assistant tool failed", b.name, error);
        // A draft that could not be saved is a failure of the whole message, never a reply (review D25-F02).
        if (input.throwOnFailure && b.name === "save_draft") throw error;
        out = { error: "That lookup failed." };
      }
      results.push({ type: "tool_result", tool_use_id: b.id, content: JSON.stringify(out, (_k, v) => (typeof v === "bigint" ? Number(v) / 100 : v)).slice(0, 20000) });
    }
    messages.push({ role: "user", content: results });
  }
  if (input.throwOnFailure) throw new Error(local && Date.now() >= deadline - 5000 ? "The AI server took too long for this message." : "The assistant needed too many steps for this message.");
  return local && Date.now() >= deadline - 5000 ? "That took the AI server too long. Please ask something narrower." : "That question needed too many lookups. Please ask something narrower.";
}
