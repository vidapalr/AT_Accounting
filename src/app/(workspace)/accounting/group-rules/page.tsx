import { Suspense } from "react";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireGroupOwner } from "@/lib/auth";
import SubmitButton from "@/components/SubmitButton";
import { DEFAULT_OWNER_MIN_UNITS, formatUnits, parseUnits } from "@/lib/investor-shares/engine";
import { saveOwnerMinShareAction } from "@/lib/group-rules-actions";
import { saveApprovalDesignAction, saveApprovalLimitsAction } from "@/lib/approval-request-actions";
import { loadApprovalDesign } from "@/lib/approval-design";
import { loadLimits } from "@/lib/approval-requests";
import { APPROVAL_KINDS, DESIGN_KINDS, KIND_LABEL } from "@/lib/approval-rules";

type Props = { searchParams: Promise<{ result?: string }> };

async function Rules({ searchParams }: Props) {
  const user = await requireGroupOwner();
  const { result } = await searchParams;
  const [rows] = await db.execute<RowDataPacket[]>(
    `SELECT setting_value FROM acct_business_settings WHERE legal_business_id = ? AND setting_key = 'owner_min_group_percent'`,
    [user.legal_business_id]
  );
  let units = DEFAULT_OWNER_MIN_UNITS;
  try { if (rows[0]) units = parseUnits(String(rows[0].setting_value)); } catch { /* keep default */ }
  const limits = await loadLimits(db, user.legal_business_id);
  const designs = await loadApprovalDesign(db, user.legal_business_id);
  const ownerMin = formatUnits(units);
  const investorMax = formatUnits(1_000_000 - units);

  const box: React.CSSProperties = { background: "#fff", border: "1px solid #e2e8f0", borderRadius: 12, padding: 16, marginBottom: 16 };
  const input: React.CSSProperties = { padding: 12, border: "1px solid #cbd5e1", borderRadius: 8, width: 160, fontSize: 16 };

  return (
    <div style={{ maxWidth: 680 }}>
      <h1>Group rules</h1>
      {result === "saved" && <p role="status" style={{ color: "#166534" }}>Saved.</p>}
      {result === "limits-saved" && <p role="status" style={{ color: "#166534" }}>Approval limits saved.</p>}
      {result === "invalid-limit" && <p role="alert" style={{ color: "#b91c1c" }}>Type each limit as a rupee amount like 5000, or leave it empty.</p>}
      {result === "design-saved" && <p role="status" style={{ color: "#166534" }}>Approval steps saved.</p>}
      {result === "design-invalid" && <p role="alert" style={{ color: "#b91c1c" }}>Choose the steps and the final approver for every kind.</p>}
      {result === "design-failed" && <p role="alert" style={{ color: "#b91c1c" }}>The approval steps could not be saved. Nothing was changed.</p>}
      {result === "invalid" && <p role="alert" style={{ color: "#b91c1c" }}>Enter a number between 1 and 100, for example 51.</p>}
      <section style={box}>
        <h2 style={{ marginTop: 0 }}>Your share of the group</h2>
        <p style={{ color: "#475569" }}>
          You keep at least <strong>{ownerMin}</strong> of the group, so investors at group level can hold at most <strong>{investorMax}</strong> together.
          Investor agreements that would break this are refused.
        </p>
        <form action={saveOwnerMinShareAction} style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <label>Least share you keep (%)
            <br /><input name="owner_min" defaultValue={ownerMin.replace("%", "")} inputMode="decimal" style={input} />
          </label>
          <button type="submit" className="btn-link btn-link-primary" style={{ cursor: "pointer", fontSize: 16, padding: "12px 20px", alignSelf: "flex-end" }}>Save</button>
        </form>
      </section>
      <section style={box}>
        <h2 style={{ marginTop: 0 }}>Approval limits</h2>
        <p style={{ color: "#475569" }}>
          An entry above its limit is not posted until it is approved (the steps are chosen under &ldquo;Who approves&rdquo;). Leave a box empty for no limit. Your own entries never wait.
        </p>
        <form action={saveApprovalLimitsAction} style={{ display: "grid", gap: 12, maxWidth: 420 }}>
          {APPROVAL_KINDS.map((k) => (
            <label key={k}>{KIND_LABEL[k]} above (₹)
              <br /><input name={`limit_${k}`} defaultValue={limits[k] === null ? "" : (Number(limits[k]) / 100).toString()} inputMode="decimal" style={{ ...input, width: "100%" }} />
            </label>
          ))}
          <SubmitButton label="Save limits" />
        </form>
      </section>
      {/* 4.1 (23 Dec 2026, Ravi Shanker Vidapalapati): the approval designer. */}
      <section style={box}>
        <h2 style={{ marginTop: 0 }}>Who approves</h2>
        <p style={{ color: "#475569" }}>
          For each kind, choose the steps and who gives the final yes. A change of steps applies to new requests; a change of who approves applies at once, also to requests already waiting.
          Shop spending uses the expense limit above (a cashier also has the fixed cashier limit).
        </p>
        <form action={saveApprovalDesignAction} style={{ display: "grid", gap: 14 }}>
          {DESIGN_KINDS.map((k) => (
            <fieldset key={k} style={{ border: "1px solid #e2e8f0", borderRadius: 8, padding: 12 }}>
              <legend><strong>{KIND_LABEL[k]}</strong></legend>
              <div style={{ display: "grid", gap: 6 }}>
                <label><input type="radio" name={`steps_${k}`} value="2" defaultChecked={designs[k].steps === 2} /> Two steps: the accountant checks a cashier&apos;s request first</label>
                <label><input type="radio" name={`steps_${k}`} value="1" defaultChecked={designs[k].steps === 1} /> One step: straight to the final approver</label>
              </div>
              <div style={{ display: "grid", gap: 6, marginTop: 8 }}>
                <label><input type="radio" name={`final_${k}`} value="MANAGER_OR_OWNER" defaultChecked={designs[k].finalBy === "MANAGER_OR_OWNER"} /> Final yes: the division manager or you</label>
                <label><input type="radio" name={`final_${k}`} value="OWNER_ONLY" defaultChecked={designs[k].finalBy === "OWNER_ONLY"} /> Final yes: only you</label>
              </div>
            </fieldset>
          ))}
          <SubmitButton label="Save who approves" />
        </form>
      </section>
      <section style={box}>
        <h2 style={{ marginTop: 0 }}>Funding limits</h2>
        <p style={{ margin: 0, color: "#475569" }}>
          The most an investor can put in is set on each investor&apos;s own agreement (the committed amount, or the maximum outstanding for a revolving one). Change it there.
        </p>
      </section>
    </div>
  );
}

export default function GroupRulesPage(props: Props) {
  return <Suspense fallback={<p>Loading…</p>}><Rules {...props} /></Suspense>;
}
