import "server-only";

import type { Pool, PoolConnection } from "mysql2/promise";

import { loadCashMovements, previousClosing } from "@/lib/cash-closing";

/** The next calendar day of an ISO date. */
function dayAfter(iso: string): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
}

/**
 * The cash a drawer should hold on a day, as the closing screen works it out: the last count on or before that
 * day plus cash in, minus cash out since. Null when the drawer was never counted (nothing to check against).
 */
/*
 * Author: Ravi Shanker Vidapalapati
 * Change (16 Dec 2026, tracker 1.70): also takes a connection, so the deposit save reads it under the company lock.
 */
export async function cashInDrawer(db: Pool | PoolConnection, businessId: number, accountId: number, date: string): Promise<bigint | null> {
  const prev = await previousClosing(db, businessId, accountId, dayAfter(date));
  if (!prev) return null;
  const lines = await loadCashMovements(db, businessId, accountId, prev.date, date, prev.since);
  return lines.reduce((s, l) => s + (l.direction === "IN" ? l.amount : -l.amount), prev.counted);
}
