import { llmsTxt } from "@/lib/agent-ready";
import { publicSite } from "@/lib/agent-site";

/** llms.txt: a short summary of the shop for AI agents, with links to its public pages and products. */
export async function GET() {
  const { base, brand, products, address } = await publicSite();
  return new Response(llmsTxt(base, brand, products, address), { headers: { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}
