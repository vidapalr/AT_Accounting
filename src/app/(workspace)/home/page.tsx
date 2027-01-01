import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";

import { requireUser } from "@/lib/auth";
import { homePath } from "@/lib/access";
import { redirect } from "next/navigation";
import { canOpenPath } from "@/lib/access";
import { Badge, EmptyState, Notice, Section, StatTile } from "@/components/ui";
import StaffPhoto from "@/components/StaffPhoto";
import PhotoUploadButton from "@/components/PhotoUploadButton";
import { attendanceWords, greeting, PHOTO_MESSAGES as PHOTO, targetProgress } from "@/lib/home";
import { loadHome } from "@/lib/home-data";
import { monthWords } from "@/lib/payroll/payslip-message";
import { inr, todayInIndia } from "@/lib/reports/money";
import { bigButton } from "@/lib/ui/styles";
import { expiryAlert } from "@/lib/batch-alerts";

type Props = { searchParams: Promise<{ photo?: string }> };


/** Big buttons for the work this login may do, in the order a shop day goes. */
const ACTIONS: Array<{ href: string; label: string }> = [
  { href: "/accounting/sales", label: "New bill" },
  { href: "/accounting/invoices", label: "Find a bill" },
  { href: "/accounting/returns", label: "Customer return" },
  { href: "/accounting/stock", label: "Stock on hand" },
  { href: "/accounting/stock-count", label: "Count stock" },
  { href: "/accounting/purchases", label: "Stock we bought" },
  { href: "/accounting/shop-spending", label: "Shop spending" },
  { href: "/accounting/cash-closing", label: "Close the day" },
  { href: "/accounting/requests", label: "Leave and requests" },
];

