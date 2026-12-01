import { businessInfo, MCP_TOOLS, searchProducts } from "@/lib/agent-ready";
import { publicBase, publicProducts, shopAddress } from "@/lib/agent-site";
import { getBrand } from "@/lib/brand";
import { getShopProduct } from "@/lib/shop";
import pkg from "../../../../package.json";

/**
 * A small read-only MCP server (Streamable HTTP, JSON responses, no sessions) for AI agents: business details
 * and the online shop's products. No login and no personal or accounting data: only what the shop shows anyone.
 */

type Msg = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };
const PROTOCOL = "2025-06-18";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type, mcp-protocol-version, accept", "Access-Control-Allow-Methods": "POST, OPTIONS" };

const ok = (id: Msg["id"], result: unknown) => ({ jsonrpc: "2.0", id: id ?? null, result });
const fail = (id: Msg["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
const text = (value: unknown) => ({ content: [{ type: "text", text: JSON.stringify(value, null, 2) }], structuredContent: value as Record<string, unknown> });

async function call(name: string, args: Record<string, unknown>) {
  const base = await publicBase();
  if (name === "get_business_info") return text(businessInfo(base, await getBrand(), await shopAddress()));
  if (name === "search_products") {
    const found = searchProducts(await publicProducts(), String(args.query ?? "").slice(0, 100));
    return text({ products: found.map((p) => ({ id: p.id, name: p.name, from_price_inr: p.fromPrice, in_stock: p.available, url: `${base}/shop/${p.id}` })) });
  }
  if (name === "get_product") {
    const id = Number(args.id);
    const p = Number.isSafeInteger(id) && id > 0 ? await getShopProduct(id) : null;
    if (!p) return { content: [{ type: "text", text: "No product with that id." }], isError: true };
    return text({
      id: p.id, name: p.name, description: p.description, fabric: p.fabric, highlights: p.highlights, care: p.care,
      from_price_inr: p.fromPrice, in_stock: p.available, url: `${base}/shop/${p.id}`,
      options: p.variants.map((v) => ({ size: v.size, colour: v.color, price_inr: v.price, in_stock: v.available })),
    });
  }
  return null;
}

async function handle(m: Msg) {
  if (m.id === undefined) return null; // a notification: nothing to answer
  switch (m.method) {
    case "initialize":
      return ok(m.id, { protocolVersion: PROTOCOL, capabilities: { tools: { listChanged: false } }, serverInfo: { name: "shop", title: `${(await getBrand()).shopName} shop`, version: pkg.version } });
    case "ping":
      return ok(m.id, {});
    case "tools/list":
      return ok(m.id, { tools: MCP_TOOLS });
    case "tools/call": {
      const name = String(m.params?.name ?? "");
      const result = await call(name, (m.params?.arguments as Record<string, unknown>) ?? {});
      return result ? ok(m.id, result) : fail(m.id, -32602, `Unknown tool: ${name}`);
    }
    default:
      return fail(m.id, -32601, `Method not found: ${m.method ?? ""}`);
  }
}

export async function POST(request: Request) {
  const raw = await request.text();
  if (raw.length > 20_000) return Response.json(fail(null, -32600, "Request too large"), { status: 413, headers: cors });
  let body: Msg | Msg[];
  try { body = JSON.parse(raw); } catch { return Response.json(fail(null, -32700, "Parse error"), { status: 400, headers: cors }); }
  const list = Array.isArray(body) ? body.slice(0, 20) : [body];
  const answers = (await Promise.all(list.map((m) => handle(m).catch(() => fail(m?.id, -32603, "Internal error"))))).filter(Boolean);
  if (answers.length === 0) return new Response(null, { status: 202, headers: cors });
  return Response.json(Array.isArray(body) ? answers : answers[0], { headers: { ...cors, "Cache-Control": "no-store" } });
}

export function GET() {
  return new Response("This MCP server answers POST requests (Streamable HTTP, JSON). See /.well-known/mcp/server-card.json\n", { status: 405, headers: { ...cors, Allow: "POST, OPTIONS", "Content-Type": "text/plain" } });
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: cors });
}
