/**
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, owner 17:02 "nearly 1600 contacts i need to import all of them to our customer list"):
 * reading a phone's contacts file so they can be added as customers. Pure (no database), used by the browser for the
 * preview and again by the server, which never trusts what the browser sent.
 * - .vcf (vCard, what Android "Export contacts" and iPhone "Export vCard" make): FN or N for the name, every TEL; folded
 *   lines, quoted-printable names (Android) and escaped characters are read.
 * - .csv (Google Contacts export, or any sheet with a name column and a phone column): name from Name / Full name /
 *   First + Middle + Last; numbers from every column whose heading says phone or mobile (Google's "Phone 1 - Value",
 *   where one cell may hold several numbers split by ":::").
 * - Only Indian mobile numbers are taken (10 digits starting 6-9, written with or without +91, 91 or a leading 0).
 *   Before: the customer screens take the last 10 digits of anything, so a foreign number such as +44 7911 123456
 *   could pass as an Indian one; here such numbers are left out and counted, never guessed.
 * - One person per number: the first contact with a number keeps it; the later ones are counted as repeats.
 */

export type Contact = { name: string; phone: string };
export type ReadResult = {
  contacts: Contact[];
  /** Contacts with no Indian mobile number (landlines, foreign numbers, no number). */
  noMobile: number;
  /** Contacts whose number was already taken by an earlier contact in the same file. */
  repeats: number;
  /** A problem with the file as a whole (wrong kind, no columns found); contacts is then empty. */
  problem: string | null;
};

export const MAX_CONTACTS = 5000;
export const MAX_FILE_BYTES = 5 * 1024 * 1024;

/** An Indian mobile number as 10 digits, or null. Accepts 98765 43210, +91 98765-43210, 0919876543210, 098765 43210. */
export function indianMobile(raw: string): string | null {
  const digits = String(raw ?? "").replace(/\D/g, "");
  let ten: string | null = null;
  if (digits.length === 10) ten = digits;
  else if (digits.length === 11 && digits.startsWith("0")) ten = digits.slice(1);
  else if (digits.length === 12 && digits.startsWith("91")) ten = digits.slice(2);
  else if (digits.length === 13 && digits.startsWith("091")) ten = digits.slice(3);
  else if (digits.length === 14 && digits.startsWith("0091")) ten = digits.slice(4);
  return ten && /^[6-9]\d{9}$/.test(ten) ? ten : null;
}

/** A name as kept on the customer: spaces tidied, at most 150 characters. */
export function cleanName(raw: string): string {
  return String(raw ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 150);
}

/** Reads a contacts file by its name (.vcf or .csv) and text. */
export function readContactsFile(fileName: string, text: string): ReadResult {
  const lower = fileName.toLowerCase();
  const people = lower.endsWith(".vcf") || /^\uFEFF?\s*BEGIN:VCARD/i.test(text) ? readVcf(text)
    : lower.endsWith(".csv") || lower.endsWith(".txt") ? readCsv(text)
    : null;
  if (people === null) return { contacts: [], noMobile: 0, repeats: 0, problem: "Choose a .vcf or .csv contacts file." };
  if ("problem" in people) return { contacts: [], noMobile: 0, repeats: 0, problem: people.problem };
  return pick(people.list);
}

/** One number per person, first contact wins; counts the rest. */
export function pick(list: { name: string; phones: string[] }[]): ReadResult {
  const seen = new Set<string>();
  const contacts: Contact[] = [];
  let noMobile = 0, repeats = 0;
  for (const p of list) {
    const mobiles = [...new Set(p.phones.map(indianMobile).filter((x): x is string => x !== null))];
    if (mobiles.length === 0) { noMobile += 1; continue; }
    const free = mobiles.find((m) => !seen.has(m));
    if (!free) { repeats += 1; continue; }
    seen.add(free);
    contacts.push({ name: cleanName(p.name), phone: free });
  }
  if (contacts.length > MAX_CONTACTS) {
    return { contacts: [], noMobile, repeats, problem: `This file has ${contacts.length} contacts with a mobile number; at most ${MAX_CONTACTS} can be added at once. Split the file.` };
  }
  return { contacts, noMobile, repeats, problem: null };
}

