/**
 * Author: Ravi Shanker Vidapalapati
 * Created (23 Dec 2026, tracker 4.5): festival reorder rules, worked by hand.
 */
import test from "node:test";
import assert from "node:assert/strict";

import { festivalProblems, lastYearWindow, festivalSuggestions } from "../src/lib/festival-reorder.ts";

const TODAY = "2026-12-20";

test("festival dates are checked: name, real dates, order, length, near today", () => {
  assert.deepEqual(festivalProblems({ name: "Pongal", startsOn: "2027-01-13", endsOn: "2027-01-16" }, TODAY), []);
  assert.match(festivalProblems({ name: " ", startsOn: "2027-01-13", endsOn: "2027-01-16" }, TODAY).join(), /name/);
  assert.match(festivalProblems({ name: "X", startsOn: "2027-02-30", endsOn: "2027-03-01" }, TODAY).join(), /real/);
  assert.match(festivalProblems({ name: "X", startsOn: "2027-01-16", endsOn: "2027-01-13" }, TODAY).join(), /before/);
  assert.match(festivalProblems({ name: "X", startsOn: "2027-01-01", endsOn: "2027-03-15" }, TODAY).join(), /61 days/);
  assert.match(festivalProblems({ name: "X", startsOn: "2030-01-01", endsOn: "2030-01-02" }, TODAY).join(), /two years/);
});

test("last year's window: the same name 300–400 days earlier; otherwise the same dates a year back", () => {
  const diwali26 = { id: 2, name: "Diwali", startsOn: "2026-11-06", endsOn: "2026-11-10" };
  const all = [{ id: 1, name: "diwali ", startsOn: "2025-10-18", endsOn: "2025-10-22" }, diwali26, { id: 3, name: "Diwali", startsOn: "2024-10-30", endsOn: "2024-11-02" }];
  assert.deepEqual(lastYearWindow(diwali26, all), { startsOn: "2025-10-18", endsOn: "2025-10-22", fromList: true });
  assert.deepEqual(lastYearWindow({ id: 9, name: "Sale week", startsOn: "2028-02-29", endsOn: "2028-03-02" }, []),
    { startsOn: "2027-02-28", endsOn: "2027-03-02", fromList: false });
});

test("suggestions: pace now × days until + pace now × lift × festival days − stock, rounded up", () => {
  const [s] = festivalSuggestions([{ variantId: 1, name: "Silk saree", onHand: 10, soldLast30: 30, soldInFestival: 15, soldBeforeFestival: 30 }], 5, 10);
  // now 1/day; last year festival 3/day vs 1/day before → lift 3; need 1×10 + 3×5 = 25; order 15
  assert.equal(s.lift, 3);
  assert.equal(s.needed, 25);
  assert.equal(s.suggest, 15);
  assert.match(s.basis, /3 times/);
});

test("suggestions: no sale in the month before uses last year's festival pace; not selling now too", () => {
  const list = festivalSuggestions([
    { variantId: 1, name: "A", onHand: 0, soldLast30: 30, soldInFestival: 10, soldBeforeFestival: 0 },
    { variantId: 2, name: "B", onHand: 1, soldLast30: 0, soldInFestival: 10, soldBeforeFestival: 30 },
  ], 5, 0);
  const a = list.find((x) => x.variantId === 1), b = list.find((x) => x.variantId === 2);
  assert.equal(a.lift, null);
  assert.equal(a.suggest, 10); // 2/day × 5, nothing in stock
  assert.match(a.basis, /Did not sell in the month before/);
  assert.equal(b.suggest, 9); // 2/day × 5 − 1
  assert.match(b.basis, /Not selling now/);
});

test("suggestions: nothing when last year's festival sold none, or stock covers it; negative stock counts as none", () => {
  assert.deepEqual(festivalSuggestions([{ variantId: 1, name: "A", onHand: 0, soldLast30: 30, soldInFestival: 0, soldBeforeFestival: 0 }], 5, 3), []);
  assert.deepEqual(festivalSuggestions([{ variantId: 1, name: "A", onHand: 100, soldLast30: 30, soldInFestival: 10, soldBeforeFestival: 30 }], 5, 3), []);
  const [s] = festivalSuggestions([{ variantId: 1, name: "A", onHand: -4, soldLast30: 30, soldInFestival: 5, soldBeforeFestival: 30 }], 5, 0);
  assert.equal(s.suggest, 5);
});
