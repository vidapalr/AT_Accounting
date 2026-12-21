"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { nextCode } from "@/lib/codes";
import { todayInIndia } from "@/lib/format";
import {
  makesLoop, managersFromSeats, matchPerson, readRegisterSheet, seatPrefix, STAFFING_WORDS,
  type Seat, type Staffing,
} from "@/lib/reporting-core";
import { isDate as isRealDate } from "@/lib/reports/money";

/**
 * Staff > Reporting structure (owner, 8 Dec 2026; ISO 9001:2015 clause 5.3). Who may change it: Staff records,
 * see and change. Every change is logged and waits for the next approved revision.
 */

const PAGE = "/accounting/reporting";
type Row = RowDataPacket & Record<string, string | number | null>;
class Problem extends Error {}

const go = (kind: "saved" | "error", message: string, extra = ""): never =>
  redirect(`${PAGE}?${kind}=${encodeURIComponent(message.slice(0, 300))}${extra}`);

async function editor() {
  return requireAccess("salary"); // in a server action this already needs "see and change"
}

const STAFFING = new Set<Staffing>(["CONFIRMED", "VACANT", "PLANNED", "TO_CONFIRM"]);
// Review D28-04 (21 Dec 2026): the shared strict check (a real calendar day; 2027-02-29 refused). Before: a local copy let it pass.
const isDate = (s: string) => isRealDate(s);

/** All active seats of the company, for loop checks and managers. A holder who has left counts as empty. */
async function loadSeats(conn: PoolConnection, businessId: number): Promise<Array<Seat & Row>> {
  const [rows] = await conn.execute<Row[]>(
    `SELECT p.id, p.position_code, p.title, p.reports_to_position_id, p.staffing, p.sort_order,
            CASE WHEN h.status = 'LEFT' THEN NULL ELSE p.holder_employee_id END AS holder,
            CASE WHEN a.status = 'LEFT' THEN NULL ELSE p.acting_employee_id END AS acting
       FROM acct_positions p
       LEFT JOIN acct_employees h ON h.id = p.holder_employee_id AND h.legal_business_id = p.legal_business_id
       LEFT JOIN acct_employees a ON a.id = p.acting_employee_id AND a.legal_business_id = p.legal_business_id
      WHERE p.legal_business_id = ? AND p.status = 'ACTIVE' FOR UPDATE`,
    [businessId]
  );
  return rows.map((r) => Object.assign(r, {
    id: Number(r.id), code: String(r.position_code), title: String(r.title),
    reportsTo: r.reports_to_position_id === null ? null : Number(r.reports_to_position_id),
    holder: r.holder === null ? null : Number(r.holder), acting: r.acting === null ? null : Number(r.acting),
    staffing: String(r.staffing) as Staffing, order: Number(r.sort_order) || Number(r.id),
  }));
}

/**
 * Each person holding a seat: their manager (used by leave and advance requests, and printed on letters) comes
 * from the seat above. People without a seat keep the manager chosen on their staff record.
 */
async function syncManagers(conn: PoolConnection, businessId: number): Promise<number> {
  const seats = await loadSeats(conn, businessId);
  const managers = managersFromSeats(seats);
  if (managers.size === 0) return 0;
  const ids = [...new Set([...managers.keys(), ...[...managers.values()].filter((v): v is number => v !== null)])];
  const [people] = await conn.execute<Row[]>(
    `SELECT id, full_name, job_title, reports_to_employee_id FROM acct_employees
      WHERE legal_business_id = ? AND id IN (${ids.map(() => "?").join(",")})`,
    [businessId, ...ids]
  );
  const byId = new Map(people.map((p) => [Number(p.id), p]));
  let changed = 0;
  for (const [person, manager] of managers) {
    const now = byId.get(person)?.reports_to_employee_id;
    if ((now === null || now === undefined ? null : Number(now)) === manager) continue;
    const m = manager === null ? null : byId.get(manager);
    const words = m ? [String(m.full_name), m.job_title ? String(m.job_title) : ""].filter(Boolean).join(", ").slice(0, 150) : null;
    await conn.execute(
      `UPDATE acct_employees SET reports_to_employee_id = ?, reports_to = ? WHERE legal_business_id = ? AND id = ?`,
      [manager, words, businessId, person]
    );
    changed++;
  }
  return changed;
}

