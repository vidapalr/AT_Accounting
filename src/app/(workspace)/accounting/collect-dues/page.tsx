import { Suspense } from "react";
import Link from "next/link";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { getBrand } from "@/lib/brand";
import { customersWhoOwe } from "@/lib/ai/work-tools";
import { duesReminderText, waLink } from "@/lib/ai/dues";
import { cellTopCompact as cell, muted } from "@/lib/ui/styles";
import { EmptyState, PageHeader, StatTile } from "@/components/ui";

/** Customers who owe money, largest first, each with a polite WhatsApp reminder ready to send with one tap (free). */
async function Content() {
  const user = await requireAccess("ai_work");
  const brand = await getBrand(user.legal_business_id);
  const owing = await customersWhoOwe(db, user.legal_business_id, 200);
  const total = owing.reduce((s, c) => s + c.owes, 0);
  const rs = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return (
    <main style={{ maxWidth: 1000 }}>
      <PageHeader title="Collect dues" intro="Who owes you, largest first. Press Send reminder: WhatsApp opens with a polite message ready; you press send. Nothing goes out by itself." />
      <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", margin: "12px 0" }}>
        <StatTile label="Customers who owe" value={String(owing.length)} />
        <StatTile label="Total to collect" value={rs(total)} />
      </div>
      {owing.length === 0 ? <EmptyState>No customer owes you money right now.</EmptyState> : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 560 }}>
            <thead><tr><th style={cell}>Customer</th><th style={cell}>Phone</th><th style={{ ...cell, textAlign: "right" }}>Owes</th><th style={cell}></th></tr></thead>
            <tbody>
              {owing.map((c) => {
                const link = c.phone ? waLink(c.phone, duesReminderText(c.name, c.owes, brand.groupName)) : null;
                return (
                  <tr key={c.customerId}>
                    <td style={cell}><Link href={`/accounting/customers/${c.customerId}`}>{c.name}</Link></td>
                    <td style={cell}>{c.phone ?? <span style={muted}>No phone</span>}</td>
                    <td style={{ ...cell, textAlign: "right", fontWeight: 600 }}>{rs(c.owes)}</td>
                    <td style={cell}>{link ? <a className="btn-link btn-link-primary btn-link-small" href={link} target="_blank" rel="noopener noreferrer">Send reminder</a> : null}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p style={muted}>The figure is what they owe after returns, credit and anything you owe them as a supplier.</p>
    </main>
  );
}

export default function Page() {
  return <Suspense fallback={<main>Loading…</main>}><Content /></Suspense>;
}
