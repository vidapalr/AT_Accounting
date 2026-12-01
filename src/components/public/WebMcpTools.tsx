"use client";

import { useEffect } from "react";

import { MCP_TOOLS } from "@/lib/agent-ready";

type ModelContext = { registerTool: (tool: { name: string; description: string; inputSchema: unknown; execute: (args: Record<string, unknown>) => Promise<unknown> }) => unknown };

/**
 * WebMCP: offers the same read-only shop tools as /api/mcp to an AI agent working inside the visitor's browser
 * (navigator.modelContext). Browsers without it are not affected.
 */
export default function WebMcpTools() {
  useEffect(() => {
    const mc = (navigator as Navigator & { modelContext?: ModelContext }).modelContext;
    if (!mc?.registerTool) return;
    for (const t of MCP_TOOLS) {
      try {
        mc.registerTool({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
          execute: async (args) => {
            const r = await fetch("/api/mcp", {
              method: "POST",
              headers: { "content-type": "application/json", accept: "application/json" },
              body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: t.name, arguments: args ?? {} } }),
            });
            const j = await r.json();
            return j.result ?? { content: [{ type: "text", text: j.error?.message ?? "Failed" }], isError: true };
          },
        });
      } catch { /* already registered or not allowed */ }
    }
  }, []);
  return null;
}
