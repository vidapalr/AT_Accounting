"use client";

import { useState } from "react";

type Branch = {
  id: number;
  name: string;
};

type Props = {
  branches: Branch[];
  /** The group name and the active division, from the server (nothing fixed in code). */
  groupName: string;
  division: { id: number; name: string };
};

const fieldStyle: React.CSSProperties = {
  width: "100%",
  padding: 10,
  border: "1px solid #cbd5e1",
  borderRadius: 6,
};

/**
 * Who the cost belongs to (owner, 7 Dec 2026): one branch, the whole division, or the whole group
 * (head office: licences, the accountant, group rent). Group costs come off the group's profit only,
 * division costs off that division and the group; branch profit is not touched.
 */
export default function ExpenseAllocationFields({
  branches,
  groupName,
  division,
}: Props) {
  const [level, setLevel] = useState<"BRANCH" | "DIVISION" | "GROUP">("BRANCH");

  return (
    <div style={{
      display: "grid",
      gridTemplateColumns:
        "repeat(auto-fit, minmax(210px, 1fr))",
      gap: 16,
    }}>
      <label>
        Whose cost is this?
        <select
          name="allocation_level"
          value={level}
          onChange={(e) => setLevel(e.target.value as typeof level)}
          style={fieldStyle}
        >
          <option value="BRANCH">One branch</option>
          <option value="DIVISION">Whole division: {division.name}</option>
          <option value="GROUP">Whole group (head office): {groupName}</option>
        </select>
      </label>

      {level !== "GROUP" && <input type="hidden" name="division_id" value={division.id} />}

      {level === "BRANCH" && (
        <label>
          Branch
          <select
            name="branch_id"
            required
            defaultValue=""
            style={fieldStyle}
          >
            <option value="">Select Branch</option>
            {branches.map(branch => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <p style={{ gridColumn: "1 / -1", margin: 0, color: "#64748b" }}>
        {level === "BRANCH" && "The cost comes off that branch's profit."}
        {level === "DIVISION" && `For costs shared by every branch of ${division.name}. It comes off the division's profit, not any one branch's.`}
        {level === "GROUP" && "For head-office costs such as a group licence or the accountant. It comes off the group's profit only; branch and division profits are not touched."}
        {" "}Any account can pay it: shop cash, bank, an investor or you.
      </p>
    </div>
  );
}
