import Link from "next/link";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { box, cell, fieldBlock as field } from "@/lib/ui/styles";
import { Badge } from "@/components/ui";
import { dmy, todayInIndia } from "@/lib/format";
import { loadPostings } from "@/lib/staff-posting-data";
import { transferStaffAction } from "@/lib/staff-posting-actions";

/** Where a person works now, where they worked before, and moving them to another branch. */
export async function StaffPlaceSection({ businessId, employee }: { businessId: number; employee: { id: number; branchId: number | null; active: boolean } }) {
  const postings = await loadPostings(db, businessId, employee.id);
  const [branches] = await db.execute<RowDataPacket[]>(
    `SELECT id, branch_name FROM acct_branches WHERE legal_business_id = ? AND status = 'ACTIVE' ORDER BY branch_name`, [businessId]);
  const now = postings.find((p) => p.toDate === null) ?? null;
  const placeName = (p: { branchId: number | null; branchName: string | null; divisionName: string | null }) =>
    p.branchId === null ? "Group office" : [p.branchName, p.divisionName].filter(Boolean).join(", ");
  const today = todayInIndia();

  return (
    <section style={box} id="place">
      <h2 style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        Where they work {now ? <Badge tone="ok">{placeName(now)}</Badge> : null}
      </h2>
      <p style={{ color: "#475569", marginTop: 0 }}>
        Everyone belongs to the group. Their salary is counted in the profit of the branch they work at; days at another branch go to that branch (mark them on the <Link href="/accounting/salaries/roster">shift roster</Link>).
      </p>
      {postings.length === 0 ? (
        <p role="alert">Not set up yet. Run the database file 110_staff_postings_and_shifts in phpMyAdmin.</p>
      ) : (
        <>
          {employee.active && (
            <form action={transferStaffAction} style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", marginBottom: 16 }}>
              <input type="hidden" name="employee_id" value={String(employee.id)} />
              <label>Move to
                <select name="place" required defaultValue="" style={field}>
                  <option value="" disabled>Choose</option>
                  <option value="GROUP">Group office (not a shop)</option>
                  {branches.filter((b) => Number(b.id) !== employee.branchId).map((b) => <option key={String(b.id)} value={String(b.id)}>{String(b.branch_name)}</option>)}
                </select>
              </label>
              <label>From<input type="date" name="from_date" required defaultValue={today} max={today} style={field} /></label>
              <label>Reason (optional)<input name="note" maxLength={200} placeholder="e.g. New shop opened" style={field} /></label>
              <div style={{ alignSelf: "end" }}><button type="submit" className="btn-link btn-link-primary" style={{ fontSize: 16, padding: "12px 22px", cursor: "pointer" }}>Move</button></div>
            </form>
          )}
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr><th style={cell}>Worked at</th><th style={cell}>From</th><th style={cell}>To</th><th style={cell}>Note</th></tr></thead>
            <tbody>
              {[...postings].reverse().map((p) => (
                <tr key={p.id}>
                  <td style={cell}>{placeName(p)}</td>
                  <td style={cell}>{p.fromDate === "2000-01-01" ? "Start" : dmy(p.fromDate)}</td>
                  <td style={cell}>{p.toDate ? dmy(p.toDate) : "Now"}</td>
                  <td style={cell}>{p.note ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
