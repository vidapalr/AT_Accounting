"use client";

import { usePathname } from "next/navigation";

import { canAccess, featureForPath, type AccessLevel, type Feature } from "@/lib/access";

/**
 * A short note on pages the person may look at but not change (their own access: "See only"). The server refuses
 * the change anyway; this saves them filling in a form for nothing.
 */
export function SeeOnlyNote({ role, access }: { role: string; access: Partial<Record<Feature, AccessLevel>> | null }) {
  const path = usePathname();
  const feature = featureForPath(path ?? "");
  if (!feature || !access) return null;
  const who = { role, access };
  if (!canAccess(who, feature, "VIEW") || canAccess(who, feature, "EDIT")) return null;
  return (
    <p role="status" style={{ background: "#eff6ff", border: "1px solid #93c5fd", color: "#1e3a8a", borderRadius: 8, padding: "10px 14px", margin: "0 0 12px" }}>
      See only: you can look at this page, but saving or changing anything here is not allowed. Ask the owner if you need to.
    </p>
  );
}
