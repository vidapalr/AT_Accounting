import { Suspense } from "react";
import { connection } from "next/server";

import { requireGroupOwner } from "@/lib/auth";
import { Notice, PageHeader, Section } from "@/components/ui";
import ConfirmButton from "@/components/ConfirmButton";
import SignaturePad from "@/components/SignaturePad";
import ESignatureBlock from "@/components/ESignatureBlock";
import { removeSignatureAction, saveSignatureAction } from "@/lib/esign-actions";
import { signatory, signatureImage } from "@/lib/esign";
import { getBrand } from "@/lib/brand";
import { bigButton } from "@/lib/ui/styles";

type Props = { searchParams: Promise<{ saved?: string; removed?: string; error?: string }> };

/** Set-up > Signature: the owner's electronic signature, printed on payslips, staff letters and paid vouchers. */
async function Content({ searchParams }: Props) {
  await connection();
  const user = await requireGroupOwner();
  const q = await searchParams;
  const sig = await signatory(user.legal_business_id);
  const image = await signatureImage(sig);
  const brand = await getBrand(user.legal_business_id);
  const today = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date());

  return (
    <main style={{ padding: 16, maxWidth: 820 }}>
      <PageHeader title="Signature" intro="Your electronic signature. Saved once, it is printed on payslips, staff letters and paid vouchers, so nobody needs to sign them with a pen. Each signed paper gets a check code anyone can use to see it is genuine." />
      {q.saved && <Notice tone="ok">Signature saved. Papers signed from now on show it.</Notice>}
      {q.removed && <Notice tone="ok">Signature removed. Papers show a plain line for a pen again; codes already given still check.</Notice>}
      {q.error && <Notice tone="error">{q.error.slice(0, 200)}</Notice>}

      {sig && (
        <Section title="How it looks on a paper">
          <ESignatureBlock mark={{ name: sig.name, title: sig.title, image, signedAt: today, code: "PS-XXXX-XXXX", verifyUrl: "https://your-site/verify/PS-XXXX-XXXX" }} company={brand.shopName || brand.groupName} />
        </Section>
      )}

      <Section title={sig ? "Change the signature" : "Add your signature"}>
        <form action={saveSignatureAction} style={{ display: "grid", gap: 14 }}>
          <div>
            <div style={{ marginBottom: 6 }}>{sig ? "Draw a new one here (leave empty to keep the one you have)" : "Draw your signature here with your finger or the mouse"}</div>
            <SignaturePad name="signature" />
          </div>
          <label>Name printed under it<br /><input name="name" required minLength={2} maxLength={120} defaultValue={sig?.name ?? ""} placeholder="e.g. Abhiram V" style={{ padding: 10, width: "100%", maxWidth: 420 }} /></label>
          <label>Title (optional)<br /><input name="title" maxLength={120} defaultValue={sig?.title ?? ""} placeholder="e.g. Managing Partner" style={{ padding: 10, width: "100%", maxWidth: 420 }} /></label>
          <div><button type="submit" className="btn-link btn-link-primary" style={bigButton}>Save signature</button></div>
        </form>
      </Section>

      {sig && (
        <Section title="Stop signing electronically">
          <form action={removeSignatureAction}>
            <ConfirmButton label="Remove the signature" question="Remove your electronic signature? New papers will show a plain line for a pen. Papers already signed keep their check codes." />
          </form>
        </Section>
      )}
    </main>
  );
}

export default function SignaturePage(props: Props) {
  return <Suspense fallback={<p style={{ padding: 16 }}>Loading…</p>}><Content {...props} /></Suspense>;
}
