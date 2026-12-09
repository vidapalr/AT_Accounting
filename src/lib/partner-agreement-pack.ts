/**
 * The partner branch agreement as a paper to sign (owner, 8 Dec 2026): the same corporate layout and PDF as staff
 * letters (letterhead, e-signature on every page), built only from the terms chosen on the agreement. Pure.
 */
import type { LetterPack } from "./letter-pack.ts";
import { partnerClauses, type PartnerTerms } from "./partner-terms.ts";

export type PartnerPaper = {
  agreementNo: string;
  versionNo: number;
  dateText: string;
  company: string;
  businessParty: string;
  partner: { name: string; phone: string | null; code: string | null };
  branch: { name: string; address: string };
  division: string | null;
  sharePct: string;
  basis: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  commitment: string | null;
  payout: string;
  terms: PartnerTerms;
};

/** The paper. Reference AG/<agreement no>/v<version>; the partner's acceptance box at the end. */
export function partnerAgreementPack(p: PartnerPaper): LetterPack {
  const clauses = partnerClauses(p.terms, { company: p.company, partner: p.partner.name, branch: p.branch.name, sharePct: p.sharePct, basis: p.basis });
  const general = [
    `This agreement starts on ${p.effectiveFrom}${p.effectiveTo ? ` and ends on ${p.effectiveTo} unless renewed in writing` : " and continues until either side ends it in writing"}.`,
    `${p.partner.name}'s share is worked out ${p.payout.toLowerCase()} from the books and paid after the period is closed.`,
    `Any change to these terms is made in writing as a new version of this agreement; the change applies from the date written on it.`,
    `When ${p.partner.name} leaves, ${p.partner.name}'s money in the branch and any share of profit not yet paid, less any loss carried forward, is settled as agreed in writing at that time.`,
  ];
  const numbered = [...clauses, ...general].map((c, i) => `${i + 1}. ${c}`);
  return {
    ref: `AG/${p.agreementNo}/v${p.versionNo}`,
    date: p.dateText,
    to: [p.partner.name, ...(p.partner.code ? [`Partner ID ${p.partner.code}`] : []), ...(p.partner.phone ? [`Phone ${p.partner.phone}`] : [])],
    subject: `Partner agreement for the ${p.branch.name} branch`,
    employer: p.company,
    personName: p.partner.name,
    needsAcceptance: true,
    pages: [{
      title: "Partner branch agreement",
      blocks: [
        { kind: "p", text: `This agreement is between ${p.businessParty} ("${p.company}") and ${p.partner.name} ("the partner") for the ${p.branch.name} branch${p.branch.address ? ` at ${p.branch.address}` : ""}.` },
        { kind: "facts", rows: [
          ["Agreement", `${p.agreementNo} (version ${p.versionNo})`],
          ["Branch", `${p.branch.name}${p.division ? `, ${p.division}` : ""}`],
          ["Partner's share", `${p.sharePct} of ${p.basis.toLowerCase()}`],
          ["Starts", p.effectiveFrom],
          ...(p.commitment ? [["Partner's money committed", p.commitment] as [string, string]] : []),
        ] },
        { kind: "h", text: "Terms" },
        ...numbered.map((text) => ({ kind: "p" as const, text })),
        { kind: "sign" },
        { kind: "accept", title: "Accepted by the partner", text: `I, ${p.partner.name}, have read and understood the terms above and agree to them.` },
      ],
    }],
  };
}
