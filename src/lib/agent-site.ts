import "server-only";

import { headers } from "next/headers";

import { db } from "@/lib/db";
import { getBrand } from "@/lib/brand";
import { getShopProducts, shopBusinessId } from "@/lib/shop";
import { currentTerms } from "@/lib/bill-terms";
import type { PublicProduct, ShopAddress } from "@/lib/agent-ready";
import type { RowDataPacket } from "mysql2";

/** The address this request came to (https in production), so every link points at the same site. */
export async function publicBase(): Promise<string> {
  const h = await headers();
  const host = (h.get("x-forwarded-host") ?? h.get("host") ?? "").split(",")[0].trim();
  if (!host) return "";
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) && process.env.NODE_ENV !== "production";
  return `${local ? "http" : "https"}://${host}`;
}

/** Shop products that may be shown to anyone (the same list the online shop shows). */
export async function publicProducts(): Promise<PublicProduct[]> {
  try {
    return (await getShopProducts()).map((p) => ({ id: p.id, name: p.name, description: p.description, fromPrice: p.fromPrice, available: p.available, coverId: p.coverId }));
  } catch {
    return [];
  }
}

/** The shop's street address: its first open branch that has one (Set-up > Branches). */
export async function shopAddress(businessId?: number): Promise<ShopAddress | null> {
  try {
    const id = businessId ?? (await shopBusinessId());
    const [rows] = await db.execute<RowDataPacket[]>(
      `SELECT address_line1, address_line2, city, state, postal_code FROM acct_branches
        WHERE legal_business_id = ? AND status = 'ACTIVE' AND COALESCE(address_line1, '') <> '' ORDER BY id LIMIT 1`,
      [id]
    );
    const b = rows[0];
    if (!b) return null;
    return {
      street: [b.address_line1, b.address_line2].filter(Boolean).join(", "),
      city: String(b.city ?? ""), state: String(b.state ?? ""), postalCode: String(b.postal_code ?? ""),
    };
  } catch {
    return null;
  }
}

/** Everything the public agent files need, read once. */
export async function publicSite() {
  const [base, brand, products, businessId] = await Promise.all([publicBase(), getBrand(), publicProducts(), shopBusinessId()]);
  const [terms, address] = await Promise.all([currentTerms(db, businessId), shopAddress(businessId)]);
  return { base, brand, products, terms, address };
}
