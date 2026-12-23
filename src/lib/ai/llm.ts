/**
 * Author: Ravi Shanker Vidapalapati
 * Created (23 Dec 2026, tracker 1.84, owner 23 Dec 14:01: "Gemma 4 E2B, Granite 4 Micro for our internal use; when we
 * are going for sale we use the Claude API"): one way for the app to talk to the AI service, Claude or Ollama, chosen
 * by the server setting AI_PROVIDER (app-config.ts). Conversations are kept in one shape (Claude's: text, image,
 * document, tool_use and tool_result blocks); for Ollama they are turned into its chat format on each call and its
 * answer back into the same shape, so the assistant loop and its safety rules (which tools a person may use, drafts
 * only, never the books) are the same whichever service answers.
 */
import "server-only";

import { AI_API_KEY, AI_DOCUMENT_MODEL, AI_MODEL, AI_PROVIDER, AI_PROVIDER_SETTING, OLLAMA_KEY, OLLAMA_MODEL_ASK, OLLAMA_MODEL_PAPER, OLLAMA_MODEL_STAFF, OLLAMA_URL } from "@/lib/app-config";
import { aiRefusalReason } from "@/lib/my-money-tax";

/** What the AI is used for: questions with lookups, staff WhatsApp messages, reading papers (Form 16, photos). */
export type AiJob = "ask" | "staff" | "paper";
export type AiBlock = Record<string, unknown> & { type: string };
export type AiMessage = { role: "user" | "assistant"; content: string | AiBlock[] };
export type AiTool = { name: string; description: string; input_schema: Record<string, unknown> };
export type AiCall = { id: string; name: string; input: Record<string, unknown> };
export type AiTurn =
  | { ok: true; text: string; calls: AiCall[]; assistant: AiBlock[] }
  | { ok: false; status: number; reason: string; unreachable: boolean };

export const aiProvider = () => AI_PROVIDER;

/**
 * Change (23 Dec 2026, review D34-01), Ravi Shanker Vidapalapati: what is wrong with the Ollama setting, or null.
 * Before: any http(s) address was accepted, plain http to another machine and no key included. Now: an address on
 * this machine (localhost, 127.x, ::1) may use http and no key; any other must use https and have OLLAMA_KEY, so
 * business data never crosses the internet unencrypted or to a server anyone can use.
 */
export function ollamaProblem(url: string, key: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return "OLLAMA_URL is missing or is not a web address."; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return "OLLAMA_URL must start with https://.";
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const local = host === "localhost" || host === "::1" || /^127\.\d+\.\d+\.\d+$/.test(host);
  if (local) return null;
  if (u.protocol !== "https:") return "OLLAMA_URL must use https:// (business data must not cross the internet unencrypted).";
  if (!key) return "OLLAMA_KEY is missing: the AI server must be protected with a key (docs/AI_SERVER.md, step 3).";
  return null;
}

/** Whether the chosen service is set up on this server. */
export const aiReady = () => (AI_PROVIDER === "ollama" ? ollamaProblem(OLLAMA_URL, OLLAMA_KEY) === null : AI_PROVIDER === "claude" && AI_API_KEY !== "");
/** Plain words for the screen when it is not. */
export const aiNotReadyWords = () => AI_PROVIDER === "invalid"
  ? `The assistant is off: AI_PROVIDER is set to "${AI_PROVIDER_SETTING.slice(0, 30)}", which is not known. Use claude or ollama.`
  : AI_PROVIDER === "ollama" ? `The assistant is off: ${ollamaProblem(OLLAMA_URL, OLLAMA_KEY) ?? "the AI server setting is incomplete."}`
  : "The assistant is not switched on yet (no API key on the server).";

const hasImage = (messages: AiMessage[]) => messages.some((m) => Array.isArray(m.content) && m.content.some((b) => b.type === "image"));

/** The model used for a job; on Ollama a message with a photo always goes to the model that can see. */
export function modelFor(job: AiJob, messages: AiMessage[]): string {
  if (AI_PROVIDER === "claude") return job === "paper" ? AI_DOCUMENT_MODEL : AI_MODEL;
  if (job === "paper" || hasImage(messages)) return OLLAMA_MODEL_PAPER;
  return job === "staff" ? OLLAMA_MODEL_STAFF : OLLAMA_MODEL_ASK;
}

/** One round: the service reads the conversation and answers with text and/or tool calls. */
export async function aiTurn(o: { job: AiJob; system?: string; messages: AiMessage[]; tools?: AiTool[]; maxTokens: number; json?: boolean; timeoutMs: number }): Promise<AiTurn> {
  // Review D34-01: nothing is sent while the setting is not valid and complete.
  if (!aiReady()) return { ok: false, status: 0, reason: aiNotReadyWords(), unreachable: false };
  return AI_PROVIDER === "ollama" ? ollamaTurn(o) : claudeTurn(o);
}

/**
 * Change (23 Dec 2026, review D34-02), Ravi Shanker Vidapalapati: an answer counts only when it is complete. Before: a
 * reply that was not JSON (a proxy's error page), had no message, was cut off at the length limit, or was empty was
 * taken as a successful empty answer, so the work could be closed as done. Now each is a failure with its reason, and
 * the work stays open to be tried again.
 */
const incomplete = (reason: string): AiTurn => ({ ok: false, status: 200, reason, unreachable: false });

