import { getBrand } from "@/lib/brand";
import { publicMetadata } from "@/lib/public-meta";
import { Suspense } from "react";
import { connection } from "next/server";

import PublicPage from "@/components/public/PublicPage";

export const generateMetadata = () => publicMetadata("/about", "About us");

/** About the shop, from the brand settings. */
async function AboutPageContent() {
  await connection(); // read at request time (brand settings can change)
  const brand = await getBrand();
  return (
    <PublicPage brand={brand} title={`About ${brand.shopName}`}>
      {brand.tagline ? <p><em>{brand.tagline}</em></p> : null}
      <p>{brand.description || `${brand.shopName}${brand.place ? ` in ${brand.place}` : ""}.`}</p>
      {brand.shopName !== brand.groupName ? <p>{brand.shopName} is part of {brand.groupName}.</p> : null}
      {brand.websites ? <p>Websites: {brand.websites}</p> : null}
    </PublicPage>
  );
}

export default function AboutPage() {
  return <Suspense fallback={null}><AboutPageContent /></Suspense>;
}
