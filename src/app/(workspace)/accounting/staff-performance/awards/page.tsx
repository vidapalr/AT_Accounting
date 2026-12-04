import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";

import { requireAccess } from "@/lib/auth";
import { getBrand } from "@/lib/brand";
import PrintButton from "@/components/PrintButton";
import { todayInIndia } from "@/lib/format";
import { AWARDS, periodContaining, periodFromKey } from "@/lib/staff-performance";
import { performanceReport } from "@/lib/staff-performance-data";

type Props = { searchParams: Promise<{ period?: string }> };

/** One slide: 16:9 on screen, one landscape page each when printed or saved as PDF. */
const slide: React.CSSProperties = {
  aspectRatio: "16 / 9", width: "100%", maxWidth: 960, margin: "0 auto 24px", border: "1px solid #e2e8f0", borderRadius: 16,
  background: "linear-gradient(160deg, #ffffff 0%, #f1f5f9 100%)", display: "flex", flexDirection: "column", alignItems: "center",
  justifyContent: "center", textAlign: "center", padding: 48, boxSizing: "border-box", breakAfter: "page", pageBreakAfter: "always",
};

async function Content({ searchParams }: Props) {
  await connection();
  const user = await requireAccess("salary");
  const q = await searchParams;
  const today = todayInIndia();
  const period = periodFromKey(q.period ?? "") ?? periodContaining("QUARTER", today);
  const [r, brand] = await Promise.all([performanceReport(user.legal_business_id, period, today), getBrand(user.legal_business_id)]);
  const branchOf = new Map(r.people.map((p) => [p.employeeId, p.branchId]));
  const branchName = new Map(r.branches.map((b) => [b.id, b.name]));
  const won = r.winners.filter((w) => w.names.length > 0);

  return (
    <main style={{ padding: 16 }}>
      <style>{`@media print { @page { size: A4 landscape; margin: 10mm } .no-print { display: none !important } main { padding: 0 !important } }`}</style>
      <div className="no-print" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", maxWidth: 960, margin: "0 auto 16px" }}>
        <Link className="btn-link" href={`/accounting/staff-performance?period=${period.key}`}>← Back</Link>
        <PrintButton label="Print or save as PDF" />
        <span style={{ color: "#64748b" }}>A draft: {won.length} of {AWARDS.length} awards have a winner. Check the names before presenting.{today <= period.to ? " The period is still running, so winners may change." : ""}</span>
      </div>

      <section style={slide}>
        <div style={{ fontSize: 22, color: "#64748b", letterSpacing: 2, textTransform: "uppercase" }}>{brand.groupName || brand.shopName}</div>
        <h1 style={{ fontSize: 56, margin: "16px 0" }}>Staff Awards</h1>
        <div style={{ fontSize: 28 }}>{period.label}</div>
      </section>

      {won.map((w) => {
        const a = AWARDS.find((x) => x.key === w.key)!;
        const where = w.key === "BEST_BRANCH" ? "" : [...new Set(w.ids.map((id) => { const b = branchOf.get(id); return b === null || b === undefined ? "Group office" : branchName.get(b) ?? ""; }).filter(Boolean))].join(" · ");
        return (
          <section key={w.key} style={slide}>
            <div style={{ fontSize: 64, lineHeight: 1 }} aria-hidden>🏆</div>
            <div style={{ fontSize: 22, color: "#64748b", letterSpacing: 2, textTransform: "uppercase", marginTop: 16 }}>{a.title}</div>
            <h2 style={{ fontSize: w.names.length > 2 ? 36 : 52, margin: "16px 0 8px" }}>{w.names.join(" & ")}</h2>
            {where && <div style={{ fontSize: 22, color: "#334155" }}>{where}</div>}
            <div style={{ fontSize: 24, marginTop: 20 }}>{w.figure}</div>
            <div style={{ fontSize: 16, color: "#64748b", marginTop: 8 }}>{a.why}</div>
          </section>
        );
      })}

      <section style={slide}>
        <h2 style={{ fontSize: 44, margin: 0 }}>Thank you, team</h2>
        <div style={{ fontSize: 22, color: "#64748b", marginTop: 16 }}>Every sale, every customer who comes back, every day on time counts.</div>
      </section>

      {r.winners.some((w) => w.names.length === 0) && (
        <div className="no-print" style={{ maxWidth: 960, margin: "0 auto", color: "#64748b" }}>
          <strong>Not given this time:</strong>
          <ul>{r.winners.filter((w) => w.names.length === 0).map((w) => <li key={w.key}>{AWARDS.find((x) => x.key === w.key)!.title}: {w.note}</li>)}</ul>
        </div>
      )}
    </main>
  );
}

export default function AwardsPage(props: Props) {
  return <Suspense fallback={<p>Loading…</p>}><Content {...props} /></Suspense>;
}
