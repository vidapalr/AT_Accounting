"use client";
/**
 * Author: Ravi Shanker Vidapalapati
 * Created (2 Jan 2027, owner 2 Jan 14:29 "on top we have drop down for each as group owner it should be abhiram group
 * and other divisions"): the "Show" drop-down at the top of the dashboards: the whole group (only for those who may
 * see it) or one division. The server checks access again.
 * Change (2 Jan 2027, owner 17:15 "now we got two dropdowns"): Before: a separate box beside "Working in". Now: the only
 * box on the dashboards ("Working in" is hidden there); choosing a division also makes it the division worked in (the
 * same server action as "Working in", which then opens that division's dashboard), so the two never disagree.
 */
import { useRef } from "react";
import { useRouter } from "next/navigation";
import { setActiveDivisionAction } from "@/lib/division-switch-actions";

export type PickerOption = { value: string; label: string; divisionId: number | null };

export default function DashboardPicker({ options, current }: { options: PickerOption[]; current: string }) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const division = useRef<HTMLInputElement>(null);
  const back = useRef<HTMLInputElement>(null);
  if (options.length < 2) return null;
  const choose = (value: string) => {
    const o = options.find((x) => x.value === value);
    if (!o) return;
    if (o.divisionId !== null && form.current && division.current && back.current) {
      division.current.value = String(o.divisionId);
      back.current.value = o.value;
      form.current.requestSubmit();
    } else router.push(o.value);
  };
  return (
    <form ref={form} action={setActiveDivisionAction} style={{ display: "inline-flex", alignItems: "center", gap: 8, margin: "4px 0 12px" }}>
      <input ref={division} type="hidden" name="division_id" defaultValue="" />
      <input ref={back} type="hidden" name="back" defaultValue="" />
      <label htmlFor="dashboard-show" style={{ fontWeight: 600 }}>Show</label>
      <select id="dashboard-show" value={current} onChange={(e) => choose(e.currentTarget.value)}
        style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid #cbd5e1", fontSize: 15, minWidth: 220 }}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </form>
  );
}
