"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { inPersonalSpace, PERSONAL_SPACE } from "@/lib/navigation";

/** "Business | My money" at the top, for the owner: My money is a space of its own. */
export default function SpaceSwitch() {
  const personal = inPersonalSpace(usePathname());
  const tab = (on: boolean): React.CSSProperties => ({
    padding: "7px 14px", borderRadius: 999, fontWeight: 600, fontSize: 14, textDecoration: "none",
    background: on ? "#2f6fed" : "transparent", color: on ? "#fff" : "#334155",
  });
  return (
    <nav aria-label="Business or My money" style={{ display: "inline-flex", gap: 2, padding: 3, border: "1px solid #cbd5e1", borderRadius: 999, background: "#fff", margin: 0 }}>
      <Link href="/dashboard" style={tab(!personal)} aria-current={!personal ? "page" : undefined}>Business</Link>
      <Link href={PERSONAL_SPACE} style={tab(personal)} aria-current={personal ? "page" : undefined}>My money</Link>
    </nav>
  );
}
