/**
 * Electronic signatures (owner, 5 Dec 2026): pure helpers, so the phone app can use them too.
 * A check code is easy to read aloud and type: two letters for the kind of paper, then 4 + 4 letters and digits
 * without look-alikes (no 0/O, 1/I/L).
 */

export const DOC_KINDS = {
  PAYSLIP: { prefix: "PS", words: "Payslip" },
  LETTER: { prefix: "LT", words: "Staff letter" },
  VOUCHER: { prefix: "VC", words: "Payment voucher" },
  AGREEMENT: { prefix: "AG", words: "Partner agreement" },
} as const;
export type DocKind = keyof typeof DOC_KINDS;

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** A new check code from random bytes (8 bytes given by the caller), e.g. "PS-7KQ4-9M2X". */
export function makeCheckCode(kind: DocKind, bytes: Uint8Array): string {
  const chars = Array.from(bytes.slice(0, 8), (b) => ALPHABET[b % ALPHABET.length]).join("");
  return `${DOC_KINDS[kind].prefix}-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
}

/** Tidies what a person typed ("ps 7kq4 9m2x") into the stored form, or null when it cannot be a code. */
export function cleanCheckCode(input: string): string | null {
  const raw = String(input ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!/^[A-Z]{2}[A-Z0-9]{8}$/.test(raw)) return null;
  return `${raw.slice(0, 2)}-${raw.slice(2, 6)}-${raw.slice(6, 10)}`;
}

/** A name with most letters hidden for the public check page: "Rajeshwari Kudurupaka" -> "Ra****** K." */
export function maskName(name: string | null | undefined): string {
  const parts = String(name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "—";
  const first = parts[0].length <= 2 ? parts[0] : `${parts[0].slice(0, 2)}${"*".repeat(Math.min(6, parts[0].length - 2))}`;
  return parts.length > 1 ? `${first} ${parts[parts.length - 1][0]}.` : first;
}

/** A drawn or uploaded signature must be a PNG or JPEG data URL of sensible size. */
export function signatureDataProblem(dataUrl: string): string | null {
  const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) return "Draw your signature or choose a PNG or JPG picture of it.";
  const bytes = Math.floor((m[2].length * 3) / 4);
  if (bytes < 300) return "The signature is empty. Draw it again.";
  if (bytes > 2_000_000) return "That picture is too big. Choose one under 2 MB.";
  return null;
}