async function logChange(conn: PoolConnection, businessId: number, positionId: number, what: string, userId: number) {
  await conn.execute(
    `INSERT INTO acct_position_changes (legal_business_id, position_id, what, changed_by) VALUES (?, ?, ?, ?)`,
    [businessId, positionId, what.slice(0, 500), userId]
  );
}

/** The unit chosen on the form: "GROUP", "D:<division>", "B:<branch>" or "OTHER" with a typed name. */
async function readUnit(conn: PoolConnection, businessId: number, value: string, other: string, groupName: string) {
  if (value === "GROUP") return { kind: "GROUP" as const, divisionId: null, branchId: null, name: groupName || "Group" };
  const d = /^D:(\d+)$/.exec(value);
  if (d) {
    const [r] = await conn.execute<Row[]>(`SELECT id, name FROM acct_divisions WHERE legal_business_id = ? AND id = ?`, [businessId, Number(d[1])]);
    if (!r[0]) throw new Problem("Choose the division from the list.");
    return { kind: "DIVISION" as const, divisionId: Number(r[0].id), branchId: null, name: String(r[0].name) };
  }
  const b = /^B:(\d+)$/.exec(value);
  if (b) {
    const [r] = await conn.execute<Row[]>(`SELECT id, division_id, branch_name FROM acct_branches WHERE legal_business_id = ? AND id = ?`, [businessId, Number(b[1])]);
    if (!r[0]) throw new Problem("Choose the branch from the list.");
    return { kind: "BRANCH" as const, divisionId: Number(r[0].division_id), branchId: Number(r[0].id), name: String(r[0].branch_name) };
  }
  const name = other.trim().slice(0, 120);
  if (!name) throw new Problem("Type the name of the unit (for example Software Development), or choose one from the list.");
  return { kind: "OTHER" as const, divisionId: null, branchId: null, name };
}

