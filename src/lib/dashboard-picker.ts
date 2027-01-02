/**
 * Author: Ravi Shanker Vidapalapati
 * Created (2 Jan 2027, owner 2 Jan 14:29): the choices of the dashboards' "Show" drop-down for this login: the whole
 * group first when the login may see the group dashboard, then each division it may see. Deny by default: a login
 * limited to some divisions never gets the group choice or another division.
 */
import "server-only";
import { canAccess } from "@/lib/access";
import { getBrand } from "@/lib/brand";
import { divisionsFor } from "@/lib/division-context";
import type { requireUser } from "@/lib/auth";

export async function dashboardChoices(user: Awaited<ReturnType<typeof requireUser>>, period: string | undefined) {
  const tail = period === "year" ? "period=year" : "";
  const options: Array<{ value: string; label: string; divisionId: number | null }> = [];
  if (canAccess(user, "dashboard")) {
    const brand = await getBrand(user.legal_business_id);
    options.push({ value: `/dashboard${tail ? `?${tail}` : ""}`, label: `${brand.groupName} (all divisions)`, divisionId: null });
  }
  const divisions = canAccess(user, "division_dashboard") ? await divisionsFor(user) : [];
  for (const d of divisions) options.push({ value: `/dashboard/division?d=${d.id}${tail ? `&${tail}` : ""}`, label: d.name, divisionId: d.id });
  return { options, divisions };
}
