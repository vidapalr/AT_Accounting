import type { SignedMark } from "@/lib/esign";

/**
 * The electronic signature on a paper (owner, 5 Dec 2026): the saved signature picture, name and title, the date it
 * was signed and the check code. With no signature saved it falls back to a plain line for a pen.
 */
export default function ESignatureBlock({ mark, role = "Authorised Signatory", company }: { mark: SignedMark | null; role?: string; company?: string }) {
  if (!mark) {
    return (
      <div style={{ marginTop: 44 }}>
        {company && <div style={{ fontWeight: 700, marginBottom: 40 }}>For {company}</div>}
        <div style={{ borderTop: "1px solid #0f172a", width: 220, paddingTop: 4, fontSize: 13 }}>{role}</div>
      </div>
    );
  }
  return (
    <div style={{ marginTop: 18, fontSize: 13, color: "#0f172a", breakInside: "avoid" }}>
      {company && <div style={{ fontWeight: 700 }}>For {company}</div>}
      {mark.image
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={mark.image} alt={`Signature of ${mark.name}`} style={{ height: 56, maxWidth: 220, objectFit: "contain", display: "block", margin: "6px 0 2px" }} />
        : <div style={{ height: 40 }} />}
      <div style={{ borderTop: "1px solid #0f172a", width: 240, paddingTop: 4 }}>
        <strong>{mark.name}</strong>{mark.title ? `, ${mark.title}` : ""}
        <div>{role}</div>
      </div>
      <div style={{ marginTop: 6, fontSize: 11.5, color: "#475569" }}>
        Signed electronically on {mark.signedAt}. No ink signature is needed.
        {mark.code && mark.verifyUrl && <> Check it is genuine: <strong>{mark.code}</strong> at {mark.verifyUrl.replace(/^https?:\/\//, "")}</>}
      </div>
    </div>
  );
}
