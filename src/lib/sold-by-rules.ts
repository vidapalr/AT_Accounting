/**
 * "Sold by" on a bill (tracker 1.25): the owner, or one staff member. Pure.
 * Form value: "OWNER" or "E:<staff record id>". A form without the box (older screens, the assistant)
 * leaves the bill as sold by the owner.
 */
export type SoldBy = { kind: "OWNER"; employeeId: null } | { kind: "STAFF"; employeeId: number };

export function parseSoldBy(value: FormDataEntryValue | null): SoldBy | "missing" | "empty" | "invalid" {
  if (value === null) return "missing";
  const v = String(value).trim();
  if (!v) return "empty";
  if (v === "OWNER") return { kind: "OWNER", employeeId: null };
  const m = v.match(/^E:([1-9]\d{0,9})$/);
  return m ? { kind: "STAFF", employeeId: Number(m[1]) } : "invalid";
}

/** What the box starts with: the person billing when they are on the staff list, the owner for the owner, else nothing. */
export function defaultSoldBy(role: string, ownEmployeeId: number | null, staffIds: number[]): string {
  if (ownEmployeeId !== null && staffIds.includes(ownEmployeeId)) return `E:${ownEmployeeId}`;
  return role === "GROUP_OWNER" ? "OWNER" : "";
}

/**
 * The helper on a bill (optional, owner decision D4): "" = none, "E:<id>" = a staff member who is not the seller.
 * The sale then counts half to each of them.
 */
export function parseHelper(value: FormDataEntryValue | null, soldBy: SoldBy | string): number | null | "invalid" | "same" {
  const v = value === null ? "" : String(value).trim();
  if (!v) return null;
  const m = v.match(/^E:([1-9]\d{0,9})$/);
  if (!m) return "invalid";
  const id = Number(m[1]);
  if (typeof soldBy === "object" && soldBy.kind === "STAFF" && soldBy.employeeId === id) return "same";
  return id;
}
