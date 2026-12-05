import "server-only";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { canAccess, homePath } from "@/lib/access";
import { canUseBranch, scopeOf } from "@/lib/scope";
import { getActiveDivisionId } from "@/lib/division-context";

export type Buyer = {
  user: Awaited<ReturnType<typeof requireUser>>;
  divisionId: number;
  /** true = may only buy for their own shops (branch manager); the purchase pages show only those. */
  shopsOnly: boolean;
  /** Shops (RETAIL stock places) they may buy for when shopsOnly; empty for full buyers. */
  shopIds: number[];
};

export type BuyingPlace = { id: number; location_code: string; location_name: string; location_type: string; branch_id: number | null };

async function changing(): Promise<boolean> {
  try { return Boolean((await headers()).get("next-action")); } catch { return false; }
}

/**
 * Who may enter stock bought: owner and accountant for any place (main store or a shop); a branch manager
 * for the shops of the branches they work in. Looking needs "see", saving needs "see and change".
 */
export async function requireBuyer(): Promise<Buyer> {
  const user = await requireUser();
  const level = (await changing()) ? "EDIT" : "VIEW";
  const divisionId = await getActiveDivisionId(user);
  if (canAccess(user, "purchases", level)) return { user, divisionId, shopsOnly: false, shopIds: [] };
  if (!canAccess(user, "shop_buying", level)) {
    if (level === "EDIT" && canAccess(user, "shop_buying", "VIEW")) redirect("/accounting/purchases?result=see-only");
    redirect(homePath(user));
  }
  const places = await buyingPlaces(user, divisionId, true);
  return { user, divisionId, shopsOnly: true, shopIds: places.map((p) => p.id) };
}

/** Stock places stock can be bought into: the division's main stores and its branch shops (shops only for a branch login). */
export async function buyingPlaces(user: Buyer["user"], divisionId: number, shopsOnly: boolean): Promise<BuyingPlace[]> {
  const [rows] = await db.execute<(RowDataPacket & BuyingPlace)[]>(
    `SELECT id, location_code, location_name, location_type, branch_id
       FROM acct_inventory_locations
      WHERE legal_business_id = ? AND division_id = ? AND status = 'ACTIVE'
        AND (location_type = 'RETAIL' ${shopsOnly ? "" : "OR location_type = 'CENTRAL_WAREHOUSE'"})
      ORDER BY location_type = 'CENTRAL_WAREHOUSE' DESC, location_name`,
    [user.legal_business_id, divisionId]
  );
  if (!shopsOnly && scopeOf(user).all) return rows;
  return rows.filter((r) => r.location_type === "RETAIL" && r.branch_id !== null && canUseBranch(user, divisionId, r.branch_id));
}

/** May this buyer use this stock place? (Checked again on the server inside the save.) */
export function mayBuyInto(buyer: Buyer, place: { id: number; location_type: string } | undefined): boolean {
  if (!place) return false;
  if (buyer.shopsOnly) return place.location_type === "RETAIL" && buyer.shopIds.includes(Number(place.id));
  return place.location_type === "RETAIL" || place.location_type === "CENTRAL_WAREHOUSE";
}
