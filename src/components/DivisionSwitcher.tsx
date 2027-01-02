"use client";

import { usePathname } from "next/navigation";
import { setActiveDivisionAction } from "@/lib/division-switch-actions";

export default function DivisionSwitcher({
  divisions,
  activeId,
}: {
  divisions: { id: number; name: string }[];
  activeId: number;
}) {
  const pathname = usePathname();
  // Change (2 Jan 2027, owner 17:15 "now we got two dropdowns"), Ravi Shanker Vidapalapati: Before: shown on every page,
  // so the dashboards had this box and their own "Show" box. Now: hidden on the dashboards, whose "Show" box also sets
  // the division worked in; every other page keeps this box.
  if (pathname === "/dashboard" || pathname.startsWith("/dashboard/")) return null;
  return (
    <form action={setActiveDivisionAction} style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <input type="hidden" name="back" value={pathname} />
      <label style={{ fontSize: 13, color: "#64748b" }} htmlFor="division-switch">
        Working in
      </label>
      <select
        id="division-switch"
        name="division_id"
        defaultValue={activeId}
        onChange={e => e.currentTarget.form?.requestSubmit()}
        style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid #cbd5e1", fontSize: 14 }}
      >
        {divisions.map(d => (
          <option key={d.id} value={d.id}>{d.name}</option>
        ))}
      </select>
    </form>
  );
}
