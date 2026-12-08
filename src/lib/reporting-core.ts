/**
 * Reporting structure (owner, 8 Dec 2026; ISO 9001:2015 clause 5.3: responsibilities and authorities assigned,
 * communicated and understood). Pure: no database.
 *
 * The structure is a register of seats (positions). Each seat reports to one seat, may have a second
 * "functional" line, holds at most one person (a second person in the same job gets a second seat), and one
 * person may hold several seats. A vacant seat keeps its place in the chart; its duties go to an acting person
 * when one is approved, otherwise up to the next seat.
 */

export type Staffing = "CONFIRMED" | "VACANT" | "PLANNED" | "TO_CONFIRM";

export const STAFFING_WORDS: Record<Staffing, string> = {
  CONFIRMED: "Confirmed",
  VACANT: "Vacant",
  PLANNED: "Planned",
  TO_CONFIRM: "To confirm",
};

export type Seat = {
  id: number;
  code: string;
  title: string;
  reportsTo: number | null;
  holder: number | null;
  acting: number | null;
  staffing: Staffing;
  order?: number;
};

/** Read a staffing status as typed on the register sheet ("To confirm", "vacant", ...). */
export function parseStaffing(raw: unknown): Staffing {
  const s = String(raw ?? "").trim().toUpperCase().replace(/[\s-]+/g, "_");
  if (s === "CONFIRMED" || s === "VACANT" || s === "PLANNED") return s;
  return "TO_CONFIRM";
}

/**
 * Would making `parent` the manager seat of `seatId` close a loop (the seat would end up reporting to itself)?
 * A seat reporting to itself is a loop too.
 */
export function makesLoop(seats: Seat[], seatId: number, parent: number | null): boolean {
  if (parent === null) return false;
  const up = new Map(seats.map((s) => [s.id, s.reportsTo]));
  let at: number | null = parent;
  const seen = new Set<number>();
  while (at !== null) {
    if (at === seatId) return true;
    if (seen.has(at)) return true; // an old loop already in the data
    seen.add(at);
    at = up.get(at) ?? null;
  }
  return false;
}

/**
 * Who acts for a seat: its holder; if vacant, the approved acting person; otherwise nobody (null).
 */
export function personFor(seat: Seat): number | null {
  return seat.holder ?? seat.acting ?? null;
}

/**
 * The person a seat's holder goes to (leave, advances, escalations): the holder (or acting person) of the seat it
 * reports to; when that seat is empty, the next seat up, and so on. Never the person themself. Null at the top.
 */
export function managerOfSeat(seats: Seat[], seatId: number, self: number | null): number | null {
  const byId = new Map(seats.map((s) => [s.id, s]));
  const seen = new Set<number>([seatId]);
  let at = byId.get(seatId)?.reportsTo ?? null;
  while (at !== null && !seen.has(at)) {
    seen.add(at);
    const seat = byId.get(at);
    if (!seat) return null;
    const who = personFor(seat);
    if (who !== null && who !== self) return who;
    at = seat.reportsTo;
  }
  return null;
}

/**
 * A person's main seat: of the seats they hold, the one nearest the top (fewest steps to the top), then the
 * earliest in the register. Null when they hold no seat.
 */
export function mainSeat(seats: Seat[], employeeId: number): Seat | null {
  const byId = new Map(seats.map((s) => [s.id, s]));
  const depth = (s: Seat) => {
    let d = 0;
    let at = s.reportsTo;
    const seen = new Set<number>([s.id]);
    while (at !== null && !seen.has(at)) { seen.add(at); d++; at = byId.get(at)?.reportsTo ?? null; }
    return d;
  };
  const mine = seats.filter((s) => s.holder === employeeId);
  if (mine.length === 0) return null;
  return [...mine].sort((a, b) => depth(a) - depth(b) || (a.order ?? a.id) - (b.order ?? b.id))[0];
}

/** For every person holding a seat: the manager their requests go to (from their main seat). */
export function managersFromSeats(seats: Seat[]): Map<number, number | null> {
  const out = new Map<number, number | null>();
  const people = new Set(seats.map((s) => s.holder).filter((h): h is number => h !== null));
  for (const p of people) {
    const seat = mainSeat(seats, p)!;
    out.set(p, managerOfSeat(seats, seat.id, p));
  }
  return out;
}

export type TreeNode<T extends Seat> = { seat: T; depth: number };

/**
 * The chart as an indented list, top first: seats with no manager (or whose manager seat is gone) at depth 0,
 * each followed by the seats under it in register order. Seats caught in a loop are still listed, at the end.
 */