async function Content({ searchParams }: Props) {
  await connection();
  const user = await requireUser();
  // 1 Jan 2027 (migration 160), Ravi Shanker Vidapalapati: at a division's own address the staff home is that
  // division's first screen (Chits: the chit groups). Before: the shop home with tiles they cannot open.
  if (user.onlyFeatures?.length) redirect(homePath(user));
  const q = await searchParams;
  const today = todayInIndia();
  const isOwner = user.role === "GROUP_OWNER";
  const data = await loadHome(user, today, isOwner);
  const hour = Number(new Intl.DateTimeFormat("en-IN", { hour: "numeric", hourCycle: "h23", timeZone: "Asia/Kolkata" }).format(new Date()));
  const me = data.me;
  const actions = ACTIONS.filter((a) => canOpenPath(user, a.href));
  const progress = data.month ? targetProgress(data.month.sales, data.month.target) : null;
  const msg = q.photo ? PHOTO[q.photo] : undefined;
  const expiry = canOpenPath(user, "/accounting/expiry") ? await expiryAlert(user, today) : { expired: 0, soon: 0 };

  return (
    <main style={{ padding: 16, maxWidth: 1000 }}>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}

      <section style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap", margin: "8px 0 20px" }}>
        {me ? <StaffPhoto id={me.id} name={me.name} photo={me.photo} size={84} /> : <StaffPhoto id={0} name={user.full_name} photo={false} size={84} />}
        <div style={{ flex: "1 1 240px" }}>
          <h1 style={{ margin: 0 }}>{greeting(hour)}, {(me?.name ?? user.full_name).split(" ")[0]}</h1>
          <div style={{ color: "#475569", marginTop: 4 }}>
            {me
              ? [me.job, me.branchName ?? "Group office", me.code ? `Staff ID ${me.code}` : null, me.joined ? `Joined ${me.joined}` : null].filter(Boolean).join(" · ")
              : isOwner ? "Owner" : "Your login is not linked to a staff record yet. Ask the owner to link it on your staff record."}
          </div>
          {me?.status === "LEFT" && <div style={{ marginTop: 6 }}><Badge tone="plain">Marked as left</Badge></div>}
        </div>
        {me && me.status !== "LEFT" && <PhotoUploadButton employeeId={me.id} back="/home" label={me.photo ? "Change photo" : "Add your photo"} />}
      </section>

      {(expiry.expired > 0 || expiry.soon > 0) && (
        <Notice tone={expiry.expired > 0 ? "error" : "warn"}>
          {expiry.expired > 0 && <><strong>{expiry.expired}</strong> batch{expiry.expired === 1 ? " has" : "es have"} expired and {expiry.expired === 1 ? "is" : "are"} still in stock. </>}
          {expiry.soon > 0 && <><strong>{expiry.soon}</strong> batch{expiry.soon === 1 ? "" : "es"} expire{expiry.soon === 1 ? "s" : ""} within 30 days. </>}
          <Link href="/accounting/expiry?within=30">See them on Expiring soon</Link>
        </Notice>
      )}

      {actions.length > 0 && (
        <nav aria-label="Quick actions" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 10, marginBottom: 20 }}>
          {actions.map((a, i) => (
            <Link key={a.href} href={a.href} className={i === 0 ? "btn-link btn-link-primary" : "btn-link"} style={{ ...bigButton, justifyContent: "center", textAlign: "center" }}>{a.label}</Link>
          ))}
        </nav>
      )}

      {me && data.month && (
        <Section title="My day and my month">
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
            <StatTile label="Today" value={attendanceWords(data.today)} />
            <StatTile label={`My sales, ${data.month.label}`} value={inr(data.month.sales)} note={`${data.month.bills} bill${data.month.bills === 1 ? "" : "s"}, returns taken off`} />
            <StatTile
              label="My target"
              value={data.month.target === null || data.month.target <= 0n ? "—" : inr(data.month.target)}
              note={progress?.percent === null || progress === null ? "No target set" : progress.reached ? `Reached (${progress.percent}%)` : `${progress.percent}% so far`}
            />
            <StatTile label="Days present this month" value={data.month.daysPresent} />
          </div>
        </Section>
      )}

      {data.payslips.length > 0 && (
        <Section title="My payslips">
          <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 8 }}>
            {data.payslips.map((p) => (
              <li key={p.id} style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
                <Link href={`/home/payslip/${p.id}`} className="btn-link">{monthWords(p.month)}</Link>
                <span>Paid to you: <strong>{inr(p.net)}</strong>{p.paidOn ? ` on ${p.paidOn}` : ""}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {data.requests.ready && (data.requests.mine > 0 || data.requests.waitingForMe > 0) && (
        <Section title="Requests">
          <p style={{ margin: 0 }}>
            {data.requests.mine > 0 && <>You have <strong>{data.requests.mine}</strong> request{data.requests.mine === 1 ? "" : "s"} waiting for an answer. </>}
            {data.requests.waitingForMe > 0 && <><strong>{data.requests.waitingForMe}</strong> request{data.requests.waitingForMe === 1 ? " is" : "s are"} waiting for you to answer. </>}
            <Link href="/accounting/requests">Open requests</Link>
          </p>
        </Section>
      )}

      {data.team.length > 0 && (
        <Section title="My team today">
          <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 8 }}>
            {data.team.map((t) => (
              <li key={t.id} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                <strong>{t.name}</strong>
                <span style={{ color: "#64748b" }}>{[t.job, t.branch].filter(Boolean).join(" · ")}</span>
                <Badge tone={t.dayStatus === "ABSENT" ? "bad" : t.dayStatus || t.inTime ? "ok" : "plain"}>{attendanceWords({ status: t.dayStatus, inTime: t.inTime })}</Badge>
                {t.openRequests > 0 && <Badge tone="wait">{t.openRequests} waiting</Badge>}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title={data.wholeGroup ? "Branches" : data.branches.length === 1 ? "My branch" : "My branches"}>
        {data.branches.length === 0 ? (
          <EmptyState>{data.wholeGroup ? "No branches yet. Add one in Set-up, then Branches." : "No branch is chosen for your login yet. Ask the owner to set Where they work on your login."}</EmptyState>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 12 }}>
            {data.branches.map((b) => (
              <Link key={b.id} href={`/home/branch/${b.id}`} style={{ border: "1px solid #e2e8f0", borderRadius: 12, padding: 16, background: "#fff", color: "inherit", textDecoration: "none", display: "grid", gap: 6 }}>
                <strong style={{ fontSize: 17 }}>{b.name}</strong>
                {b.address && <span style={{ color: "#64748b", fontSize: 14 }}>{b.address}</span>}
                <span>Today: <strong>{inr(b.todaySales)}</strong> from {b.todayBills} bill{b.todayBills === 1 ? "" : "s"}</span>
                <span>This month (after returns): <strong>{inr(b.monthSales)}</strong></span>
                <span style={{ color: "#475569" }}>Staff here today: {b.staff === 0 ? "—" : `${b.presentToday} of ${b.staff}`}</span>
                <span style={{ color: "#2563eb" }}>Open branch page →</span>
              </Link>
            ))}
          </div>
        )}
      </Section>
    </main>
  );
}

export default function HomePage(props: Props) {
  return (
    <Suspense fallback={<p style={{ padding: 16 }}>Loading your home page…</p>}>
      <Content {...props} />
    </Suspense>
  );
}
