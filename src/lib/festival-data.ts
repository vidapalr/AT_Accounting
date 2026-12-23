/**
 * Author: Ravi Shanker Vidapalapati
 * Created (23 Dec 2026, tracker 4.5): the owner's festival list and the festival reorder suggestions for the Running
 * low page. Saving and removing run under the company lock, so a double press or two people at once give one row;
 * each change has its history. Before file 154 the list reads as "not set up" (said on the page), never as empty.
 */
import "server-only";
import type { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";

import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { isMissingTable } from "@/lib/db-errors";
import { scopeSql, type ScopedUser } from "@/lib/scope";
import { addDays, daysBetween, festivalProblems, festivalSuggestions, lastYearWindow, type Festival, type Suggestion } from "@/lib/festival-reorder";

type Row = RowDataPacket & Record<string, string | number | null>;
type Conn = Pick<Pool | PoolConnection, "execute">;

/** Every active festival, oldest first; null when file 154 has not been run. */
export async function loadFestivals(conn: Conn, businessId: number): Promise<Festival[] | null> {
  try {
    const [rows] = await conn.execute<Row[]>(
      `SELECT id, festival_name, DATE_FORMAT(starts_on, '%Y-%m-%d') AS s, DATE_FORMAT(ends_on, '%Y-%m-%d') AS e
         FROM acct_festivals WHERE legal_business_id = ? AND status = 'ACTIVE' ORDER BY starts_on, id`, [businessId]);
    return rows.map((r) => ({ id: Number(r.id), name: String(r.festival_name), startsOn: String(r.s), endsOn: String(r.e) }));
  } catch (e) {
    if (isMissingTable(e)) return null;
    throw e;
  }
}

export type FestivalResult = { ok: true; id: number } | { ok: false; error: string };

export async function saveFestival(pool: Pool, businessId: number, userId: number, f: { name: string; startsOn: string; endsOn: string }, today: string): Promise<FestivalResult> {
  const problems = festivalProblems(f, today);
  if (problems.length) return { ok: false, error: problems.join(" ") };
  const name = f.name.trim().replace(/\s+/g, " ");
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    const [same] = await conn.execute<Row[]>(
      `SELECT id FROM acct_festivals WHERE legal_business_id = ? AND status = 'ACTIVE' AND LOWER(festival_name) = LOWER(?)
          AND starts_on <= ? AND ends_on >= ?`, [businessId, name, f.endsOn, f.startsOn]);
    if (same.length) { await conn.rollback(); return { ok: false, error: `${name} is already in the list for those dates.` }; }
    const [r] = await conn.execute<import("mysql2").ResultSetHeader>(
      `INSERT INTO acct_festivals (legal_business_id, festival_name, starts_on, ends_on, created_by) VALUES (?, ?, ?, ?, ?)`,
      [businessId, name, f.startsOn, f.endsOn, userId]);
    await audit(conn, { businessId, userId, action: "FESTIVAL_ADDED", subject: "FESTIVAL", subjectId: r.insertId, details: { name, startsOn: f.startsOn, endsOn: f.endsOn } });
    await conn.commit();
    return { ok: true, id: r.insertId };
  } catch (e) {
    await conn.rollback().catch(() => undefined);
    if (isMissingTable(e)) return { ok: false, error: "Festival dates need the database file 154. Run it, then try again." };
    throw e;
  } finally {
    conn.release();
  }
}

export async function removeFestival(pool: Pool, businessId: number, userId: number, id: number): Promise<FestivalResult> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    const [rows] = await conn.execute<Row[]>(
      `SELECT festival_name, DATE_FORMAT(starts_on, '%Y-%m-%d') AS s, status FROM acct_festivals WHERE id = ? AND legal_business_id = ?`, [id, businessId]);
    if (!rows.length) { await conn.rollback(); return { ok: false, error: "That festival was not found." }; }
    if (rows[0].status !== "ACTIVE") { await conn.rollback(); return { ok: true, id }; } // already removed: nothing to do
    await conn.execute(`UPDATE acct_festivals SET status = 'REMOVED', removed_by = ?, removed_at = NOW() WHERE id = ? AND legal_business_id = ?`, [userId, id, businessId]);
    await audit(conn, { businessId, userId, action: "FESTIVAL_REMOVED", subject: "FESTIVAL", subjectId: id, details: { name: rows[0].festival_name, startsOn: rows[0].s } });
    await conn.commit();
    return { ok: true, id };
  } catch (e) {
    await conn.rollback().catch(() => undefined);
    throw e;
  } finally {
    conn.release();
  }
}

