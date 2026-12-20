import { Suspense } from "react";
import ColumnFilters from "@/components/ColumnFilters";
import { SeeOnlyNote } from "@/components/SeeOnlyNote";
import { requireUser } from "@/lib/auth";
import { scopeLabel } from "@/lib/scope-label";
import { cookies } from "next/headers";
import BranchTabs from "@/components/BranchTabs";
import { VIEW_BRANCH_COOKIE } from "@/lib/auth";
import { tabBranch } from "@/lib/branch-tabs-core";
import { canOpenPath, ROLE_LABELS } from "@/lib/access";
import { menuFor, parseModulesOff, PERSONAL_SECTION } from "@/lib/navigation";
import SpaceSwitch from "@/components/SpaceSwitch";
import { businessSetting } from "@/lib/business-settings";
import SidebarNav from "@/components/SidebarNav";
import DivisionSwitcher from "@/components/DivisionSwitcher";
import { getActiveDivisionId, divisionsFor } from "@/lib/division-context";
import HeaderSearch from "@/components/HeaderSearch";
import MobileMenu from "@/components/MobileMenu";
import BrandLogo from "@/components/BrandLogo";
import FormLock from "@/components/FormLock";
import PageDownloads from "@/components/PageDownloads";
import { financialYearLabel } from "@/lib/financial-year";
import { getBrand } from "@/lib/brand";
import { todayInIndia } from "@/lib/reports/money";
import QuickBar from "@/components/QuickBar";
import { quickActionsFor } from "@/lib/quick-actions";
import styles from "./workspace.module.css";

export default function WorkspaceLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <Suspense fallback={<div>Loading workspace...</div>}>
      <WorkspaceContent>{children}</WorkspaceContent>
    </Suspense>
  );
}

async function WorkspaceContent({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await requireUser();
  // Several branches: the tabs above each page say which one is shown, so the top bar does not list them.
  const where = user.branchTabs ? null : await scopeLabel(user);
  const activeTab = user.branchTabs ? tabBranch(user.branchTabs, (await cookies()).get(VIEW_BRANCH_COOKIE)?.value) : null;
  const brand = await getBrand(user.legal_business_id);

  const divisions = await divisionsFor(user);
  const activeDivisionId = divisions.length > 1 ? await getActiveDivisionId(user) : (divisions[0]?.id ?? 0);

  const sections = menuFor((href) => canOpenPath(user, href), parseModulesOff(await businessSetting(user.legal_business_id, "modules_off")));

  // Tracker 1.78 (20 Dec 2026): quick-access icons, only for pages in this person's menu where they may enter.
  const quick = quickActionsFor(user, new Set(sections.flatMap((s) => s.items.map((i) => i.href.split("?")[0]))));

  const searchable = sections.flatMap((section) =>
    section.items.map((item) => ({ label: item.label, href: item.href, hint: item.hint, group: section.label })));

  return (
    <div className={styles.workspace}>
      <FormLock />
      <aside className={styles.sidebar}>
        <div className={styles.brand}>
          <div className={styles.brandIcon}><BrandLogo size={34} /></div>
          <div>
            <strong>{brand.groupName}</strong>
            <span>Accounting</span>
          </div>
        </div>

        <MobileMenu>
          <SidebarNav sections={sections} />
        </MobileMenu>
      </aside>

      <div className={styles.mainArea}>
        <header className={styles.topbar}>
          <div>
            <strong>{brand.appName}</strong>
            <small>Financial Year {financialYearLabel(todayInIndia())}</small>
          </div>

          <HeaderSearch pages={searchable} />

          <div className={styles.userArea}>
            {sections.some((s) => s.id === PERSONAL_SECTION) && <SpaceSwitch />}
            {divisions.length > 1 && user.role !== "INVESTOR" && (
              <DivisionSwitcher divisions={divisions} activeId={activeDivisionId} />
            )}
            <a href="/account/password" title="Change my password" style={{ color: "inherit" }}>{user.full_name} · {ROLE_LABELS[user.role] ?? user.role}{where ? ` · ${where}` : ""}</a>
            <form action="/api/auth/logout" method="POST">
              <button type="submit">Logout</button>
            </form>
          </div>
        </header>

        <main className={styles.content}>
          <PageDownloads />
          <ColumnFilters />
          <SeeOnlyNote role={user.role} access={user.access ?? null} />
          {user.branchTabs && activeTab && (
            <Suspense fallback={null}>
              <BranchTabs branches={user.branchTabs.map((b) => ({ id: b.id, name: b.name }))} activeId={activeTab.id} />
            </Suspense>
          )}
          {children}
        </main>
      </div>
      <QuickBar actions={quick} />
    </div>
  );
}
