import "server-only";

import { headers } from "next/headers";

import { db } from "@/lib/db";
import { getBrand } from "@/lib/brand";
import { getShopProducts, shopBusinessId } from "@/lib/shop";
import { currentTerms } from "@/lib/bill-terms";
import type { PublicProduct } from "@/lib/agent-ready";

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

/** Everything the public agent files need, read once. */
export async function publicSite() {
  const [base, brand, products, businessId] = await Promise.all([publicBase(), getBrand(), publicProducts(), shopBusinessId()]);
  const terms = await currentTerms(db, businessId);
  return { base, brand, products, terms };
}
