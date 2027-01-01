/**
 * Author: Ravi Shanker Vidapalapati
 * Created (1 Jan 2027, owner 1 Jan 19:45, migration 160): shown when a login signs in at a division's own web address
 * but does not work in that division. They can sign out here, or use their own address.
 */
import { Suspense } from "react";
import { redirect } from "next/navigation";

import { getSessionUser } from "@/lib/auth";
import { homePath } from "@/lib/access";

async function Content() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!user.hostDenied) redirect(homePath(user));
  return (
    <main style={{ padding: 24, maxWidth: 560, margin: "40px auto", fontSize: 17 }}>
      <h1 style={{ fontSize: 24 }}>Not your division</h1>
      <p>This address is for <strong>{user.hostDenied}</strong>. Your login does not work there. Use the address you were given, or ask the owner to add you to {user.hostDenied}.</p>
      <form action="/api/auth/logout" method="POST"><button type="submit" style={{ fontSize: 16, padding: "12px 22px" }}>Sign out</button></form>
    </main>
  );
}

export default function NotHerePage() {
  return <Suspense fallback={<p>Loading…</p>}><Content /></Suspense>;
}
