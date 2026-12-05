import { Suspense } from "react";
import type { Metadata } from "next";
import { connection } from "next/server";

import { lookupCheckCode } from "@/lib/esign";
import { cleanCheckCode, maskName } from "@/lib/esign-core";

export const metadata: Metadata = { title: "Check a signed paper", robots: { index: false, follow: false } };

/**
 * Public check of an electronically signed paper (owner, 5 Dec 2026). Shows what the paper is, for whom (name mostly
 * hidden), who signed it and when. Never amounts or other details.
 */
async function Check({ params }: { params: Promise<{ code: string }> }) {
  await connection();
  const { code: raw } = await params;
  const code = cleanCheckCode(decodeURIComponent(raw));
  const found = code ? await lookupCheckCode(code) : null;
  const box = { maxWidth: 560, margin: "48px auto", padding: 24, border: "1px solid #e2e8f0", borderRadius: 14, background: "#fff", fontFamily: "system-ui, sans-serif", color: "#0f172a" } as const;
  if (!found) {
    return (
      <main style={box}>
        <h1 style={{ fontSize: 22, marginTop: 0, color: "#b91c1c" }}>Not found</h1>
        <p>No signed paper has the code <strong>{code ?? String(raw).slice(0, 20)}</strong>. Check the code is typed exactly as printed. If it still is not found, the paper may not be genuine: ask the company that issued it.</p>
      </main>
    );
  }
  return (
    <main style={box}>
      <h1 style={{ fontSize: 22, marginTop: 0, color: "#166534" }}>✓ Genuine paper</h1>
      <p style={{ color: "#475569" }}>This paper was signed electronically and is on record with the company that issued it.</p>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 15 }}>
        <tbody>
          {[
            ["Check code", code],
            ["Paper", `${found.kind}: ${found.title}`],
            ["For", found.person ? maskName(found.person) : "—"],
            ["Issued by", found.company || "—"],
            ["Signed by", `${found.signedBy}${found.signedTitle ? `, ${found.signedTitle}` : ""}`],
            ["Signed on", found.signedAt],
          ].map(([k, v]) => (
            <tr key={k}><td style={{ padding: "8px 0", color: "#64748b", width: "38%" }}>{k}</td><td style={{ padding: "8px 0", fontWeight: 600 }}>{v}</td></tr>
          ))}
        </tbody>
      </table>
      <p style={{ color: "#64748b", fontSize: 13, marginBottom: 0 }}>Amounts are not shown here. Compare the paper you hold with these details.</p>
    </main>
  );
}

export default function VerifyPage(props: { params: Promise<{ code: string }> }) {
  return <Suspense fallback={<p style={{ textAlign: "center", marginTop: 48 }}>Checking…</p>}><Check {...props} /></Suspense>;
}
