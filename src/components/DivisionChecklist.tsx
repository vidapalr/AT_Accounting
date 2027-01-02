import Link from "next/link";
import type { RowDataPacket } from "mysql2";
import { db } from "@/lib/db";
import { isMissingColumn, isMissingTable } from "@/lib/db-errors";
import { readinessSteps, type ReadinessCounts } from "@/lib/division-readiness";

/**
 * "Is this division ready to trade?" One row per division with the things that
 * must exist before the first sale, each linking to the page that fixes it.
 * Change (2 Jan 2027, owner 2 Jan 14:29), Ravi Shanker Vidapalapati: the list depends on what the division does.
 * Before: every division was asked for stock locations, product groups and products, so Abhiram Chits and Abhiram
 * Constructions showed "Not ready yet" for products they never sell. Now: shops as before; Chit funds: branch, cash,
 * bank, staff web address, a chit group and its members named; Construction: branch, cash, bank, staff web address
 * (its contracts join the list when its screens come). Rules in division-readiness.ts.
 */
/** Counts from a table a later database step adds: null (shown as "needs the database step") until it exists. */
async function optionalCounts(sql: string, businessId: number): Promise<Map<number, number> | null> {
  try {
    const [rows] = await db.execute<RowDataPacket[]>(sql, [businessId]);
    return new Map(rows.map((r) => [Number(r.division_id), Number(r.n)]));
  } catch (e) {
    if (isMissingTable(e) || isMissingColumn(e)) return null;
    throw e;
  }
}
export default async function DivisionChecklist({ businessId }: { businessId: number }) {
  const [rows] = await db.execute<RowDataPacket[]>(
    `SELECT d.id, d.name, d.trade_type,
            (SELECT COUNT(*) FROM acct_bank_accounts ba
              WHERE ba.legal_business_id = d.legal_business_id AND ba.ownership_type = 'BUSINESS' AND ba.status = 'ACTIVE') AS banks,
            (SELECT COUNT(*) FROM acct_branches b
              WHERE b.legal_business_id = d.legal_business_id AND b.division_id = d.id AND b.status = 'ACTIVE') AS branches,
            (SELECT COUNT(*) FROM acct_inventory_locations l
              WHERE l.legal_business_id = d.legal_business_id AND l.division_id = d.id AND l.status = 'ACTIVE') AS locations,
            (SELECT COUNT(*) FROM acct_cash_accounts c
              WHERE c.legal_business_id = d.legal_business_id AND c.status = 'ACTIVE'
                AND (c.division_id = d.id OR c.division_id IS NULL)) AS cash_accounts,
            (SELECT COUNT(*) FROM acct_product_categories pc
              WHERE pc.legal_business_id = d.legal_business_id AND pc.division_id = d.id) AS categories,
            (SELECT COUNT(*) FROM acct_products p
              WHERE p.legal_business_id = d.legal_business_id AND p.division_id = d.id) AS products
       FROM acct_divisions d
      WHERE d.legal_business_id = ? AND d.status = 'ACTIVE'
      ORDER BY d.id`,
    [businessId]
  );

  const hosts = await optionalCounts(
    `SELECT division_id, COUNT(*) AS n FROM acct_business_hosts WHERE legal_business_id = ? AND division_id IS NOT NULL AND status = 'ACTIVE' GROUP BY division_id`, businessId);
  const chitGroups = await optionalCounts(
    `SELECT division_id, COUNT(*) AS n FROM acct_chit_groups WHERE legal_business_id = ? AND status = 'ACTIVE' GROUP BY division_id`, businessId);
  // A group whose tickets are all named (members_count named members).
  const chitNamed = await optionalCounts(
    `SELECT g.division_id, COUNT(*) AS n FROM acct_chit_groups g
      WHERE g.legal_business_id = ? AND g.status = 'ACTIVE'
        AND (SELECT COUNT(*) FROM acct_chit_members m WHERE m.legal_business_id = g.legal_business_id AND m.group_id = g.id AND m.status = 'ACTIVE') = g.members_count
      GROUP BY g.division_id`, businessId);
  const steps = (r: RowDataPacket) => {
    const id = Number(r.id);
    const counts: ReadinessCounts = {
      branches: Number(r.branches), locations: Number(r.locations), cashAccounts: Number(r.cash_accounts), banks: Number(r.banks),
      categories: Number(r.categories), products: Number(r.products),
      webAddress: hosts ? hosts.get(id) ?? 0 : null, chitGroups: chitGroups ? chitGroups.get(id) ?? 0 : null, chitGroupsNamed: chitNamed ? chitNamed.get(id) ?? 0 : null,
    };
    return readinessSteps(String(r.trade_type ?? "CLOTHING"), counts);
  };

  return (
    <section style={{ marginTop: 24, padding: 18, background: "#fff", border: "1px solid #e2e8f0", borderRadius: 12 }}>
      <h2 style={{ marginTop: 0 }}>Is each division ready to trade?</h2>
      <p style={{ color: "#64748b" }}>
        Work down each list. Each list fits what the division does: shops need products; chit funds and construction
        do not. Product groups and products belong to the division in the &ldquo;Working in&rdquo; box at the top when
        they are added, so switch to the right division first.
      </p>
      <div style={{ display: "grid", gap: 14, gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))" }}>
        {rows.map(r => {
          const list = steps(r);
          const ready = list.every(s => s.done);
          return (
            <div key={String(r.id)} style={{ border: `1px solid ${ready ? "#bbf7d0" : "#fde68a"}`, borderRadius: 10, padding: 14, background: ready ? "#f0fdf4" : "#fffbeb" }}>
              <strong>{String(r.name)}</strong>{" "}
              <span style={{ color: ready ? "#166534" : "#92400e" }}>{ready ? "Ready" : "Not ready yet"}</span>
              <ul style={{ listStyle: "none", padding: 0, margin: "10px 0 0", display: "grid", gap: 6 }}>
                {list.map(s => (
                  <li key={s.label}>
                    {s.done ? "✔" : "○"}{" "}
                    {s.done ? (
                      <span>{s.label}{s.n !== null ? ` (${s.n})` : ""}</span>
                    ) : (
                      <Link href={s.href}>{s.label}: {s.todo}</Link>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}
