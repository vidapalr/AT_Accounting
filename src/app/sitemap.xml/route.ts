import { sitemapXml } from "@/lib/agent-ready";
import { publicBase, publicProducts } from "@/lib/agent-site";

/** sitemap.xml: the public pages and every product in the online shop. Nothing private is listed. */
export async function GET() {
  const [base, products] = await Promise.all([publicBase(), publicProducts()]);
  return new Response(sitemapXml(base, products, new Date().toISOString().slice(0, 10)), {
    headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
}
