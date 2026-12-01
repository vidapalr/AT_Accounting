import { getBrand } from "@/lib/brand";
import { shopAddress } from "@/lib/agent-site";
import { addressLine } from "@/lib/agent-ready";
import { publicMetadata } from "@/lib/public-meta";
import { Suspense } from "react";
import { connection } from "next/server";

import PublicPage from "@/components/public/PublicPage";

export const generateMetadata = () => publicMetadata("/contact", "Contact");

/** How to reach the shop: phone, WhatsApp, email, place and map, all as real links. */
async function ContactPageContent() {
  await connection(); // read at request time (brand settings can change)
  const [brand, address] = await Promise.all([getBrand(), shopAddress()]);
  const where = addressLine(address, brand.place);
  const digits = brand.shopPhone.replace(/\D/g, "").slice(-10);
  return (
    <PublicPage brand={brand} title="Contact us">
      <address style={{ fontStyle: "normal", display: "grid", gap: 8 }}>
        <strong>{brand.shopName}</strong>
        {where ? <span>{where}</span> : null}
        {digits ? <span>Phone: <a href={`tel:+91${digits}`}>{brand.shopPhone}</a> · <a href={`https://wa.me/91${digits}`}>WhatsApp</a></span> : null}
        {brand.email ? <span>Email: <a href={`mailto:${brand.email}`}>{brand.email}</a></span> : null}
        {brand.mapLink ? <span><a href={brand.mapLink}>Find us on the map</a></span> : null}
      </address>
      {[brand.instagram, brand.facebook, brand.youtube].some(Boolean) ? (
        <p>
          {brand.instagram ? <a href={brand.instagram} rel="me">Instagram</a> : null}{" "}
          {brand.facebook ? <a href={brand.facebook} rel="me">Facebook</a> : null}{" "}
          {brand.youtube ? <a href={brand.youtube} rel="me">YouTube</a> : null}
        </p>
      ) : null}
    </PublicPage>
  );
}

export default function ContactPage() {
  return <Suspense fallback={null}><ContactPageContent /></Suspense>;
}