/** Add a seat, or change one. */
export async function saveSeatAction(form: FormData): Promise<void> {
  const user = await editor();
  const businessId = user.legal_business_id;
  const text = (n: string) => String(form.get(n) ?? "").trim();
  const num = (n: string) => { const v = Number(text(n)); return Number.isSafeInteger(v) && v > 0 ? v : null; };
  const id = num("id");
  const back = id ? `&edit=${id}` : "";
  const title = text("title").slice(0, 150);
  const staffing = text("staffing") as Staffing;
  if (!title) go("error", "Type the job title of the seat.", back);
  if (!STAFFING.has(staffing)) go("error", "Choose the staffing status.", back);

  let message = "";
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    try {
      await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
      const unit = await readUnit(conn, businessId, text("unit"), text("unit_other"), "Group");
      const seats = await loadSeats(conn, businessId);
      const reportsTo = num("reports_to");
      const functionalTo = num("functional_to");
      const holder = num("holder");
      const acting = num("acting");
      if (reportsTo !== null && !seats.some((s) => s.id === reportsTo)) throw new Problem("Choose the seat it reports to from the list.");
      if (functionalTo !== null && !seats.some((s) => s.id === functionalTo)) throw new Problem("Choose the functional reporting seat from the list.");
      if (id !== null && !seats.some((s) => s.id === id)) throw new Problem("That seat was not found (closed already?).");
      if (id !== null && makesLoop(seats, id, reportsTo)) throw new Problem("That seat is under this one, so this seat cannot report to it.");
      if (id !== null && functionalTo === id) throw new Problem("A seat cannot have a functional line to itself.");
      const people = [holder, acting].filter((x): x is number => x !== null);
      if (people.length) {
        const [ok] = await conn.execute<Row[]>(
          `SELECT id FROM acct_employees WHERE legal_business_id = ? AND status <> 'LEFT' AND id IN (${people.map(() => "?").join(",")})`,
          [businessId, ...people]
        );
        if (ok.length !== new Set(people).size) throw new Problem("Choose working staff from the list (people who left cannot hold a seat).");
      }
      if (holder !== null && staffing === "VACANT") throw new Problem("A seat with a person in it is not vacant. Remove the person, or choose Confirmed.");
      if (holder === null && staffing === "CONFIRMED") throw new Problem("Confirmed means someone holds the seat: choose who, or mark it Vacant, Planned or To confirm.");
      if (holder !== null && acting !== null) throw new Problem("An acting person covers an empty seat. Remove the acting person, or the holder.");
      let actingBy: string | null = null;
      let actingOn: string | null = null;
      if (acting !== null) {
        actingBy = text("acting_approved_by").slice(0, 150);
        actingOn = text("acting_approved_on") || todayInIndia();
        if (!actingBy) throw new Problem("Type who approved the acting cover (ISO needs this record).");
        if (!isDate(actingOn) || actingOn > todayInIndia()) throw new Problem("The cover approval date must be a real date, not in the future.");
      }
      const responsibility = text("responsibility").slice(0, 2000) || null;
      const functionalNote = text("functional_note").slice(0, 200) || null;
      const values = [unit.kind, unit.divisionId, unit.branchId, unit.name, title, reportsTo, functionalTo, functionalNote, responsibility,
        staffing, holder, acting, actingBy, actingOn];

      const [names] = await conn.execute<Row[]>(`SELECT id, full_name FROM acct_employees WHERE legal_business_id = ?`, [businessId]);
      const who = (v: number | null) => (v === null ? "—" : String(names.find((n) => Number(n.id) === v)?.full_name ?? v));
      const seatWords = (v: number | null) => { const s = seats.find((x) => x.id === v); return s ? `${s.code} ${s.title}` : "—"; };

      if (id === null) {
        const code = await nextCode(conn, { table: "acct_positions", column: "position_code", prefix: seatPrefix(unit.kind, unit.name), width: 2, where: "legal_business_id = ?", params: [businessId] });
        const [ins] = await conn.execute<ResultSetHeader>(
          `INSERT INTO acct_positions (unit_kind, division_id, branch_id, unit_name, title, reports_to_position_id, functional_to_position_id,
             functional_note, responsibility, staffing, holder_employee_id, acting_employee_id, acting_approved_by, acting_approved_on,
             legal_business_id, position_code, sort_order, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [...values, businessId, code, seats.length + 1, user.id]
        );
        await logChange(conn, businessId, ins.insertId, `New seat ${code} ${title} (${unit.name}), reports to ${seatWords(reportsTo)}, held by ${who(holder)}`, user.id);
        message = `Seat ${code} ${title} added.`;
      } else {
        const [old] = await conn.execute<Row[]>(`SELECT * FROM acct_positions WHERE id = ? AND legal_business_id = ?`, [id, businessId]);
        const o = old[0];
        const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
        const diffs: string[] = [];
        if (String(o.title) !== title) diffs.push(`title ${o.title} → ${title}`);
        if (String(o.unit_name) !== unit.name) diffs.push(`unit ${o.unit_name} → ${unit.name}`);
        if (n(o.reports_to_position_id) !== reportsTo) diffs.push(`reports to ${seatWords(n(o.reports_to_position_id))} → ${seatWords(reportsTo)}`);
        if (n(o.holder_employee_id) !== holder) diffs.push(`held by ${who(n(o.holder_employee_id))} → ${who(holder)}`);
        if (String(o.staffing) !== staffing) diffs.push(`status ${STAFFING_WORDS[o.staffing as Staffing] ?? o.staffing} → ${STAFFING_WORDS[staffing]}`);
        if (n(o.acting_employee_id) !== acting) diffs.push(`acting ${who(n(o.acting_employee_id))} → ${who(acting)}${acting ? ` (approved by ${actingBy} on ${actingOn})` : ""}`);
        if (n(o.functional_to_position_id) !== functionalTo || String(o.functional_note ?? "") !== String(functionalNote ?? "")) diffs.push("functional reporting changed");
        if (String(o.responsibility ?? "") !== String(responsibility ?? "")) diffs.push("responsibility and authority changed");
        await conn.execute(
          `UPDATE acct_positions SET unit_kind = ?, division_id = ?, branch_id = ?, unit_name = ?, title = ?, reports_to_position_id = ?,
             functional_to_position_id = ?, functional_note = ?, responsibility = ?, staffing = ?, holder_employee_id = ?, acting_employee_id = ?,
             acting_approved_by = ?, acting_approved_on = ? WHERE id = ? AND legal_business_id = ?`,
          [...values, id, businessId]
        );
        if (diffs.length) await logChange(conn, businessId, id, `${o.position_code}: ${diffs.join("; ")}`, user.id);
        message = diffs.length ? `Seat ${o.position_code} saved.` : "Nothing was changed.";
      }
      const moved = await syncManagers(conn, businessId);
      if (moved) message += ` Manager updated for ${moved} person${moved === 1 ? "" : "s"}: their requests now go there.`;
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      if (e instanceof Problem) go("error", e.message, back);
      throw e;
    }
  } finally {
    conn.release();
  }
  revalidatePath(PAGE);
  go("saved", `${message} Record the approval when the changes are agreed.`);
}

/** Close a seat no longer needed. Seats under it must be moved first. */
export async function closeSeatAction(form: FormData): Promise<void> {
  const user = await editor();
  const businessId = user.legal_business_id;
  const id = Number(form.get("id"));
  if (!Number.isSafeInteger(id) || id <= 0) go("error", "That seat was not found.");
  let message = "";
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    try {
      const seats = await loadSeats(conn, businessId);
      const seat = seats.find((s) => s.id === id);
      if (!seat) throw new Problem("That seat was not found (closed already?).");
      const under = seats.filter((s) => s.reportsTo === id);
      if (under.length) throw new Problem(`${under.length} seat${under.length === 1 ? " reports" : "s report"} to ${seat.code} (${under.map((u) => u.code).join(", ")}). Move ${under.length === 1 ? "it" : "them"} to another seat first.`);
      await conn.execute(`UPDATE acct_positions SET status = 'CLOSED' WHERE id = ? AND legal_business_id = ?`, [id, businessId]);
      await conn.execute(`UPDATE acct_positions SET functional_to_position_id = NULL WHERE functional_to_position_id = ? AND legal_business_id = ?`, [id, businessId]);
      await logChange(conn, businessId, id, `Seat ${seat.code} ${seat.title} closed`, user.id);
      await syncManagers(conn, businessId);
      await conn.commit();
      message = `Seat ${seat.code} closed.`;
    } catch (e) {
      await conn.rollback();
      if (e instanceof Problem) go("error", e.message);
      throw e;
    }
  } finally {
    conn.release();
  }
  revalidatePath(PAGE);
  go("saved", message);
}

/** Record the approval of the changes made since the last revision (who approved, when it takes effect). */
export async function approveRevisionAction(form: FormData): Promise<void> {
  const user = await editor();
  const businessId = user.legal_business_id;
  const text = (n: string) => String(form.get(n) ?? "").trim();
  const by = text("approved_by").slice(0, 150);
  const on = text("approved_on");
  const from = text("effective_from") || on;
  if (!by) go("error", "Type who approved these changes (for example the Proprietor's name).");
  if (!isDate(on) || on > todayInIndia()) go("error", "The approval date must be a real date, not in the future.");
  if (!isDate(from)) go("error", "Enter the date the changes take effect.");
  if (from < on) go("error", "Changes cannot take effect before they were approved.");
  let message = "";
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    try {
      await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
      const [open] = await conn.execute<Row[]>(
        `SELECT COUNT(*) AS n FROM acct_position_changes WHERE legal_business_id = ? AND revision_id IS NULL`, [businessId]);
      const count = Number(open[0].n);
      if (count === 0) throw new Problem("Nothing has changed since the last approved revision.");
      const [top] = await conn.execute<Row[]>(`SELECT COALESCE(MAX(revision_no), 0) AS n FROM acct_position_revisions WHERE legal_business_id = ?`, [businessId]);
      const no = Number(top[0].n) + 1;
      const summary = (text("summary") || `${count} change${count === 1 ? "" : "s"} to the reporting structure`).slice(0, 500);
      const [ins] = await conn.execute<ResultSetHeader>(
        `INSERT INTO acct_position_revisions (legal_business_id, revision_no, summary, approved_by_name, approved_on, effective_from, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [businessId, no, summary, by, on, from, user.id]
      );
      await conn.execute(`UPDATE acct_position_changes SET revision_id = ? WHERE legal_business_id = ? AND revision_id IS NULL`, [ins.insertId, businessId]);
      await conn.execute(
        `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
         VALUES (?, ?, 'REPORTING_REVISION_APPROVED', 'POSITION_REVISION', ?, ?)`,
        [businessId, user.id, ins.insertId, JSON.stringify({ revision: no, by, on, from, changes: count })]
      );
      await conn.commit();
      message = `Revision ${no} recorded: approved by ${by}, in effect from ${from}. Tell the people affected (the WhatsApp buttons below).`;
    } catch (e) {
      await conn.rollback();
      if (e instanceof Problem) go("error", e.message);
      throw e;
    }
  } finally {
    conn.release();
  }
  revalidatePath(PAGE);
  go("saved", message);
}

/**
 * Load the position register from the Excel sheet (the template). Seats are matched by their Position ID:
 * an ID already here is updated, a new ID is added, a row without an ID gets one made. Names are matched to
 * staff records; names not found are listed and the seat is left without a holder.
 */
export async function importRegisterAction(form: FormData): Promise<void> {
  const user = await editor();
  const businessId = user.legal_business_id;
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) go("error", "Choose the Excel file (.xlsx) with the position register.");
  if ((file as File).size > 5_000_000) go("error", "That file is too big (over 5 MB).");
  const ExcelJS = (await import("exceljs")).default;
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(Buffer.from(await (file as File).arrayBuffer()) as unknown as ArrayBuffer);
  } catch {
    go("error", "That file could not be read. Save it as an Excel workbook (.xlsx) and try again.");
  }
  const sheet = book.worksheets.find((w) => /position|register/i.test(w.name)) ?? book.worksheets[0];
  if (!sheet) go("error", "The file has no sheets.");
  const grid: unknown[][] = [];
  sheet!.eachRow({ includeEmpty: false }, (row) => {
    const vals = (row.values as unknown[]).slice(1).map((v) => {
      if (v && typeof v === "object") {
        const o = v as { text?: string; result?: unknown; richText?: Array<{ text: string }> };
        return o.richText ? o.richText.map((t) => t.text).join("") : o.text ?? o.result ?? "";
      }
      return v;
    });
    grid.push(vals);
  });
  const { rows, problems } = readRegisterSheet(grid);
  if (rows.length === 0) go("error", problems[0] ?? "No seats found in the sheet.");
  if (rows.length > 1000) go("error", "More than 1,000 seats in one sheet. Split it.");

  let message = "";
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    try {
      await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
      const [staff] = await conn.execute<Row[]>(`SELECT id, full_name FROM acct_employees WHERE legal_business_id = ? AND status <> 'LEFT'`, [businessId]);
      const people = staff.map((s) => ({ id: Number(s.id), name: String(s.full_name) }));
      const [divs] = await conn.execute<Row[]>(`SELECT id, name FROM acct_divisions WHERE legal_business_id = ?`, [businessId]);
      const [brs] = await conn.execute<Row[]>(`SELECT id, division_id, branch_name FROM acct_branches WHERE legal_business_id = ?`, [businessId]);
      const [existing] = await conn.execute<Row[]>(`SELECT id, position_code, status FROM acct_positions WHERE legal_business_id = ? FOR UPDATE`, [businessId]);
      const byCode = new Map(existing.map((e) => [String(e.position_code).toUpperCase(), Number(e.id)]));
      const norm = (s: string) => s.trim().toLowerCase();
      const notFound = new Set<string>();
      let added = 0;
      let updated = 0;
      const idOf = new Map<string, number>();
      for (const [i, r] of rows.entries()) {
        const unitName = r.unit || "Group";
        const div = divs.find((d) => norm(String(d.name)) === norm(unitName));
        const br = brs.find((b) => norm(String(b.branch_name)) === norm(unitName));
        const kind = norm(unitName) === "group" ? "GROUP" : div ? "DIVISION" : br ? "BRANCH" : "OTHER";
        const holder = r.holderName ? matchPerson(r.holderName, people) : null;
        if (r.holderName && holder === null) notFound.add(r.holderName);
        const acting = holder === null && r.actingName ? matchPerson(r.actingName, people) : null;
        if (r.actingName && holder === null && acting === null) notFound.add(r.actingName);
        // A name on the sheet that is not found leaves the seat empty, so "Confirmed" becomes "To confirm".
        const staffing: Staffing = holder !== null ? (r.staffing === "VACANT" ? "CONFIRMED" : r.staffing) : r.staffing === "CONFIRMED" ? "TO_CONFIRM" : r.staffing;
        const values: Array<string | number | null> = [kind, div ? Number(div.id) : br ? Number(br.division_id) : null, br ? Number(br.id) : null, unitName, r.title,
          r.functional || null, r.responsibility || null, staffing, holder, acting, acting !== null ? r.coverApproval || "As on the register sheet" : null, i + 1];
        const code = r.code || await nextCode(conn, { table: "acct_positions", column: "position_code", prefix: seatPrefix(kind, unitName), width: 2, where: "legal_business_id = ?", params: [businessId] });
        const have = byCode.get(code);
        // An empty name on the sheet keeps the person already chosen here (remove people on the screen, not by a blank cell).
        if (have && !r.holderName && !r.actingName) {
          const [cur] = await conn.execute<Row[]>(
            `SELECT holder_employee_id, acting_employee_id, acting_approved_by, staffing FROM acct_positions WHERE id = ?`, [have]);
          if (cur[0]?.holder_employee_id !== null || cur[0]?.acting_employee_id !== null) {
            values[7] = String(cur[0].staffing);
            values[8] = cur[0].holder_employee_id === null ? null : Number(cur[0].holder_employee_id);
            values[9] = cur[0].acting_employee_id === null ? null : Number(cur[0].acting_employee_id);
            values[10] = cur[0].acting_approved_by === null ? null : String(cur[0].acting_approved_by);
          }
        }
        if (have) {
          await conn.execute(
            `UPDATE acct_positions SET unit_kind = ?, division_id = ?, branch_id = ?, unit_name = ?, title = ?, functional_note = ?, responsibility = ?,
               staffing = ?, holder_employee_id = ?, acting_employee_id = ?, acting_approved_by = ?, sort_order = ?, status = 'ACTIVE'
             WHERE id = ? AND legal_business_id = ?`,
            [...values, have, businessId]
          );
          await logChange(conn, businessId, have, `${code} updated from the register sheet`, user.id);
          idOf.set(code, have);
          updated++;
        } else {
          const [ins] = await conn.execute<ResultSetHeader>(
            `INSERT INTO acct_positions (unit_kind, division_id, branch_id, unit_name, title, functional_note, responsibility, staffing,
               holder_employee_id, acting_employee_id, acting_approved_by, sort_order, legal_business_id, position_code, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [...values, businessId, code, user.id]
          );
          await logChange(conn, businessId, ins.insertId, `New seat ${code} ${r.title} from the register sheet`, user.id);
          byCode.set(code, ins.insertId);
          idOf.set(code, ins.insertId);
          added++;
        }
        r.code = code;
      }
      // Reporting lines once every seat exists; the functional line by the seat title written before the "•".
      const [titles] = await conn.execute<Row[]>(`SELECT id, title FROM acct_positions WHERE legal_business_id = ? AND status = 'ACTIVE'`, [businessId]);
      for (const r of rows) {
        const me = idOf.get(r.code)!;
        const parent = r.reportsToCode ? byCode.get(r.reportsToCode) ?? null : null;
        if (r.reportsToCode && parent === null) problems.push(`${r.code}: reports to ${r.reportsToCode}, which is not on the sheet; left at the top.`);
        const fTitle = r.functional.split(/[•|:-]/)[0]?.trim().toLowerCase();
        // Exact title first; else the one seat whose title starts with it ("Branch Accountant" → "Branch Accountant – Kapra").
        const tl = (t: Row) => String(t.title).trim().toLowerCase();
        let fMatch = fTitle ? titles.filter((t) => tl(t) === fTitle) : [];
        if (fTitle && fMatch.length === 0) fMatch = titles.filter((t) => tl(t).startsWith(fTitle));
        await conn.execute(
          `UPDATE acct_positions SET reports_to_position_id = ?, functional_to_position_id = ? WHERE id = ? AND legal_business_id = ?`,
          [parent, fMatch.length === 1 ? Number(fMatch[0].id) : null, me, businessId]
        );
      }
      const seats = await loadSeats(conn, businessId);
      const loop = seats.find((s) => makesLoop(seats, s.id, s.reportsTo));
      if (loop) throw new Problem(`The sheet has a loop in the reporting lines around ${loop.code}. Correct the "Reports to ID" column and load it again.`);
      const moved = await syncManagers(conn, businessId);
      await conn.commit();
      message = `Register loaded: ${added} seat${added === 1 ? "" : "s"} added, ${updated} updated.` +
        (notFound.size ? ` Names not found in Staff records (seat left empty): ${[...notFound].slice(0, 8).join(", ")}${notFound.size > 8 ? "…" : ""}.` : "") +
        (moved ? ` Manager updated for ${moved} person${moved === 1 ? "" : "s"}.` : "") +
        (problems.length ? ` Also: ${problems.slice(0, 4).join(" ")}` : "") + " Record the approval when agreed.";
    } catch (e) {
      await conn.rollback();
      if (e instanceof Problem) go("error", e.message);
      throw e;
    }
  } finally {
    conn.release();
  }
  revalidatePath(PAGE);
  go("saved", message);
}
