"use client";

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (20 Dec 2026, tracker 1.78): the quick-access icons. On a computer: a slim column on the right side of every
 * screen, each icon with its name. On a phone: a row at the bottom. Hidden in My money (your own space), when
 * printing, and when a person has no icons. Which icons a person gets is decided on the server (quick-actions.ts).
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ClipboardList, FileText, IndianRupee, ReceiptText, Wallet } from "lucide-react";

import { inPersonalSpace } from "@/lib/navigation";
import type { QuickAction, QuickIcon } from "@/lib/quick-actions";
import styles from "@/app/(workspace)/workspace.module.css";

const ICONS: Record<QuickIcon, typeof FileText> = {
  invoice: ReceiptText, supplierBill: FileText, supplierPay: IndianRupee, expense: Wallet, order: ClipboardList,
};

export default function QuickBar({ actions }: { actions: QuickAction[] }) {
  const path = usePathname() ?? "";
  if (actions.length === 0 || inPersonalSpace(path)) return null;
  return (
    <nav className={styles.quickBar} aria-label="Shortcuts">
      {actions.map((a) => {
        const Icon = ICONS[a.icon];
        const here = path === a.href || path === a.href.replace(/\/new$/, "");
        return (
          <Link key={a.key} href={a.href} className={here ? `${styles.quickItem} ${styles.quickItemHere}` : styles.quickItem} title={a.label} aria-current={here ? "page" : undefined}>
            <Icon size={20} aria-hidden />
            <span>{a.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
