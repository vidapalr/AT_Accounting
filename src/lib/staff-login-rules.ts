/**
 * Rules for staff logins (tracker 1.21). Pure: no database, so the phone app can use the same rules.
 */

export type LoginId = { kind: "email"; value: string } | { kind: "phone"; value: string };

/** What a person typed to sign in: an email, or an Indian 10-digit mobile (with or without +91 / 0). */
export function loginId(input: string): LoginId | null {
  const raw = String(input ?? "").trim();
  if (!raw) return null;
  if (raw.includes("@")) {
    const email = raw.toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 190 ? { kind: "email", value: email } : null;
  }
  if (!/^[+\d\s-]+$/.test(raw)) return null;
  const digits = raw.replace(/\D/g, "");
  const ten = /^[6-9]\d{9}$/.test(digits) ? digits
    : /^0[6-9]\d{9}$/.test(digits) ? digits.slice(1)
    : /^91[6-9]\d{9}$/.test(digits) ? digits.slice(2)
    : null;
  return ten ? { kind: "phone", value: ten } : null;
}

/** Letters and digits that cannot be mixed up when read out or typed on a phone (no 0/O, 1/l/I). */
const LETTERS = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ";
const DIGITS = "23456789";
const SAFE = LETTERS + DIGITS;

/**
 * A starting password from random bytes: 10 characters, always with a letter and a digit (the login rules).
 * `bytes` must hold at least 10 values; pass crypto random bytes.
 */
export function makePassword(bytes: Uint8Array): string {
  const chars = Array.from(bytes.slice(0, 10), (b) => SAFE[b % SAFE.length]);
  if (!chars.some((c) => /\d/.test(c))) chars[9] = DIGITS[bytes[9] % DIGITS.length];
  if (!chars.some((c) => /[A-Za-z]/.test(c))) chars[0] = LETTERS[bytes[0] % LETTERS.length];
  return chars.join("");
}

/** The WhatsApp message that gives a person their login, for the owner to tap and send. */
export function loginMessage(o: { name: string; app: string; url: string; id: string; password: string }): string {
  return [
    `Hello ${o.name}, your ${o.app} login is ready.`,
    `Open: ${o.url}`,
    `Sign in with: ${o.id}`,
    `Password: ${o.password}`,
    "Please keep it private. Ask the owner for a new password if you forget it.",
  ].join("\n");
}

/** Why a new password cannot be used (null = fine): at least 8 characters, letters and a number, not the old one. */
export function passwordProblem(next: string, old = ""): string | null {
  if (next.length < 8) return "The new password needs at least 8 characters.";
  if (next.length > 72) return "The new password is too long (72 characters at most).";
  if (!/[A-Za-z]/.test(next) || !/\d/.test(next)) return "Use letters and at least one number in the new password.";
  if (next === old) return "The new password must be different from the present one.";
  return null;
}