async function claudeTurn(o: { job: AiJob; system?: string; messages: AiMessage[]; tools?: AiTool[]; maxTokens: number; timeoutMs: number }): Promise<AiTurn> {
  let res: Response;
  try {
    res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": AI_API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: modelFor(o.job, o.messages), max_tokens: o.maxTokens, messages: o.messages, ...(o.tools?.length ? { tools: o.tools } : {}), ...(o.system ? { system: o.system } : {}) }),
      signal: AbortSignal.timeout(o.timeoutMs),
    });
  } catch (e) {
    // The underlying error is kept (timeout, refused connection), so the screen and the log say what happened.
    return { ok: false, status: 0, reason: e instanceof Error ? e.message.slice(0, 200) : "no answer", unreachable: true };
  }
  if (!res.ok) return { ok: false, status: res.status, reason: aiRefusalReason(await res.json().catch(() => null)), unreachable: false };
  const data = (await res.json().catch(() => null)) as { content?: AiBlock[]; stop_reason?: string } | null;
  if (!data || !Array.isArray(data.content)) return incomplete("the answer could not be read");
  if (data.stop_reason === "max_tokens") return incomplete("the answer was cut off at its length limit");
  const content = data.content;
  if (!content.some((b) => (b.type === "text" && String(b.text ?? "").trim() !== "") || b.type === "tool_use")) return incomplete("the answer was empty");
  return {
    ok: true,
    text: content.filter((b) => b.type === "text").map((b) => String(b.text ?? "")).join("\n").trim(),
    calls: content.filter((b) => b.type === "tool_use").map((b) => ({ id: String(b.id), name: String(b.name), input: (b.input ?? {}) as Record<string, unknown> })),
    assistant: content,
  };
}

/**
 * The conversation in Ollama's chat format: a system message; text and photos of each turn (photos as base64 in
 * "images"); the assistant's tool calls; and each tool result as a "tool" message named after the tool it answers.
 * A PDF is never sent to Ollama (it cannot read one): the Form 16 reader sends the PDF's text instead.
 */
export function toOllamaMessages(system: string | undefined, messages: AiMessage[]): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = system ? [{ role: "system", content: system }] : [];
  const toolNames = new Map<string, string>();
  for (const m of messages) {
    if (typeof m.content === "string") { out.push({ role: m.role, content: m.content }); continue; }
    const text: string[] = [], images: string[] = [], calls: Array<Record<string, unknown>> = [], results: Array<Record<string, unknown>> = [];
    for (const b of m.content) {
      if (b.type === "text") text.push(String(b.text ?? ""));
      else if (b.type === "image") images.push(String((b.source as { data?: string } | undefined)?.data ?? ""));
      else if (b.type === "tool_use") { toolNames.set(String(b.id), String(b.name)); calls.push({ function: { name: String(b.name), arguments: b.input ?? {} } }); }
      else if (b.type === "tool_result") results.push({ role: "tool", content: String(b.content ?? ""), tool_name: toolNames.get(String(b.tool_use_id)) ?? "" });
    }
    if (text.length || images.length || calls.length) {
      out.push({ role: m.role, content: text.join("\n"), ...(images.length ? { images } : {}), ...(calls.length ? { tool_calls: calls } : {}) });
    }
    out.push(...results);
  }
  return out;
}

let callSeq = 0;
async function ollamaTurn(o: { job: AiJob; system?: string; messages: AiMessage[]; tools?: AiTool[]; maxTokens: number; json?: boolean; timeoutMs: number }): Promise<AiTurn> {
  let res: Response;
  try {
    res = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(OLLAMA_KEY ? { authorization: `Bearer ${OLLAMA_KEY}` } : {}) },
      body: JSON.stringify({
        model: modelFor(o.job, o.messages), stream: false, keep_alive: "30m",
        // Temperature 0: the same message gives the same draft (IBM advises it for Granite; it suits every money job).
        options: { temperature: 0, num_predict: o.maxTokens },
        messages: toOllamaMessages(o.system, o.messages),
        ...(o.tools?.length ? { tools: o.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.input_schema } })) } : {}),
        ...(o.json ? { format: "json" } : {}),
      }),
      signal: AbortSignal.timeout(o.timeoutMs),
    });
  } catch (e) {
    return { ok: false, status: 0, reason: e instanceof Error ? e.message.slice(0, 200) : "the AI server did not answer", unreachable: true };
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
    return { ok: false, status: res.status, reason: typeof body?.error === "string" ? body.error.replace(/\s+/g, " ").slice(0, 200) : "", unreachable: false };
  }
  const data = (await res.json().catch(() => null)) as { done?: boolean; done_reason?: string; message?: { content?: string; tool_calls?: Array<{ function?: { name?: string; arguments?: unknown } }> } } | null;
  if (!data || typeof data !== "object" || !data.message || typeof data.message !== "object") return incomplete("the answer could not be read");
  if (data.done === false) return incomplete("the answer was not finished");
  if (data.done_reason === "length") return incomplete("the answer was cut off at its length limit");
  const text = String(data.message.content ?? "").trim();
  const calls: AiCall[] = (data?.message?.tool_calls ?? []).map((c) => {
    let input: unknown = c.function?.arguments ?? {};
    if (typeof input === "string") { try { input = JSON.parse(input); } catch { input = {}; } }
    return { id: `ollama-${Date.now().toString(36)}-${++callSeq}`, name: String(c.function?.name ?? ""), input: (input && typeof input === "object" ? input : {}) as Record<string, unknown> };
  });
  if (calls.some((c) => !c.name)) return incomplete("the answer asked for a tool without a name");
  if (!text && calls.length === 0) return incomplete("the answer was empty");
  const assistant: AiBlock[] = [...(text ? [{ type: "text", text }] : []), ...calls.map((c) => ({ type: "tool_use", id: c.id, name: c.name, input: c.input }))];
  return { ok: true, text, calls, assistant };
}
