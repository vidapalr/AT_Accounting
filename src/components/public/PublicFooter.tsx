import Link from "next/link";

import type { Brand } from "@/lib/brand-core";
import styles from "@/app/page.module.css";

/** The footer of the public pages: name and place, phone and email as links, and the about / contact / terms pages. */
export default function PublicFooter({ brand }: { brand: Brand }) {
  const tel = brand.shopPhone.replace(/[^\d+]/g, "");
  return (
    <footer className={styles.footer}>
      <div>
        <p>{brand.shopName}{brand.place ? <> <span>·</span> {brand.place}</> : null}</p>
        <p>
          {tel ? <a href={`tel:${tel.startsWith("+") ? tel : `+91${tel.slice(-10)}`}`}>{brand.shopPhone}</a> : null}
          {tel && brand.email ? " · " : null}
          {brand.email ? <a href={`mailto:${brand.email}`}>{brand.email}</a> : null}
        </p>
      </div>
      <nav aria-label="About this shop" style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "start" }}>
        <Link href="/about">About us</Link>
        <Link href="/contact">Contact</Link>
        <Link href="/terms">Terms</Link>
        <Link href="/shop">Shop</Link>
      </nav>
    </footer>
  );
}
