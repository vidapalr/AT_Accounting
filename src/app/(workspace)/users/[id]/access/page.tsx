import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { loadOwnAccess, requireGroupOwner } from "@/lib/auth";
import { ACCESS_MODULES, ROLE_LABELS, roleDefaults, type AccessLevel, type Feature } from "@/lib/access";
import { saveUserAccessAction, saveUserScopeAction } from "@/lib/staff-login-actions";
import { loadWorkScope } from "@/lib/auth";
import { Notice, PageHeader } from "@/components/ui";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string; back?: string; saved?: string; error?: string }> };

const START_FROM = [
  { role: "CASHIER", label: "Billing at the counter" },
  { role: "DIVISION_MANAGER", label: "Shop manager" },
  { role: "ACCOUNTANT", label: "Accounts" },
  { role: "AUDITOR", label: "Look only" },
];

const CHOICES: { value: "" | AccessLevel; label: string }[] = [
  { value: "", label: "Hidden" },
  { value: "VIEW", label: "See only" },
  { value: "EDIT", label: "See and change" },
];

export default function AccessPage(props: Props) {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ params, searchParams }: Props) {
  const owner = await requireGroupOwner();
  const businessId = owner.legal_business_id;
  const { id } = await params;
  const q = await searchParams;
  if (!/^[1-9]\d{0,9}$/.test(id)) notFound();
  const userId = Number(id);

  const [rows] = await db.execute<RowDataPacket[]>(
    `SELECT u.id, u.full_name, u.email, u.status, a.role, a.custom_access
       FROM acct_app_users u JOIN acct_user_access a ON a.user_id = u.id AND a.legal_business_id = ? AND a.division_id IS NULL
      WHERE u.id = ? ORDER BY FIELD(a.role, 'GROUP_OWNER') DESC LIMIT 1`,
    [businessId, userId]
  ).catch(async () => db.execute<RowDataPacket[]>(
    `SELECT u.id, u.full_name, u.email, u.status, a.role, 0 AS custom_access
       FROM acct_app_users u JOIN acct_user_access a ON a.user_id = u.id AND a.legal_business_id = ? AND a.division_id IS NULL
      WHERE u.id = ? LIMIT 1`, [businessId, userId]));
  const person = rows[0];
  if (!person) notFound();
  const role = String(person.role);
  const back = q.back && q.back.startsWith("/") && !q.back.startsWith("//") ? q.back : "/users";
  const own = Number(person.custom_access ?? 0) === 1;
  const startRole = START_FROM.some((s) => s.role === q.from) ? String(q.from) : null;
  // What the form starts with: a role's usual access when "start from" was pressed, else what they have now.
  const current: Partial<Record<Feature, AccessLevel>> = startRole ? roleDefaults(startRole) : own ? await loadOwnAccess(businessId, userId) : roleDefaults(role);
  const formBack = `/users/${userId}/access?back=${encodeURIComponent(back)}`;
  const blocked = role === "GROUP_OWNER" || role === "INVESTOR" || userId === owner.id;
  // Where they work: whole group, or ticked divisions and branches (migration 114).
  const [divs] = await db.execute<RowDataPacket[]>(`SELECT id, name FROM acct_divisions WHERE legal_business_id = ? AND status = 'ACTIVE' ORDER BY name`, [businessId]);
  const [brs] = await db.execute<RowDataPacket[]>(`SELECT id, division_id, branch_name FROM acct_branches WHERE legal_business_id = ? AND status = 'ACTIVE' ORDER BY branch_name`, [businessId]);
  const scope = await loadWorkScope(businessId, userId);
  const scopeAll = !scope || scope.all;
  const wholeDiv = new Set(scope && !scope.all ? scope.divisions : []);
  const ownBranch = new Set(scope && !scope.all ? scope.branches.map((b) => b.id) : []);

  return (
    <main style={{ padding: 24, maxWidth: 820 }}>
      <PageHeader
        title={`What ${String(person.full_name)} can see`}
        back={{ href: back, label: "Back" }}
        intro={<>For each part of the app choose <strong>Hidden</strong>, <strong>See only</strong> (they can open it but cannot save or change anything) or <strong>See and change</strong>. Changes apply on their next click.</>}
      />
      {q.saved && <Notice tone="ok">{q.saved.slice(0, 300)}</Notice>}
      {q.error && <Notice tone="error">{q.error.slice(0, 300)}</Notice>}

      {blocked ? (
        <Notice tone="info">An owner, investor or your own login does not use this form.</Notice>
      ) : (
        <>
          <p style={{ color: "#475569" }}>
            Now: {ROLE_LABELS[role] ?? role} · {own ? "their own access (set on this page)" : "the usual access of this role"}.
            {startRole ? <> The form below shows the usual access of <strong>{START_FROM.find((s) => s.role === startRole)?.label}</strong>; press Save to use it.</> : null}
          </p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "8px 0 16px" }}>
            <span style={{ alignSelf: "center" }}>Start from:</span>
            {START_FROM.map((s) => (
              <Link key={s.role} className="btn-link" href={`/users/${userId}/access?from=${s.role}&back=${encodeURIComponent(back)}`}>{s.label}</Link>
            ))}
          </div>

          <form action={saveUserScopeAction} style={{ border: "1px solid #e2e8f0", borderRadius: 10, padding: 14, marginBottom: 20, display: "grid", gap: 10 }}>
            <input type="hidden" name="user_id" value={userId} />
            <input type="hidden" name="back" value={formBack} />
            <strong>Where they work</strong>
            <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="radio" name="works_in" value="ALL" defaultChecked={scopeAll} /> The whole group (every branch)</label>
            <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="radio" name="works_in" value="CHOSEN" defaultChecked={!scopeAll} /> Only the branches or divisions ticked below</label>
            <div style={{ display: "grid", gap: 8, paddingLeft: 26 }}>
              {divs.map((d) => (
                <div key={String(d.id)} style={{ display: "grid", gap: 4 }}>
                  <label style={{ display: "flex", gap: 8, alignItems: "center", fontWeight: 600 }}><input type="checkbox" name="place" value={`d:${d.id}`} defaultChecked={wholeDiv.has(Number(d.id))} /> All of {String(d.name)}</label>
                  <div style={{ display: "flex", gap: 12, flexWrap: "wrap", paddingLeft: 26 }}>
                    {brs.filter((b) => Number(b.division_id) === Number(d.id)).map((b) => (
                      <label key={String(b.id)} style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" name="place" value={`b:${b.id}`} defaultChecked={ownBranch.has(Number(b.id))} /> {String(b.branch_name)}</label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <span style={{ color: "#64748b", fontSize: 14 }}>Limited to some branches, they see only those branches&apos; bills, returns, stock, cash drawers and spending. Pages that show the whole business (dashboard, reports, staff pay, purchases, expenses) stay closed to them.</span>
            <div><button type="submit" className="btn-link btn-link-primary" style={{ fontSize: 16, padding: "12px 22px", cursor: "pointer" }}>Save where they work</button></div>
          </form>

          <form action={saveUserAccessAction}>
            <input type="hidden" name="user_id" value={userId} />
            <input type="hidden" name="back" value={formBack} />
            <div style={{ display: "grid", gap: 0, border: "1px solid #e2e8f0", borderRadius: 10, overflow: "hidden" }}>
              {ACCESS_MODULES.map((m, i) => (
                <fieldset key={m.feature} style={{ border: 0, margin: 0, padding: "12px 14px", background: i % 2 ? "#f8fafc" : "white", display: "flex", gap: 12, justifyContent: "space-between", alignItems: "center", flexWrap: "wrap" }}>
                  <legend style={{ float: "left", padding: 0 }}>
                    <strong>{m.name}</strong>
                    <div style={{ color: "#64748b", fontSize: 14 }}>{m.hint}</div>
                  </legend>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {CHOICES.map((c) => (
                      <label key={c.value} style={{ display: "flex", gap: 6, alignItems: "center", padding: "8px 10px", border: "1px solid #cbd5e1", borderRadius: 8, minHeight: 40, cursor: "pointer" }}>
                        <input type="radio" name={`m_${m.feature}`} value={c.value} defaultChecked={(current[m.feature] ?? "") === c.value} />
                        {c.label}
                      </label>
                    ))}
                  </div>
                </fieldset>
              ))}
            </div>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 16 }}>
              <button type="submit" name="mode" value="own" className="btn-link btn-link-primary" style={{ fontSize: 16, padding: "12px 22px" }}>Save</button>
              {own && <button type="submit" name="mode" value="usual" className="btn-link" style={{ fontSize: 16, padding: "12px 22px" }}>Go back to the usual access of their role</button>}
            </div>
          </form>
          <p style={{ color: "#64748b", marginTop: 16 }}>
            Some things stay with the owner whatever is chosen here: users and access, opening balances, posting to the books, periods, investors and bank set-up.
            Where they work is set in the box above.
          </p>
        </>
      )}
    </main>
  );
}
