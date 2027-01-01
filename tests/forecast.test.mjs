/**
 * Author: Ravi Shanker Vidapalapati
 * Created (23 Dec 2026, tracker 4.7): the forecast rules, with figures worked by hand.
 */
import test from "node:test";
import assert from "node:assert/strict";

import { addDays, weekdayForecast, baselineDaily, errorPercent, salesForecast, moneyRunway, itemsCover } from "../src/lib/forecast.ts";

// 2026-12-20 is a Sunday.
const days = (from, n, value) => Array.from({ length: n }, (_, i) => ({ date: addDays(from, i), value: value(addDays(from, i), i) }));
const isSunday = (d) => new Date(`${d}T00:00:00Z`).getUTCDay() === 0;

test("weekday pattern: Sundays forecast like Sundays", () => {
  const hist = days("2026-10-01", 81, (d) => (isSunday(d) ? 5000n : 1000n)); // up to 2026-12-20
  const f = weekdayForecast(hist, "2026-12-21", 14);
  assert.equal(f.length, 14);
  for (const p of f) assert.equal(p.value, isSunday(p.date) ? 5000n : 1000n, p.date);
});

test("weekday pattern: fewer than 4 weeks of a weekday is not enough (null, not zero)", () => {
  const hist = days("2026-11-30", 21, () => 1000n); // 3 weeks
  assert.ok(weekdayForecast(hist, "2026-12-21", 7).every((p) => p.value === null));
});

test("baseline: average of 28 days, null with fewer", () => {
  const hist = days("2026-11-23", 28, (_, i) => BigInt(i + 1) * 100n); // 100..2800, sum 40600
  assert.equal(baselineDaily(hist, "2026-12-21"), 40600n / 28n);
  assert.equal(baselineDaily(hist.slice(1), "2026-12-21"), null);
});

test("error percent: total gap over total actual; nothing sold or a missing day gives null", () => {
  assert.equal(errorPercent([100n, 100n], [90n, 120n]), 15);
  assert.equal(errorPercent([0n, 0n], [10n, 10n]), null);
  assert.equal(errorPercent([100n], [null]), null);
});

test("sales forecast: 30 days, baseline and backtest; a steady weekly pattern beats the flat baseline", () => {
  const hist = days("2026-08-06", 137, (d) => (isSunday(d) ? 7000n : 1000n)); // to 2026-12-20
  const f = salesForecast(hist, "2026-12-20");
  // 30 days from 21 Dec: Sundays 27 Dec, 3, 10, 17 Jan = 4 Sundays
  assert.equal(f.next30, 4n * 7000n + 26n * 1000n);
  assert.equal(f.baseline30, (4n * 7000n + 24n * 1000n) / 28n * 30n);
  assert.equal(f.accuracy.method, 0);
  assert.ok(f.accuracy.baseline > 0);
});

test("money: falling money gives days left; growing has no end; under 14 days of books says not enough", () => {
  const today = "2026-12-20";
  const falling = days(addDays(today, -89), 90, () => -1000n);
  // Changed 1 Jan 2027 (D35-04): a state in place of "growing", and the last day the pace runs to.
  assert.deepEqual(moneyRunway(45000n, falling, today, 90), { held: 45000n, averageDailyChange: -1000n, days: 45, state: "FALLING", daysOfHistory: 90, lastDay: today });
  const r = moneyRunway(45000n, days(addDays(today, -89), 90, () => 500n), today, 90);
  assert.equal(r.state, "GROWING");
  assert.equal(r.days, null);
  assert.equal(moneyRunway(45000n, falling, today, 10).averageDailyChange, null);
  // 30 days of books: the pace is over those 30, not diluted over 90
  const young = days(addDays(today, -29), 30, () => -300n);
  assert.equal(moneyRunway(9000n, young, today, 30).days, 30);
  // nothing held while money falls: 0 days
  assert.equal(moneyRunway(0n, falling, today, 90).days, 0);
});

test("items: days left from 30 days' sales; not selling has no end; soonest first", () => {
  const list = itemsCover([
    { variantId: 1, name: "B shirt", onHand: 30, soldLast30: 30 }, // 1/day -> 30
    { variantId: 2, name: "A saree", onHand: 5, soldLast30: 60 }, // 2/day -> 2
    { variantId: 3, name: "C still", onHand: 9, soldLast30: 0 },
    { variantId: 4, name: "D gone", onHand: -1, soldLast30: 3 }, // negative stock shows as none left
  ]);
  assert.deepEqual(list.map((i) => [i.variantId, i.daysLeft]), [[4, 0], [2, 2], [1, 30], [3, null]]);
  assert.equal(list[1].perDay, 2);
});

// Author: Ravi Shanker Vidapalapati
// Created (1 Jan 2027, review D35-04): zero money and zero change is steady, never "growing"; nothing dated after the
// last complete day counts in the pace; a pace that rounds to zero is steady.
test("D35-04: no change is steady (not growing), with or without money; the pace stops at the last complete day", () => {
  const lastDay = "2026-12-31";
  const none = moneyRunway(0n, [], lastDay, 90);
  assert.equal(none.state, "STEADY", "no money and no movement");
  assert.equal(none.averageDailyChange, 0n);
  assert.equal(none.days, null);
  assert.equal(moneyRunway(5000n, days(addDays(lastDay, -89), 90, (_, i) => (i % 2 ? 700n : -700n)), lastDay, 90).state, "STEADY", "in and out the same");
  // A large sale dated today (after the last complete day) does not make a falling business "growing".
  const falling = days(addDays(lastDay, -89), 90, () => -1000n);
  const withToday = [...falling, { date: addDays(lastDay, 1), value: 10000000n }];
  const r = moneyRunway(45000n, withToday, lastDay, 90);
  assert.equal(r.state, "FALLING");
  assert.equal(r.days, 45);
  assert.equal(moneyRunway(-10n, falling, lastDay, 90).days, 0, "overdrawn and falling: 0 days");
  assert.equal(moneyRunway(45000n, days(addDays(lastDay, -89), 90, (_, i) => (i === 0 ? -89n : 0n)), lastDay, 90).state, "STEADY", "under a paisa a day rounds to steady");
});

test("D35-04: the sales forecast starts the day after the last complete day and tests on complete days only", () => {
  const lastDay = "2026-12-31";
  const hist = days(addDays(lastDay, -139), 140, () => 1000n);
  const f = salesForecast([...hist, { date: "2027-01-01", value: 999999n }], lastDay);
  assert.equal(f.daily[0].date, "2027-01-01", "the forecast starts today");
  assert.equal(f.next30, 30000n, "today's part-day sale is not history");
  assert.equal(f.accuracy.method, 0);
});
