import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";

import { getBrand } from "@/lib/brand";
import { getShopProducts } from "@/lib/shop";
import styles from "./page.module.css";
import { homeJsonLd } from "@/lib/agent-ready";
import { publicSite } from "@/lib/agent-site";
import { publicMetadata } from "@/lib/public-meta";
import PublicFooter from "@/components/public/PublicFooter";
import WebMcpTools from "@/components/public/WebMcpTools";

/** The public front page. Every word and picture comes from the company's brand settings and its shop. */
export async function generateMetadata(): Promise<Metadata> {
  return publicMetadata("/");
}

/** JSON-LD for agents and search engines: the group, the shop, the website and its newest products. */
async function StructuredData() {
  const { base, brand, products, address } = await publicSite();
  const json = JSON.stringify(homeJsonLd(base, brand, products, address)).replace(/</g, "\\u003c");
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: json }} />;
}

async function Intro() {
  const brand = await getBrand();
  return (
    <>
      <header className={styles.header}>
        <Link href="/" className={styles.brand}>{brand.shopName}{brand.parentLine ? <span>{brand.parentLine}</span> : null}</Link>
        <Link href="/login" prefetch={false} className={styles.login}>Login <span aria-hidden="true">↗</span></Link>
      </header>
      <section className={styles.intro} aria-labelledby="welcome">
        {brand.tagline ? <p className={styles.eyebrow}>{brand.tagline.toUpperCase()}</p> : null}
        <h1 id="welcome">Welcome to {brand.shopName}</h1>
        {brand.description ? <p className={styles.description}>{brand.description}</p> : null}
        <p><Link href="/shop" className={styles.login}>Shop online <span aria-hidden="true">→</span></Link></p>
      </section>
    </>
  );
}

/** The three newest shop products that have a photo. */
async function Gallery() {
  const items = (await getShopProducts()).filter((p) => p.coverId !== null).sort((a, b) => b.id - a.id).slice(0, 3);
  if (items.length === 0) return null;
  return (
    <section className={styles.gallery} aria-label="New in the shop">
      {items.map((p) => (
        <figure key={p.id} className={styles.collection}>
          <Link href={`/shop/${p.id}`} className={styles.photo}>
            <Image src={`/api/shop/media/${p.coverId}`} alt={p.name} fill sizes="(max-width: 640px) 100vw, 33vw" unoptimized />
          </Link>
          <figcaption><h2>{p.name}</h2>{p.fabric ? <p>{p.fabric}</p> : null}{p.fromPrice ? <p>From {rupees(p.fromPrice)}</p> : null}</figcaption>
        </figure>
      ))}
    </section>
  );
}

/** Prices in plain text (no script needed), so people and agents see them on the front page. */
async function Prices() {
  const items = (await getShopProducts()).filter((p) => p.fromPrice).sort((a, b) => b.id - a.id).slice(0, 12);
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="prices" style={{ maxWidth: 720, margin: "0 auto", padding: "8px 0 40px" }}>
      <h2 id="prices" style={{ font: "500 28px Georgia, serif", textAlign: "center" }}>Prices</h2>
      <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
        {items.map((p) => (
          <li key={p.id} style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "10px 0", borderBottom: "1px solid #deded3" }}>
            <Link href={`/shop/${p.id}`}>{p.name}</Link>
            <span>{p.available ? "" : "Sold out · "}from <strong>{rupees(p.fromPrice!)}</strong></span>
          </li>
        ))}
      </ul>
      <p style={{ textAlign: "center" }}><Link href="/shop">See every product and price</Link></p>
    </section>
  );
}

const rupees = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

async function Footer() {
  return <PublicFooter brand={await getBrand()} />;
}

export default function Home() {
  return (
    <main className={styles.page}>
      <Suspense fallback={null}><Intro /></Suspense>
      <Suspense fallback={null}><Gallery /></Suspense>
      <Suspense fallback={null}><Prices /></Suspense>
      <Suspense fallback={null}><Footer /></Suspense>
      <Suspense fallback={null}><StructuredData /></Suspense>
      <WebMcpTools />
    </main>
  );
}
