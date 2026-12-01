import type { NextRequest } from "next/server";

import { pageMarkdown } from "@/lib/agent-ready";
import { publicSite } from "@/lib/agent-site";

/** The Markdown copy of a public page; the proxy sends here requests that ask for Accept: text/markdown. */
export async function GET(request: NextRequest) {
  const path = request.nextUrl.searchParams.get("path") ?? "/";
  const { base, brand, products, terms, address } = await publicSite();
  const md = pageMarkdown(path, base, brand, products, terms, address);
  if (md === null) return new Response("Not found\n", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  return new Response(md, { headers: { "Content-Type": "text/markdown; charset=utf-8", Vary: "Accept", "Cache-Control": "public, max-age=600" } });
}
