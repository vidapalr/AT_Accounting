import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { requireUser } from "@/lib/auth";
import { canAccess, canOpenPath } from "@/lib/access";
import { Badge, EmptyState, Notice, PageHeader, Section, StatTile } from "@/components/ui";
import StaffPhoto from "@/components/StaffPhoto";
import PhotoUploadButton from "@/components/PhotoUploadButton";
import { attendanceWords, PHOTO_MESSAGES } from "@/lib/home";
import { loadBranchPage } from "@/lib/home-data";
import { inr, todayInIndia } from "@/lib/reports/money";
import { cell } from "@/lib/ui/styles";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ photo?: string }> };

/** One branch's own page: who works there, today's sales, stock and recent bills. Only for logins that work there. */
async function Content({ params, searchParams }: Props) {
  await connection();
  const user = await requireUser();
  if (user.role === "INVESTOR") notFound();
  const { id } = await params;
  if (!/^[1-9]\d*$/.test(id)) notFound();
  const page = await loadBranchPage(user, Number(id), todayInIndia());
  if (!page) notFound();
  const { card, staff } = page;
  const canEditStaff = canAccess(user, "salary", "EDIT");
  const openBills = canOpenPath(user, "/accounting/sales/1");
  const msg = PHOTO_MESSAGES[(await searchParams).photo ?? ""];

  return (
    <main style={{ padding: 16, maxWidth: 1000 }}>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <PageHeader title={card.name} intro={card.address || undefined} back={{ href: "/home", label: "My home" }} />

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12, margin: "12px 0 20px" }}>
        <StatTile label="Sales today" value={inr(card.todaySales)} note={`${card.todayBills} bill${card.todayBills === 1 ? "" : "s"}`} />
        <StatTile label="This month (after returns)" value={inr(card.monthSales)} />
        <StatTile label="Staff here today" value={card.staff === 0 ? "—" : `${card.presentToday} of ${card.staff}`} />
        <StatTile label="Pieces in stock" value={page.stockPieces} note={page.places.length ? page.places.join(", ") : "No stock place yet"} />
      </div>

      {page.managers.length > 0 && <p style={{ color: "#475569" }}>Run by: <strong>{page.managers.join(", ")}</strong></p>}

      <Section title="Who works here">
        {staff.length === 0 ? (
          <EmptyState>No staff record has this branch as their branch yet.</EmptyState>
        ) : (
          <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 12 }}>
            {staff.map((p) => (
              <li key={p.id} style={{ display: "flex", gap: 12, alignItems: "center", border: "1px solid #e2e8f0", borderRadius: 12, padding: 12, background: "#fff" }}>
                <StaffPhoto id={p.id} name={p.name} photo={p.photo} size={56} />
                <div style={{ display: "grid", gap: 4, minWidth: 0 }}>
                  <strong>{p.name}</strong>
                  <span style={{ color: "#64748b", fontSize: 14 }}>{p.job ?? "—"}</span>
                  <span><Badge tone={p.day?.status === "ABSENT" ? "bad" : p.day?.status || p.day?.inTime ? "ok" : "plain"}>{attendanceWords(p.day)}</Badge></span>
                  {canEditStaff && <PhotoUploadButton employeeId={p.id} back={`/home/branch/${card.id}`} label={p.photo ? "Change photo" : "Add photo"} />}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Latest bills">
        {page.recentBills.length === 0 ? (
          <EmptyState>No bills at this branch yet.</EmptyState>
        ) : (
          <div style={{ overflowX: "auto" }}><table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr><th style={cell}>Bill</th><th style={cell}>Date</th><th style={cell}>Customer</th><th style={{ ...cell, textAlign: "right" }}>Amount</th></tr></thead>
            <tbody>
              {page.recentBills.map((b) => (
                <tr key={b.id}>
                  <td style={cell}>{openBills ? <Link href={`/accounting/sales/${b.id}`}>{b.no}</Link> : b.no}</td>
                  <td style={cell}>{b.date}</td>
                  <td style={cell}>{b.customer}</td>
                  <td style={{ ...cell, textAlign: "right" }}>{inr(b.total)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </Section>
    </main>
  );
}

export default function BranchHomePage(props: Props) {
  return (
    <Suspense fallback={<p style={{ padding: 16 }}>Loading the branch page…</p>}>
      <Content {...props} />
    </Suspense>
  );
}
