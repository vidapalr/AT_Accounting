/**
 * Author: Ravi Shanker Vidapalapati
 * Created (23 Dec 2026, tracker 4.7): reads what the forecasts need. Sales come from the same posted-ledger daily
 * series as the Dashboard and Reports (one set of figures); money held from the same cash and bank positions as the
 * Dashboard; stock from stock movements. Days before the first posted entry are left out (no history is not zero
 * sales). A failed read stops the page rather than show a forecast built on missing data.
 */
import "server-only";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { getAccountPositions, getDailySeries } from "@/lib/reports/report-data";
import { toPaise } from "@/lib/reports/money";
import { scopeSql, type ScopedUser } from "@/lib/scope";
import { addDays, itemsCover, moneyRunway, salesForecast, type DayValue } from "@/lib/forecast";

type Row = RowDataPacket & Record<string, string | number | null>;

/*
 * Change (1 Jan 2027, review D35-04), Ravi Shanker Vidapalapati. Before: sales and the money pace included today (a
 * day not yet over), stock on hand summed every movement (a future-dated one too), and units sold had no upper date.
 * Now: one cut-off for all of them. Sales history, the money pace and units sold run to yesterday (the last complete
 * day); stock on hand counts movements up to today; nothing dated after today counts anywhere.
 */
export async function loadForecasts(user: ScopedUser & { legal_business_id: number }, today: string) {
  const b = user.legal_business_id;
  const lastDay = addDays(today, -1);
  const [first] = await db.execute<Row[]>(
    `SELECT DATE_FORMAT(MIN(entry_date), '%Y-%m-%d') AS d FROM acct_journal_entries WHERE legal_business_id = ? AND status = 'POSTED'`,
    [b]
  );
  const firstDay = first[0]?.d ? String(first[0].d) : null;

  // Sales: 8 weeks for the forecast + 28 days of backtest + 8 weeks before those.
  const series = firstDay && firstDay <= lastDay ? await getDailySeries(db, b, addDays(lastDay, -139), lastDay) : [];
  const sales: DayValue[] = series.filter((p) => firstDay !== null && p.date >= firstDay && p.date <= lastDay).map((p) => ({ date: p.date, value: p.sales }));

  // Money: the business's own banks and drawers (investor banks are investor money, as on the Dashboard).
  const positions = await getAccountPositions(db, b, today);
  const held = [...positions.banks, ...positions.cash].reduce((s, a) => s + a.balance, 0n);
  const [glRows] = await db.execute<Row[]>(
    `SELECT gl_account_id AS id FROM acct_bank_accounts WHERE legal_business_id = ? AND status = 'ACTIVE' AND ownership_type = 'BUSINESS' AND gl_account_id IS NOT NULL
     UNION SELECT gl_account_id FROM acct_cash_accounts WHERE legal_business_id = ? AND status = 'ACTIVE' AND gl_account_id IS NOT NULL`,
    [b, b]
  );
  const gl = glRows.map((r) => Number(r.id));
  let changes: DayValue[] = [];
  if (gl.length) {
    // Opening balances are not money coming in or going out, so they are left out of the pace.
    const [rows] = await db.execute<Row[]>(
      `SELECT DATE_FORMAT(j.entry_date, '%Y-%m-%d') AS d, SUM(l.debit) - SUM(l.credit) AS v
         FROM acct_journal_lines l
         JOIN acct_journal_entries j ON j.id = l.journal_entry_id AND j.legal_business_id = l.legal_business_id
        WHERE l.legal_business_id = ? AND j.status = 'POSTED' AND j.source_type <> 'OPENING_BALANCE'
          AND j.entry_date BETWEEN ? AND ? AND l.account_id IN (${gl.map(() => "?").join(",")})
        GROUP BY d`,
      [b, addDays(lastDay, -89), lastDay, ...gl]
    );
    changes = rows.map((r) => ({ date: String(r.d), value: toPaise(r.v) }));
  }
  const historyDays = firstDay && firstDay <= lastDay ? Math.min(90, Math.round((Date.parse(lastDay) - Date.parse(firstDay)) / 86400000) + 1) : 0;

  // Items: on hand in the person's own places, and net units sold (sales less returns) in the last 30 days.
  const places = scopeSql(user, "w.division_id", "w.branch_id");
  const [itemRows] = await db.execute<Row[]>(
    `SELECT v.id, CONCAT_WS(' · ', p.product_name, v.size_label, v.color_name) AS name, v.sku,
            SUM(CASE WHEN m.movement_date <= ? THEN m.quantity_change ELSE 0 END) AS on_hand,
            -SUM(CASE WHEN m.movement_type IN ('SALE','SALES_RETURN') AND m.movement_date BETWEEN ? AND ? THEN m.quantity_change ELSE 0 END) AS sold
       FROM acct_stock_movements m
       JOIN acct_inventory_locations w ON w.id = m.location_id AND w.legal_business_id = m.legal_business_id
                                      AND w.location_code NOT LIKE 'WITH-CUST-%'
       JOIN acct_product_variants v ON v.id = m.variant_id AND v.legal_business_id = m.legal_business_id AND v.status = 'ACTIVE'
       JOIN acct_products p ON p.id = v.product_id AND p.legal_business_id = v.legal_business_id
      WHERE m.legal_business_id = ?${places.sql}
      GROUP BY v.id, name, v.sku
     HAVING sold > 0`,
    [today, addDays(lastDay, -29), lastDay, b, ...places.params]
  );
  const items = itemsCover(itemRows.map((r) => ({
    variantId: Number(r.id), name: `${r.name}${r.sku ? ` (${r.sku})` : ""}`, onHand: Number(r.on_hand), soldLast30: Number(r.sold),
  })));

  return {
    firstDay,
    lastDay,
    sales: salesForecast(sales, lastDay),
    money: moneyRunway(held, changes, lastDay, historyDays),
    runningOut: items.filter((i) => i.daysLeft !== null && i.daysLeft <= 30),
    sellingItems: items.length,
  };
}