export function chartOrder<T extends Seat>(seats: T[]): TreeNode<T>[] {
  const ids = new Set(seats.map((s) => s.id));
  const kids = new Map<number | null, T[]>();
  for (const s of seats) {
    const parent = s.reportsTo !== null && ids.has(s.reportsTo) && s.reportsTo !== s.id ? s.reportsTo : null;
    const list = kids.get(parent) ?? [];
    list.push(s);
    kids.set(parent, list);
  }
  for (const list of kids.values()) list.sort((a, b) => (a.order ?? a.id) - (b.order ?? b.id));
  const out: TreeNode<T>[] = [];
  const done = new Set<number>();
  const walk = (parent: number | null, depth: number) => {
    for (const s of kids.get(parent) ?? []) {
      if (done.has(s.id)) continue;
      done.add(s.id);
      out.push({ seat: s, depth });
      walk(s.id, depth + 1);
    }
  };
  walk(null, 0);
  for (const s of seats) if (!done.has(s.id)) out.push({ seat: s, depth: 0 });
  return out;
}

/**
 * The letter a new seat's number starts with: G for the group, otherwise the first letter of its unit's name
 * ("Retail" R, "Software Development" S). Numbers follow (G08, R06), made by the code generator.
 */
export function seatPrefix(unitKind: "GROUP" | "DIVISION" | "BRANCH" | "OTHER", unitName: string): string {
  if (unitKind === "GROUP") return "G";
  const letter = unitName.trim().toUpperCase().match(/[A-Z]/)?.[0];
  return letter ?? "P";
}

export type SheetRow = {
  code: string;
  unit: string;
  title: string;
  reportsToCode: string;
  holderName: string;
  staffing: Staffing;
  actingName: string;
  coverApproval: string;
  functional: string;
  responsibility: string;
};

const HEADERS: Record<keyof SheetRow, string[]> = {
  code: ["position id", "seat id", "id"],
  unit: ["unit"],
  title: ["position", "title", "job title"],
  reportsToCode: ["reports to id"],
  holderName: ["employee name", "employee"],
  staffing: ["staffing status", "status"],
  actingName: ["acting employee"],
  coverApproval: ["cover approved by / date", "cover approved by"],
  functional: ["functional reporting"],
  responsibility: ["responsibility and authority", "responsibility"],
};

/**
 * Read the position register sheet (the owner's template: Position ID, Unit, Position, Reports to ID, Employee
 * name, Staffing status, Acting employee, Cover approved by / date, Functional reporting, Responsibility and
 * authority). The first row is the heading; columns are found by their heading, in any order. Rows with no
 * position title are skipped. Returns the rows and plain problems ("Row 7: no Position").
 */
export function readRegisterSheet(rows: unknown[][]): { rows: SheetRow[]; problems: string[] } {
  const problems: string[] = [];
  if (rows.length === 0) return { rows: [], problems: ["The sheet is empty."] };
  const head = rows[0].map((c) => String(c ?? "").trim().toLowerCase());
  const col = {} as Record<keyof SheetRow, number>;
  for (const key of Object.keys(HEADERS) as Array<keyof SheetRow>) {
    col[key] = head.findIndex((h) => HEADERS[key].includes(h));
  }
  if (col.title < 0) return { rows: [], problems: ['No "Position" column in the first row. Use the register template.'] };
  const cell = (r: unknown[], key: keyof SheetRow) => (col[key] >= 0 ? String(r[col[key]] ?? "").trim() : "");
  const out: SheetRow[] = [];
  const seen = new Set<string>();
  rows.slice(1).forEach((r, i) => {
    if (!r || r.every((c) => c === null || c === undefined || String(c).trim() === "")) return;
    const title = cell(r, "title");
    if (!title) { problems.push(`Row ${i + 2}: no Position, skipped.`); return; }
    const code = cell(r, "code").toUpperCase().slice(0, 30);
    if (code && seen.has(code)) { problems.push(`Row ${i + 2}: Position ID ${code} is used twice, skipped.`); return; }
    if (code) seen.add(code);
    out.push({
      code, unit: cell(r, "unit").slice(0, 120), title: title.slice(0, 150),
      reportsToCode: cell(r, "reportsToCode").toUpperCase().slice(0, 30), holderName: cell(r, "holderName").slice(0, 150),
      staffing: parseStaffing(cell(r, "staffing")), actingName: cell(r, "actingName").slice(0, 150),
      coverApproval: cell(r, "coverApproval").slice(0, 150), functional: cell(r, "functional").slice(0, 200),
      responsibility: cell(r, "responsibility").slice(0, 2000),
    });
  });
  return { rows: out, problems };
}

/** Match a typed name to a staff member: exact (ignoring case and spaces) first, then a unique first-name match. */
export function matchPerson(name: string, people: Array<{ id: number; name: string }>): number | null {
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
  const n = norm(name);
  if (!n) return null;
  const exact = people.filter((p) => norm(p.name) === n);
  if (exact.length === 1) return exact[0].id;
  if (exact.length > 1) return null;
  const first = people.filter((p) => norm(p.name).split(" ")[0] === n.split(" ")[0] && n.split(" ").length === 1);
  return first.length === 1 ? first[0].id : null;
}
