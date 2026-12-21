/**
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, owner 17:02): Customers > Add from phone contacts. Owner only (checked on the server).
 */
import { Suspense } from "react";

import { requireGroupOwner } from "@/lib/auth";
import { PageHeader } from "@/components/ui";
import ContactsImport from "@/components/ContactsImport";

async function ImportContacts() {
  await requireGroupOwner();
  return (
    <main style={{ padding: 24, maxWidth: 900 }}>
      <PageHeader
        title="Add customers from phone contacts"
        intro="Choose the contacts file from your phone, untick anyone who is not a customer, then press Add. People already in the app are not added twice."
        back={{ href: "/accounting/customers", label: "Customers" }}
      />
      <ContactsImport />
    </main>
  );
}

export default function ImportContactsPage() {
  return <Suspense fallback={<p style={{ padding: 24 }}>Loading…</p>}><ImportContacts /></Suspense>;
}
