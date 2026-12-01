import { serverCard } from "@/lib/agent-ready";
import { publicBase } from "@/lib/agent-site";
import { getBrand } from "@/lib/brand";
import pkg from "../../../../../package.json";

/** MCP Server Card (SEP-1649): describes the read-only shop tools at /api/mcp. */
export async function GET() {
  const [base, brand] = await Promise.all([publicBase(), getBrand()]);
  return Response.json(serverCard(base, brand, pkg.version), { headers: { "Cache-Control": "public, max-age=3600", "Access-Control-Allow-Origin": "*" } });
}
