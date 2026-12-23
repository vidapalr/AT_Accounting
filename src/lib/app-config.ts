/**
 * Settings that belong to the installation (the server), not to a company.
 * Everything a company can change lives in acct_business_settings instead (see brand-core.ts, tenant.ts).
 * Values come from environment variables on the hosting service; the defaults below are neutral.
 */

const env = (name: string) => (process.env[name] ?? "").trim();

/** Start of every cookie name, so two installations on one domain never mix sessions. */
export const COOKIE_PREFIX = (env("COOKIE_PREFIX") || "app").replace(/[^a-z0-9_]/gi, "").toLowerCase() || "app";

export const SESSION_COOKIE = `${COOKIE_PREFIX}_session`;
export const TWO_STEP_COOKIE = `${COOKIE_PREFIX}_2fa`;
export const BACKUP_CODES_COOKIE = `${COOKIE_PREFIX}_backup_codes`;
export const SHOP_SESSION_COOKIE = `${COOKIE_PREFIX}_shop_session`;

/** "host1,host2" -> ["host1","host2"], lower case. */
export function hostList(value: string): string[] {
  return value.split(",").map((h) => h.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[/:].*$/, "")).filter(Boolean);
}

/** Addresses that show only the public shop (proxy.ts). SHOP_HOSTS, or the old TEXTILES_HOST, or the host of SHOP_PUBLIC_URL. */
export function shopHosts(): string[] {
  return hostList(env("SHOP_HOSTS") || env("TEXTILES_HOST") || env("SHOP_PUBLIC_URL"));
}

/** Addresses of the staff app (proxy.ts). APP_HOSTS, or the old ACCOUNTING_HOST, or the host of APP_PUBLIC_URL. */
export function appHosts(): string[] {
  return hostList(env("APP_HOSTS") || env("ACCOUNTING_HOST") || env("APP_PUBLIC_URL"));
}

/** AI assistant (read-only answers): the Anthropic API key, and the model to use. Empty key = assistant off. */
export const AI_API_KEY = env("ANTHROPIC_API_KEY");
export const AI_MODEL = env("AI_MODEL") || "claude-sonnet-5-5";
/**
 * Author: Ravi Shanker Vidapalapati
 * Change (22 Dec 2026, tracker 1.76): the model that reads papers (Form 16 PDFs). Before: none. Now: AI_DOCUMENT_MODEL,
 * else AI_MODEL. Why: a model set for chat may not read PDFs; this one can be set apart without changing the chat.
 */
export const AI_DOCUMENT_MODEL = env("AI_DOCUMENT_MODEL") || AI_MODEL;

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (23 Dec 2026, tracker 1.84, owner 23 Dec 14:01: free models for internal use, Claude when selling): which
 * service answers the assistant, reads Form 16 and turns staff WhatsApp messages into drafts.
 * AI_PROVIDER: "claude" (default: the Anthropic API, ANTHROPIC_API_KEY) or "ollama" (an Ollama server the business
 * runs, OLLAMA_URL such as https://ai.example.com, with OLLAMA_KEY sent as a Bearer token when the server is behind a
 * protecting proxy). Models per job on Ollama: OLLAMA_MODEL_ASK (questions with lookups; default granite4:micro),
 * OLLAMA_MODEL_STAFF (staff WhatsApp messages; default gemma4:e2b), OLLAMA_MODEL_PAPER (Form 16 and photos; default
 * gemma4:e2b). Nothing else in the app changes with the choice.
 */
/**
 * Change (23 Dec 2026, review D34-01): Before: any value other than "ollama" (a typing mistake too) meant Claude, so
 * business data could go to a service nobody chose. Now: empty or "claude" is Claude, "ollama" is Ollama, anything else
 * is "invalid" and the assistant stays off with the reason (never sent anywhere).
 */
const providerSetting = env("AI_PROVIDER").toLowerCase();
export const AI_PROVIDER: "claude" | "ollama" | "invalid" = providerSetting === "" || providerSetting === "claude" ? "claude" : providerSetting === "ollama" ? "ollama" : "invalid";
export const AI_PROVIDER_SETTING = env("AI_PROVIDER");
export const OLLAMA_URL = env("OLLAMA_URL").replace(/\/+$/, "");
export const OLLAMA_KEY = env("OLLAMA_KEY");
export const OLLAMA_MODEL_ASK = env("OLLAMA_MODEL_ASK") || "granite4:micro";
export const OLLAMA_MODEL_STAFF = env("OLLAMA_MODEL_STAFF") || "gemma4:e2b";
export const OLLAMA_MODEL_PAPER = env("OLLAMA_MODEL_PAPER") || "gemma4:e2b";
