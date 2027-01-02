"use client";
/**
 * Author: Ravi Shanker Vidapalapati
 * Created (2 Jan 2027, owner 2 Jan 14:29 "on top we have drop down for each as group owner it should be abhiram group
 * and other divisions"): the "Show" drop-down at the top of the dashboards: the whole group (only for those who may
 * see it) or one division. Choosing one opens that dashboard; the server checks access again.
 */
import { useRouter } from "next/navigation";

export default function DashboardPicker({ options, current }: { options: Array<{ value: string; label: string }>; current: string }) {
  const router = useRouter();
  if (options.length < 2) return null;
  return (
    <label style={{ display: "inline-flex", alignItems: "center", gap: 8, margin: "4px 0 12px" }}>
      <span style={{ fontWeight: 600 }}>Show</span>
      <select value={current} onChange={(e) => router.push(e.currentTarget.value)} style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid #cbd5e1", fontSize: 15, minWidth: 220 }}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}
