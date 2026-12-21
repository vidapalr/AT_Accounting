// Author: Ravi Shanker Vidapalapati
// Created (21 Dec 2026, tracker 1.77): the rules of the Plans and ideas notebook (plans-notebook.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { filterNotes, isNoteKind, isNoteStage, isOpenStage, lookBack, overdue } from "../src/lib/plans-notebook.ts";

const note = (id, notedOn, extra = {}) => ({ id, notedOn, title: `Idea ${id}`, body: null, kind: "BUSINESS", stage: "IDEA", targetDate: null, thoughts: [], ...extra });

test("look back: about a month, three months and a year ago; nothing shown for an empty window", () => {
  const notes = [note(1, "2026-11-21"), note(2, "2026-09-21"), note(3, "2025-12-21"), note(4, "2026-12-14"), note(5, "2026-06-01")];
  const back = lookBack(notes, "2026-12-21");
  assert.deepEqual(back.map((g) => [g.key, g.notes.map((n) => n.id)]), [["month", [1]], ["quarter", [2]], ["year", [3]]]);
  assert.deepEqual(lookBack([], "2026-12-21"), []);
});

test("search finds words in the title, details and added thoughts; filters by kind and stage; 'still open' leaves out done and dropped", () => {
  const notes = [
    note(1, "2026-12-01", { title: "Third branch", body: "Kukatpally road" }),
    note(2, "2026-12-02", { kind: "INVESTMENT", stage: "DONE", thoughts: ["Gold at 7,200 a gram"] }),
    note(3, "2026-12-03", { kind: "PERSONAL", stage: "DROPPED" }),
  ];
  assert.deepEqual(filterNotes(notes, { words: "kukatpally" }).map((n) => n.id), [1]);
  assert.deepEqual(filterNotes(notes, { words: "GOLD" }).map((n) => n.id), [2]);
  assert.deepEqual(filterNotes(notes, { kind: "PERSONAL" }).map((n) => n.id), [3]);
  assert.deepEqual(filterNotes(notes, { stage: "OPEN" }).map((n) => n.id), [1]);
  assert.equal(filterNotes(notes, {}).length, 3);
});

test("a passed target date is flagged only while the idea is still open", () => {
  assert.equal(overdue({ stage: "PLANNED", targetDate: "2026-12-01" }, "2026-12-21"), true);
  assert.equal(overdue({ stage: "DONE", targetDate: "2026-12-01" }, "2026-12-21"), false);
  assert.equal(overdue({ stage: "IDEA", targetDate: null }, "2026-12-21"), false);
  assert.equal(overdue({ stage: "DOING", targetDate: "2026-12-21" }, "2026-12-21"), false, "the target day itself is not late");
});

test("kinds and stages are checked; unknown words are refused", () => {
  assert.equal(isNoteKind("BUSINESS"), true);
  assert.equal(isNoteKind("toString"), false, "not fooled by built-in names");
  assert.equal(isNoteStage("DROPPED"), true);
  assert.equal(isNoteStage("idea"), false);
  assert.equal(isOpenStage("DOING"), true);
});
