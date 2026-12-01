import { robotsTxt } from "@/lib/agent-ready";
import { publicBase } from "@/lib/agent-site";

/** robots.txt: public pages may be read, private areas may not, where the sitemap is, how content may be used. */
export async function GET() {
  return new Response(robotsTxt(await publicBase()), { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}
