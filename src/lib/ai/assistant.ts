import "server-only";

/**
 * The assistant: sends the question (and a photo, if given) to the Anthropic Messages API with the lookup
 * tools in tools.ts and, for people allowed to prepare work, the tools in work-tools.ts. It runs the tools the
 * model asks for (for the signed-in company only) and returns the answer. It can never change the books:
 * the only thing it can write is a draft on "Assistant drafts to approve", which a person approves.
 */
import type { Pool } from "mysql2/promise";

import { AI_API_KEY, AI_MODEL } from "@/lib/app-config";
import { runTool, TOOL_DEFS } from "./tools";
import { runWorkTool, WORK_TOOL_DEFS, WORK_TOOL_NAMES, type WorkContext } from "./work-tools";

export type ChatTurn = { role: "user" | "assistant"; text: string };

type Block = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> };
type ApiMessage = { role: "user" | "assistant"; content: string | Array<Record<string, unknown>> };

export const assistantReady = () => AI_API_KEY !== "";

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
};

export async function askAssistant(db: Pool, input: AskInput): Promise<string> {
  if (!assistantReady()) return "The assistant is not switched on yet (no API key on the server).";
  const canPrepare = Boolean(input.work);
  const workCtx: WorkContext | null = input.work ? { ...input.work, businessId: input.businessId, today: input.today, shop: input.shop } : null;
  const staff = Boolean(input.staffName);
  const STAFF_TOOLS = new Set(["find_items", "find_suppliers", "find_staff", "find_places", "save_draft"]);
  const tools = staff ? WORK_TOOL_DEFS.filter((t) => STAFF_TOOLS.has(t.name)) : canPrepare ? [...TOOL_DEFS, ...WORK_TOOL_DEFS] : TOOL_DEFS;
  const allowed = new Set<string>(tools.map((t) => t.name));
  const question = input.question || (input.image ? "Read this photo. If it is a supplier bill or a receipt, prepare the matching draft." : "");
  const messages: ApiMessage[] = [
    ...input.history.slice(-8).map((t) => ({ role: t.role, content: t.text })),
    {
      role: "user",
      content: input.image
        ? [{ type: "image", source: { type: "base64", media_type: input.image.mediaType, data: input.image.base64 } }, { type: "text", text: question }]
        : question,
    },
  ];
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": AI_API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: AI_MODEL, max_tokens: 2000, tools, messages,
        system: systemPrompt(input.shop, input.today, canPrepare) + (staff
          ? `\nYou are replying on WhatsApp to ${input.staffName}, a staff member. Never share sales, profit, money, dues or customer figures with staff. Only prepare drafts (stock received, a supplier bill, money spent from the drawer, attendance, an advance request, or a NOTE for the owner). Reply in one or two short lines.`
          : ""),
      }),
      signal: AbortSignal.timeout(60000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      console.error("Assistant API error", res.status, detail.slice(0, 300));
      return res.status === 401 ? "The AI key on the server is not accepted. Please check ANTHROPIC_API_KEY." : "The assistant could not answer just now. Please try again in a minute.";
    }
    const data = (await res.json()) as { content: Block[]; stop_reason: string };
    if (data.stop_reason !== "tool_use") {
      return data.content.filter((b): b is Extract<Block, { type: "text" }> => b.type === "text").map((b) => b.text).join("\n").trim() || "I could not find an answer.";
    }
    messages.push({ role: "assistant", content: data.content as unknown as Array<Record<string, unknown>> });
    const results: Array<Record<string, unknown>> = [];
    for (const b of data.content) {
      if (b.type !== "tool_use") continue;
      let out: unknown;
      try {
        out = !allowed.has(b.name)
          ? { error: "Not allowed." }
          : WORK_TOOL_NAMES.has(b.name)
          ? workCtx ? await runWorkTool(db, workCtx, b.name, b.input ?? {}) : { error: "Not allowed." }
          : await runTool(db, input.businessId, b.name, b.input ?? {});
      } catch (error) {
        console.error("Assistant tool failed", b.name, error);
        out = { error: "That lookup failed." };
      }
      results.push({ type: "tool_result", tool_use_id: b.id, content: JSON.stringify(out, (_k, v) => (typeof v === "bigint" ? Number(v) / 100 : v)).slice(0, 20000) });
    }
    messages.push({ role: "user", content: results });
  }
  return "That question needed too many lookups. Please ask something narrower.";
}
