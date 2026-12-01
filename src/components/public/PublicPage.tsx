import Link from "next/link";
import type { ReactNode } from "react";

import type { Brand } from "@/lib/brand-core";
import PublicFooter from "./PublicFooter";
import styles from "@/app/page.module.css";

/** Frame for the public About, Contact and Terms pages: same header and footer as the front page. */
export default function PublicPage({ brand, title, children }: { brand: Brand; title: string; children: ReactNode }) {
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <Link href="/" className={styles.brand}>{brand.shopName}{brand.parentLine ? <span>{brand.parentLine}</span> : null}</Link>
        <Link href="/shop" className={styles.login}>Shop online <span aria-hidden="true">→</span></Link>
      </header>
      <section style={{ maxWidth: 720, margin: "0 auto", padding: "48px 0", lineHeight: 1.8 }}>
        <h1 style={{ font: "500 40px/1.1 Georgia, serif", margin: "0 0 18px" }}>{title}</h1>
        {children}
      </section>
      <PublicFooter brand={brand} />
    </main>
  );
}
