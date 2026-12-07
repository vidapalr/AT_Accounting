"use client";

import { usePathname, useSearchParams } from "next/navigation";

type Tab = { id: number; name: string };

/**
 * One tab per branch for a person who works in several (owner, 7 Dec 2026). Every page shows the chosen
 * branch only; the home page shows all branches at a glance, so the tabs are hidden there.
 */
export default function BranchTabs({ branches, activeId }: { branches: Tab[]; activeId: number }) {
  const path = usePathname();
  const query = useSearchParams();
  if (branches.length < 2 || path === "/home" || path.startsWith("/home/")) return null;
  const here = `${path}${query.toString() ? `?${query.toString()}` : ""}`;
  return (
    <nav aria-label="Branch" style={{ display: "flex", gap: 6, flexWrap: "wrap", margin: "0 0 14px", borderBottom: "1px solid #e2e8f0", paddingBottom: 8 }}>
      <span style={{ alignSelf: "center", color: "#64748b", fontSize: 14, marginRight: 4 }}>Branch:</span>
      {branches.map((b) => {
        const on = b.id === activeId;
        return (
          <a
            key={b.id}
            href={`/api/view-branch?b=${b.id}&to=${encodeURIComponent(here)}`}
            aria-current={on ? "page" : undefined}
            style={{
              padding: "8px 14px", borderRadius: 999, fontSize: 15, textDecoration: "none", fontWeight: on ? 700 : 500,
              background: on ? "#1e3a8a" : "#f1f5f9", color: on ? "#fff" : "#1e293b", border: on ? "1px solid #1e3a8a" : "1px solid #e2e8f0",
            }}
          >
            {b.name}
          </a>
        );
      })}
    </nav>
  );
}
