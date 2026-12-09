import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { getBrand } from "@/lib/brand";
import { businessSetting } from "@/lib/business-settings";
import { branchAddress } from "@/lib/staff-letter-data";
import { letterPackToPdf } from "@/lib/letter-pack-pdf";
import { signDocument } from "@/lib/esign";
import { requestOrigin } from "@/lib/tenant";
import { partnerTermsOf } from "@/lib/partner-terms";
import { partnerAgreementPack } from "@/lib/partner-agreement-pack";
import { parseBasis } from "@/lib/investor-shares/engine";
import { audit } from "@/lib/audit";

type Row = RowDataPacket & Record<string, string | number | null>;
const day = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`)) : null);

/**
 * The partner branch agreement as a PDF to print and sign (owner only), made from the terms of the agreement's
 * latest approved version (or the draft, marked DRAFT, before approval). Signed by the company's e-signature.
 */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user || user.role !== "GROUP_OWNER") return new NextResponse("Only the owner can make the partner agreement.", { status: 403 });
  const { id } = await context.params;
  if (!/^[1-9]\d{0,17}$/.test(id)) return new NextResponse("Not Found", { status: 404 });
  const businessId = user.legal_business_id;
  const [rows] = await db.execute<Row[]>(
    `SELECT a.id, a.agreement_no, a.branch_id, a.division_id, a.payout_frequency, p.full_name, p.phone, p.party_code,
            b.branch_name, d.name AS division
       FROM acct_funding_agreements a
       JOIN acct_funding_parties p ON p.id = a.party_id AND p.legal_business_id = a.legal_business_id
       LEFT JOIN acct_branches b ON b.id = a.branch_id AND b.legal_business_id = a.legal_business_id
       LEFT JOIN acct_divisions d ON d.id = a.division_id AND d.legal_business_id = a.legal_business_id
      WHERE a.legal_business_id = ? AND a.id = ?`, [businessId, Number(id)]);
  const a = rows[0];
  if (!a) return new NextResponse("Not Found", { status: 404 });
  const [versions] = await db.execute<Row[]>(
    `SELECT id, version_no, version_status, terms_json FROM acct_agreement_versions
      WHERE legal_business_id = ? AND agreement_id = ? AND version_status IN ('APPROVED','DRAFT')
      ORDER BY (version_status = 'APPROVED') DESC, version_no DESC LIMIT 1`, [businessId, Number(id)]);
  const v = versions[0];
  if (!v) return new NextResponse("This agreement has no version to print yet.", { status: 404 });
  let terms: Record<string, unknown> = {};
  try { terms = typeof v.terms_json === "string" ? JSON.parse(v.terms_json) : (v.terms_json as unknown as Record<string, unknown>); } catch { terms = {}; }
  const partner = partnerTermsOf(terms);
  if (!partner || a.branch_id === null) return new NextResponse("This is not a partner branch agreement. Tick 'This is a partner branch' when the agreement is made.", { status: 400 });

  const brand = await getBrand(businessId);
  const { address } = await branchAddress(businessId, a.branch_id, brand.place);
  const basis = { GROSS: "Gross profit", OPERATING: "Operating profit", NET: "Net profit" }[parseBasis(String(terms.profit_basis ?? "")).basis];
  const draft = v.version_status !== "APPROVED";
  const pack = partnerAgreementPack({
    agreementNo: String(a.agreement_no), versionNo: Number(v.version_no),
    dateText: new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date()),
    company: brand.groupName, businessParty: (await businessSetting(businessId, "agreement_business_party")) || brand.groupName,
    partner: { name: String(a.full_name), phone: a.phone ? String(a.phone) : null, code: a.party_code ? String(a.party_code) : null },
    branch: { name: String(a.branch_name ?? "the"), address }, division: a.division ? String(a.division) : null,
    sharePct: `${Number(terms.profit_share_percentage)}%`, basis,
    effectiveFrom: day(String(terms.effective_from ?? "")) ?? "[start date]", effectiveTo: day(terms.effective_to ? String(terms.effective_to) : null),
    commitment: terms.committed_amount ? `INR ${Number(terms.committed_amount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}` : null,
    payout: String(terms.payout_frequency ?? a.payout_frequency ?? "monthly").replaceAll("_", " "),
    terms: partner,
  });
  if (draft) pack.subject = `DRAFT, not yet approved: ${pack.subject}`;
  // Signed only once approved; a draft carries no signature.
  const mark = draft ? null : await signDocument({ businessId, kind: "AGREEMENT", docId: Number(v.id), title: pack.subject, person: String(a.full_name), origin: await requestOrigin() });
  const pdf = await letterPackToPdf(pack, brand, address, mark);
  await audit(db, { businessId, userId: user.id, action: "PARTNER_AGREEMENT_PRINTED", subject: "FUNDING_AGREEMENT", subjectId: Number(id), details: { version: Number(v.version_no), draft } });
  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `inline; filename="partner-agreement-${String(a.agreement_no)}-v${v.version_no}.pdf"`,
      "cache-control": "private, no-store",
    },
  });
}