// ---------- vCard ----------

function decodeQuotedPrintable(text: string): string {
  const bytes: number[] = [];
  const s = text.replace(/=\r?\n/g, "");
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) { bytes.push(parseInt(s.slice(i + 1, i + 3), 16)); i += 2; }
    else { for (const b of new TextEncoder().encode(s[i])) bytes.push(b); }
  }
  return new TextDecoder("utf-8").decode(new Uint8Array(bytes));
}

const unescape = (v: string) => v.replace(/\\n/gi, " ").replace(/\\([,;:\\])/g, "$1");

export function readVcf(text: string): { list: { name: string; phones: string[] }[] } | { problem: string } {
  // Unfold: a line starting with a space or tab continues the one before; a quoted-printable line ending in "=" too.
  const raw = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const lines: string[] = [];
  for (const line of raw) {
    const prev = lines.length ? lines[lines.length - 1] : null;
    if (prev !== null && /^[ \t]/.test(line)) lines[lines.length - 1] = prev + line.slice(1);
    else if (prev !== null && /QUOTED-PRINTABLE/i.test(prev.split(":")[0]) && prev.endsWith("=")) lines[lines.length - 1] = `${prev}\n${line}`;
    else lines.push(line);
  }
  const list: { name: string; phones: string[] }[] = [];
  let cur: { fn: string; n: string; phones: string[] } | null = null;
  for (const line of lines) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const head = line.slice(0, colon);
    let value = line.slice(colon + 1);
    const key = head.split(";")[0].split(".").pop()!.toUpperCase();
    if (key === "BEGIN" && /vcard/i.test(value)) { cur = { fn: "", n: "", phones: [] }; continue; }
    if (key === "END" && /vcard/i.test(value)) { if (cur) list.push({ name: cur.fn || cur.n, phones: cur.phones }); cur = null; continue; }
    if (!cur) continue;
    if (/ENCODING=QUOTED-PRINTABLE/i.test(head)) value = decodeQuotedPrintable(value);
    if (key === "FN") cur.fn = cleanName(unescape(value));
    else if (key === "N") {
      // N: family; given; middle; prefix; suffix
      const [family = "", given = "", middle = ""] = value.split(/(?<!\\);/).map(unescape);
      cur.n = cleanName([given, middle, family].filter(Boolean).join(" "));
    } else if (key === "TEL") cur.phones.push(value);
  }
  if (list.length === 0) return { problem: "No contacts found in this file. Export the contacts again as a .vcf file." };
  return { list };
}

// ---------- CSV ----------

/** Splits CSV text into rows of cells (quotes, doubled quotes, commas and line breaks inside quotes). */
export function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') { cell += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i += 1;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

export function readCsv(text: string): { list: { name: string; phones: string[] }[] } | { problem: string } {
  const rows = csvRows(text);
  if (rows.length < 2) return { problem: "The file has no contacts under its headings." };
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const at = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const full = at("name", "full name", "display name", "contact name", "customer name");
  const first = at("first name", "given name"), middle = at("middle name", "additional name"), last = at("last name", "family name", "surname");
  const phoneCols = head
    .map((h, i) => ({ h, i }))
    // Review D30-05 (21 Dec 2026): Before: any heading with "number" counted, so "Order Number" was read as a phone.
    // Now: only headings that name a phone ("Phone", "Mobile", "WhatsApp", "Cell", "Contact number", "Phone 1 - Value").
    .filter(({ h }) => /(phone|mobile|whatsapp|\bcell\b|\btel\b|contact (no|number)|mobile (no|number))/.test(h) && !/(label|type)$/.test(h))
    .map(({ i }) => i);
  if ((full < 0 && first < 0 && last < 0) || phoneCols.length === 0) {
    return { problem: "Could not find a Name column and a Phone column in the first row of the file." };
  }
  const list = rows.slice(1).map((r) => {
    const name = full >= 0 && r[full]?.trim() ? r[full] : [first, middle, last].filter((i) => i >= 0).map((i) => r[i] ?? "").join(" ");
    const phones = phoneCols.flatMap((i) => String(r[i] ?? "").split(/:::|;|\//));
    return { name: cleanName(name), phones };
  });
  return { list };
}