export type FestivalPlan = {
  festival: Festival; daysUntil: number; days: number;
  lastYear: { startsOn: string; endsOn: string; fromList: boolean };
  suggestions: Suggestion[];
};

/** Suggestions for each festival starting within the next 45 days (or on now), in the person's own places. */
export async function loadFestivalPlans(user: ScopedUser & { legal_business_id: number }, today: string): Promise<{ festivals: Festival[] | null; plans: FestivalPlan[] }> {
  const b = user.legal_business_id;
  const festivals = await loadFestivals(db, b);
  if (!festivals) return { festivals: null, plans: [] };
  const coming = festivals.filter((f) => f.endsOn >= today && f.startsOn <= addDays(today, 45));
  const places = scopeSql(user, "w.division_id", "w.branch_id");
  const plans: FestivalPlan[] = [];
  for (const f of coming) {
    const last = lastYearWindow(f, festivals);
    const start = f.startsOn > today ? f.startsOn : today; // a festival already on: plan for the days left
    const days = daysBetween(start, f.endsOn) + 1;
    const lastDays = daysBetween(last.startsOn, last.endsOn) + 1;
    const [rows] = await db.execute<Row[]>(
      `SELECT v.id, CONCAT_WS(' · ', p.product_name, v.size_label, v.color_name) AS name, v.sku,
              SUM(m.quantity_change) AS on_hand,
              -SUM(CASE WHEN m.movement_type IN ('SALE','SALES_RETURN') AND m.movement_date > ? AND m.movement_date <= ? THEN m.quantity_change ELSE 0 END) AS now30,
              -SUM(CASE WHEN m.movement_type IN ('SALE','SALES_RETURN') AND m.movement_date BETWEEN ? AND ? THEN m.quantity_change ELSE 0 END) AS fest,
              -SUM(CASE WHEN m.movement_type IN ('SALE','SALES_RETURN') AND m.movement_date BETWEEN ? AND ? THEN m.quantity_change ELSE 0 END) AS before30
         FROM acct_stock_movements m
         JOIN acct_inventory_locations w ON w.id = m.location_id AND w.legal_business_id = m.legal_business_id
                                        AND w.location_code NOT LIKE 'WITH-CUST-%'
         JOIN acct_product_variants v ON v.id = m.variant_id AND v.legal_business_id = m.legal_business_id AND v.status = 'ACTIVE'
         JOIN acct_products p ON p.id = v.product_id AND p.legal_business_id = v.legal_business_id
        WHERE m.legal_business_id = ?${places.sql}
        GROUP BY v.id, name, v.sku
       HAVING fest > 0`,
      [addDays(today, -30), today, last.startsOn, last.endsOn, addDays(last.startsOn, -30), addDays(last.startsOn, -1), b, ...places.params]
    );
    // Last year's festival may have had a different length; its pace is per day of that window.
    const items = rows.map((r) => ({
      variantId: Number(r.id), name: `${r.name}${r.sku ? ` (${r.sku})` : ""}`, onHand: Number(r.on_hand),
      soldLast30: Number(r.now30), soldInFestival: (Number(r.fest) * days) / lastDays, soldBeforeFestival: Number(r.before30),
    }));
    plans.push({ festival: f, daysUntil: Math.max(0, daysBetween(today, f.startsOn)), days, lastYear: last,
      suggestions: festivalSuggestions(items, days, Math.max(0, daysBetween(today, f.startsOn))) });
  }
  return { festivals, plans };
}
