import { db } from "@/lib/db";
import { getBrand } from "@/lib/brand";
import { currentTerms } from "@/lib/bill-terms";
import { shopBusinessId } from "@/lib/shop";
import { publicMetadata } from "@/lib/public-meta";
import { Suspense } from "react";
import { connection } from "next/server";

import PublicPage from "@/components/public/PublicPage";

export const generateMetadata = () => publicMetadata("/terms", "Terms");

/** The shop's terms: the same terms printed on every bill (Set-up > Bill terms). */
async function TermsPageContent() {
  await connection(); // read at request time (brand settings can change)
  const [brand, terms] = await Promise.all([getBrand(), shopBusinessId().then((id) => currentTerms(db, id))]);
  return (
    <PublicPage brand={brand} title="Terms">
      <p>These are the terms printed on every bill from {brand.shopName}.</p>
      <div style={{ whiteSpace: "pre-line" }}>{terms}</div>
    </PublicPage>
  );
}

export default function TermsPage() {
  return <Suspense fallback={null}><TermsPageContent /></Suspense>;
}
