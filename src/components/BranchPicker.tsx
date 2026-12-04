import type { BranchChoice } from "@/lib/branch-view";

/** "Showing: <branch>" with a switch, only when the login works in more than one branch (or is group-wide). */
export default function BranchPicker({ branches, selected, wholeGroup, action, keep = {} }: {
  branches: BranchChoice[]; selected: BranchChoice | null; wholeGroup: boolean; action: string; keep?: Record<string, string | undefined>;
}) {
  if (branches.length <= 1 && !wholeGroup) {
    return selected ? <p style={{ color: "#475569", margin: "4px 0 12px" }}>Showing <strong>{selected.name}</strong></p> : null;
  }
  return (
    <form method="GET" action={action} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", margin: "4px 0 12px" }}>
      {Object.entries(keep).filter(([, v]) => v).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
        Showing
        <select name="branch" defaultValue={selected ? String(selected.id) : ""} style={{ padding: 8, minHeight: 40 }}>
          <option value="">{wholeGroup ? "All branches" : "All my branches"}</option>
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
      </label>
      <button type="submit" className="btn-link">Show</button>
    </form>
  );
}
