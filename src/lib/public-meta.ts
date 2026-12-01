import "server-only";

import type { Metadata } from "next";

import { getBrand } from "@/lib/brand";
import { publicBase } from "@/lib/agent-site";

/** Title, description and canonical address for a public page (so agents can identify and de-duplicate it). */
export async function publicMetadata(path: string, title?: string): Promise<Metadata> {
  const [brand, base] = await Promise.all([getBrand(), publicBase()]);
  const name = brand.shopName === brand.groupName ? brand.shopName : `${brand.shopName} | ${brand.groupName}`;
  return {
    title: title ? `${title} | ${brand.shopName}` : name,
    description: brand.description || brand.shopName,
    ...(base ? { metadataBase: new URL(base), alternates: { canonical: path } } : {}),
  };
}
