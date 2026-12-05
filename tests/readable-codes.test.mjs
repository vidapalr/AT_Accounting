import test from "node:test";
import assert from "node:assert/strict";

const R = await import("../src/lib/readable-codes.ts");

test("paper numbers: company_division_branch_MMYY_serial with _P and _R", () => {
  const base = R.paperBase("ABG", "AT", "MR", "2026-12-04");
  assert.equal(base, "ABG_AT_MR_1226");
  assert.equal(R.paperNumber(base, 9, "SALE"), "ABG_AT_MR_1226_0009");
  assert.equal(R.paperNumber(base, 12, "PURCHASE"), "ABG_AT_MR_1226_0012_P");
  assert.equal(R.paperNumber(base, 3, "SALE_RETURN"), "ABG_AT_MR_1226_0003_R");
  assert.equal(R.monthCode("2027-01-31"), "0127");
  const re = new RegExp(R.paperPattern(base, "PURCHASE"));
  assert.ok(re.test("ABG_AT_MR_1226_0012_P"));
  assert.ok(!re.test("ABG_AT_MR_1226_0012"));
  assert.ok(new RegExp(R.paperPattern(base, "SALE")).test("ABG_AT_MR_1226_0009"));
  assert.ok(!new RegExp(R.paperPattern(base, "SALE")).test("ABG_AT_MR_1226_0009_R"));
});

test("readable SKUs from name, size, colour and supplier", () => {
  assert.equal(R.skuBase({ name: "Kurta", size: "M", colour: "Red", supplier: R.supplierPart("Srujana Boutique", null) }), "KURTA-M-RED-SR");
  assert.equal(R.skuBase({ name: "Silk saree", colour: "Green", supplier: R.supplierPart("Arbaz Textile", "") }), "SILKSAR-GRN-AR");
  assert.equal(R.skuBase({ name: "Shoe", size: "8", colour: "Black" }), "SHOE-8-BLK");
  assert.equal(R.skuBase({ name: "Cotton kurta set", size: "Free size", colour: "Sky blue" }), "COTTKURSET-FREE-SKY");
  assert.equal(R.supplierPart("Sri Lakshmi", "slx"), "SLX");
  assert.equal(R.freeSku("KURTA-M-RED-SR", ["kurta-m-red-sr", "KURTA-M-RED-SR-2"]), "KURTA-M-RED-SR-3");
  assert.equal(R.freeSku("SHOE-8-BLK", []), "SHOE-8-BLK");
  assert.equal(R.namePart("  "), "ITEM");
  assert.equal(R.namePart("Grid Test Sandal Two"), "GRIDTESSANTW");
  assert.notEqual(R.namePart("Grid Test Sandal"), R.namePart("Grid Test Sandal Two"));
});

test("branch letters come from the name, oldest branch keeps its letters", async () => {
  const { branchLetters, divisionBranchLetters, freeCashCode } = await import("../src/lib/readable-codes.ts");
  assert.equal(branchLetters("Srujana boutique"), "SB");
  assert.equal(branchLetters("Iland Villa, Prasanth Nagar, Kapra"), "IV");
  assert.equal(branchLetters("Kapra"), "KA");
  assert.equal(branchLetters("Sri Balaji", ["SB"]), "SR"); // first two letters when the initials are taken
  assert.equal(branchLetters("", []), "BR");
  const m = divisionBranchLetters([{ id: 2, name: "Srujana Boutique" }, { id: 1, name: "Sai Baba" }]);
  assert.equal(m.get(1), "SB");
  assert.notEqual(m.get(2), "SB");
  const saved = divisionBranchLetters([{ id: 1, name: "Sai Baba" }, { id: 2, name: "Srujana Boutique", saved: "SB" }]);
  assert.equal(saved.get(2), "SB");
  assert.notEqual(saved.get(1), "SB");
  assert.equal(freeCashCode(["1001", "1511"]), "1002");
  assert.equal(freeCashCode([]), "1001");
});

test("division letters: first two letters as before, never shared, saved letters win", async () => {
  const { companyDivisionLetters } = await import("../src/lib/readable-codes.ts");
  const m = companyDivisionLetters([{ id: 1, name: "Abhiram Textiles", saved: "AT" }, { id: 2, name: "Abhiram Tailors" }, { id: 3, name: "Medicals" }]);
  assert.equal(m.get(1), "AT");
  assert.equal(m.get(2), "AB"); // first two letters, free
  assert.equal(m.get(3), "ME");
  const clash = companyDivisionLetters([{ id: 1, name: "Abhiram Textiles" }, { id: 2, name: "Abhiram Medicals" }]);
  assert.equal(clash.get(1), "AB");
  assert.equal(clash.get(2), "AM"); // AB taken: the name's initials
});
