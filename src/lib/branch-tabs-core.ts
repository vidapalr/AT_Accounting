/**
 * Branch tabs (owner, 7 Dec 2026): a manager who works in more than one branch sees one branch at a time on
 * every page, with a tab per branch to switch; only the home page shows all of them at a glance. Pure.
 */

export type TabBranch = { id: number; divisionId: number; name: string };

/** Pages that always show every branch the person works in (the home dashboard), and the API. */
export function showsAllBranches(path: string): boolean {
  return path === "/home" || path.startsWith("/home/") || path.startsWith("/api/");
}

/** The branch shown: the one chosen last if it is still theirs, else the first. Null when tabs are not needed. */
export function tabBranch(branches: TabBranch[], chosen: string | undefined): TabBranch | null {
  if (branches.length < 2) return null;
  const id = Number(chosen);
  return branches.find((b) => b.id === id) ?? branches[0];
}

/** A safe place to go back to after switching (a page of this app, never another website). */
export function safeBack(to: string | null | undefined): string {
  if (!to || !to.startsWith("/") || to.startsWith("//") || to.startsWith("/\\") || to.startsWith("/api/")) return "/dashboard";
  return to.slice(0, 500);
}
