import { test } from "node:test";
import assert from "node:assert/strict";
import { parseList, sortSizes, gridsOf, cellsToBuy, MAX_GRID_CELLS } from "../src/lib/size-grid.ts";

test("lists of sizes and colours", () => {
  assert.deepEqual(parseList("6, 7, 8"), ["6", "7", "8"]);
  assert.deepEqual(parseList("6 7 8 9"), ["6", "7", "8", "9"]);
  assert.deepEqual(parseList("Black / Brown, black"), ["Black", "Brown"]);
  assert.deepEqual(parseList("Dark Blue, Tan"), ["Dark Blue", "Tan"]);
  assert.deepEqual(parseList(""), []);
});

test("sizes sort the way people expect", () => {
  assert.deepEqual(sortSizes(["10", "6", "7.5", "7", "UK 9"]), ["6", "7", "7.5", "UK 9", "10"]);
  assert.deepEqual(sortSizes(["XL", "S", "M", "FREE", "L"]), ["S", "M", "L", "XL", "FREE"]);
  assert.deepEqual(sortSizes(["8", "M", "Kids"]), ["8", "M", "Kids"]);
});

test("one grid per product", () => {
  const items = [
    { id: 1, product: "Runner", size: "7", colour: "Black" },
    { id: 2, product: "Runner", size: "6", colour: "Black" },
    { id: 3, product: "Runner", size: "7", colour: "Brown" },
    { id: 4, product: "Sandal", size: null, colour: null },
  ];
  const [runner, sandal] = gridsOf(items);
  assert.deepEqual(runner.sizes, ["6", "7"]);
  assert.deepEqual(runner.colours, ["Black", "Brown"]);
  assert.equal(runner.cell("Brown", "7")?.id, 3);
  assert.equal(runner.cell("Brown", "6"), undefined);
  assert.equal(runner.cell("black", "6")?.id, 2);
  assert.deepEqual([sandal.sizes, sandal.colours], [["-"], ["-"]]);
});

test("cells to buy", () => {
  const r = cellsToBuy(["6", "7"], ["Black", "Brown"], { "Black|6": "2", "Black|7": "", "Brown|7": "3", "Brown|6": "0" });
  assert.deepEqual(r, { ok: true, cells: [{ size: "6", colour: "Black", qty: 2 }, { size: "7", colour: "Brown", qty: 3 }] });
  assert.deepEqual(cellsToBuy(["6"], [], { "|6": "4" }), { ok: true, cells: [{ size: "6", colour: "", qty: 4 }] });
  assert.equal(cellsToBuy(["6"], ["Black"], { "Black|6": "two" }).ok, false);
  assert.equal(cellsToBuy(["6"], ["Black"], {}).ok, false);
  assert.equal(cellsToBuy([], ["Black"], {}).ok, false);
  const many = Array.from({ length: 11 }, (_, i) => String(i + 1));
  assert.equal(cellsToBuy(many, ["a", "b", "c", "d", "e", "f"], { "a|1": "1" }).ok, 66 <= MAX_GRID_CELLS);
});
