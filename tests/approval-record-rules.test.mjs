// Author: Ravi Shanker Vidapalapati
// Created (15 Dec 2026, tracker 1.60, review 09 D9-01): the rule for accepting the record an approval was posted as.
import test from "node:test";
import assert from "node:assert/strict";
import { recordProblem, decimalToPaise, identityProblem } from "../src/lib/approval-record-rules.ts";

const expect = { kind: "EXPENSE", businessId: 7, amountPaise: 1_000_000n };
const good = { type: "EXPENSE", id: 42, no: "EXP-42", businessId: 7, amountPaise: 1_000_000n, rows: 1, voidRows: 0 };

test("money text to paise is exact", () => {
  assert.equal(decimalToPaise("10000.00"), 1_000_000n);
  assert.equal(decimalToPaise("0.5"), 50n);
  assert.equal(decimalToPaise("700"), 70_000n);
  assert.equal(decimalToPaise("1.234"), null);
  assert.equal(decimalToPaise("abc"), null);
});

test("a matching record is accepted", () => {
  assert.equal(recordProblem(expect, good), null);
  assert.equal(recordProblem({ ...expect, kind: "SHOP_SPENDING" }, good), null, "shop spending is saved as an expense");
});

test("missing, wrong kind, other company, void, part void or other amount are each refused with a reason", () => {
  assert.match(recordProblem(expect, null), /could not be found/);
  assert.match(recordProblem(expect, { ...good, rows: 0 }), /not in this company's books/);
  assert.match(recordProblem(expect, { ...good, type: "PURCHASE" }), /purchase instead of expense/);
  assert.match(recordProblem(expect, { ...good, businessId: 8 }), /another company/);
  assert.match(recordProblem(expect, { ...good, voidRows: 1 }), /cancelled \(void\)/);
  assert.match(recordProblem({ ...expect, kind: "SUPPLIER_PAYMENT" }, { ...good, type: "SUPPLIER_PAYMENT", rows: 3, voidRows: 1 }), /Part of the saved record/);
  assert.match(recordProblem(expect, { ...good, amountPaise: 999_999n }), /different amount/);
  assert.match(recordProblem({ ...expect, kind: "STAFF_ADVANCE" }, good), /cannot be matched/);
});

test("a zero-rupee record is not accepted for a non-zero approval", () => {
  assert.match(recordProblem(expect, { ...good, amountPaise: 0n }), /different amount/);
});

// Tracker 1.60 (review D10-03): the same amount is not enough; it must be the approved payment or expense.
test("identity: supplier, date and hand-chosen bills must be the approved ones", () => {
  const found = { type: "SUPPLIER_PAYMENT", id: null, no: "PB-1", businessId: 7, amountPaise: 5_000_000n, rows: 1, voidRows: 0, supplierIds: [2], parts: { 90: 5_000_000n }, dates: ["2026-12-15"] };
  assert.match(identityProblem("SUPPLIER_PAYMENT", { supplier_id: "1" }, found), /different supplier/);
  assert.equal(identityProblem("SUPPLIER_PAYMENT", { supplier_id: "2", payment_date: "2026-12-15" }, found), null);
  assert.match(identityProblem("SUPPLIER_PAYMENT", { supplier_id: "2", payment_date: "2026-12-16" }, found), /different date/);
  assert.match(identityProblem("SUPPLIER_PAYMENT", { supplier_id: "2", part_91: "50000" }, found), /different bills/);
  assert.match(identityProblem("SUPPLIER_PAYMENT", { supplier_id: "2", part_90: "40000", part_91: "10000" }, found), /different bills/);
  assert.match(identityProblem("SUPPLIER_PAYMENT", { supplier_id: "2" }, { ...found, supplierIds: [2, -1] }), /different supplier/, "a bill with no supplier never matches");
  assert.match(identityProblem("SUPPLIER_PAYMENT", { supplier_id: "2" }, { ...found, supplierIds: [] }), /different supplier/);
});

test("identity: an expense must have the approved kind of cost, payee and description", () => {
  const found = { type: "EXPENSE", id: 1, no: "E-1", businessId: 7, amountPaise: 1n, rows: 1, voidRows: 0, category: "RENT", description: "Shop rent Dec", payee: "Ravi" };
  assert.equal(identityProblem("EXPENSE", { category: "RENT", description: " Shop rent Dec ", payee_name: "Ravi" }, found), null);
  assert.match(identityProblem("EXPENSE", { category: "TRANSPORT", description: "Shop rent Dec", payee_name: "Ravi" }, found), /different kind of cost/);
  assert.match(identityProblem("EXPENSE", { category: "RENT", description: "Shop rent Dec", payee_name: "Someone" }, found), /different payee/);
  assert.match(identityProblem("EXPENSE", { category: "RENT", description: "Godown rent", payee_name: "Ravi" }, found), /different description/);
  assert.equal(identityProblem("EXPENSE", { category: "RENT", description: "Shop rent Dec", payee_name: "" }, { ...found, payee: null }), null, "no payee on both sides");
});

test("identity: shop spending matches its kind's category and its note", () => {
  const found = { type: "EXPENSE", id: 1, no: "E-1", businessId: 7, amountPaise: 1n, rows: 1, voidRows: 0, category: "TRANSPORT", description: "Auto, transport or delivery: Auto to the bank · Approved by Owner", payee: null };
  assert.equal(identityProblem("SHOP_SPENDING", { kind: "TRANSPORT", note: "Auto to the bank", payee: "" }, found), null);
  assert.match(identityProblem("SHOP_SPENDING", { kind: "TRANSPORT", note: "Courier", payee: "" }, found), /different description/);
  assert.match(identityProblem("SHOP_SPENDING", { kind: "NOT_A_KIND", note: "Auto to the bank" }, found), /different kind of cost/);
});

// Tracker 1.60 (review D10 follow-up), Ravi Shanker Vidapalapati: the whole note, the drawer, dates, method and source.
test("identity: shop spending compares the WHOLE note (shortened only as the save shortens it) and the cash drawer", () => {
  const label = "Auto, transport or delivery";
  const base = { type: "EXPENSE", id: 1, no: "E-1", businessId: 7, amountPaise: 1n, rows: 1, voidRows: 0, category: "TRANSPORT", payee: null, payments: [{ id: 1, amountPaise: 1n, void: false, cash: 5, bank: null, party: null, source: "BUSINESS_CASH", method: "CASH" }] };
  const pay = { kind: "TRANSPORT", note: "Auto to the bank and back", payee: "", drawer: "5" };
  const tag = " · Approved by Owner";
  assert.equal(identityProblem("SHOP_SPENDING", pay, { ...base, description: `${label}: Auto to the bank and back${tag}` }), null);
  assert.equal(identityProblem("SHOP_SPENDING", pay, { ...base, description: `${label}: Auto to the bank and back · Approved by Another Owner` }), null, "another owner may post it");
  assert.match(identityProblem("SHOP_SPENDING", pay, { ...base, description: `${label}: Auto to the bank${tag}` }), /different description/, "same start, shorter note");
  assert.match(identityProblem("SHOP_SPENDING", { ...pay, note: "Auto to the bank" }, { ...base, description: `${label}: Auto to the bank and back${tag}` }), /different description/, "same start, longer note");
  assert.match(identityProblem("SHOP_SPENDING", pay, { ...base, description: `${label}: Auto to the bank and back` }), /different description/, "no approval tag");
  const long = "x".repeat(250);
  const kept = long.slice(0, 200 - tag.length);
  assert.equal(identityProblem("SHOP_SPENDING", { ...pay, note: long }, { ...base, description: `${label}: ${kept}${tag}` }), null, "a long note shortened as the save does");
  assert.match(identityProblem("SHOP_SPENDING", { ...pay, note: long }, { ...base, description: `${label}: ${kept.slice(1)}${tag}` }), /different description/);
  const ok = `${label}: Auto to the bank and back${tag}`;
  assert.match(identityProblem("SHOP_SPENDING", pay, { ...base, description: ok, payments: [{ id: 1, amountPaise: 1n, void: false, cash: 6, bank: null, party: null, source: "BUSINESS_CASH", method: "CASH" }] }), /approved cash drawer/);
  assert.match(identityProblem("SHOP_SPENDING", pay, { ...base, description: ok, payments: [] }), /approved cash drawer/, "no payment at all");
  assert.match(identityProblem("SHOP_SPENDING", pay, { ...base, description: ok, payments: [{ id: 1, amountPaise: 0n, void: false, cash: 5, bank: null, party: null, source: "BUSINESS_CASH", method: "CASH" }, { id: 2, amountPaise: 1n, void: false, cash: 6, bank: null, party: null, source: "BUSINESS_CASH", method: "CASH" }] }), /approved cash drawer/);
});

test("identity: an expense's date, and a supplier payment's method and source of money, must be the approved ones", () => {
  const ex = { type: "EXPENSE", id: 1, no: "E-1", businessId: 7, amountPaise: 1n, rows: 1, voidRows: 0, category: "RENT", description: "Rent", payee: "Ravi", date: "2026-12-01" };
  const p = { category: "RENT", description: "Rent", payee_name: "Ravi" };
  assert.equal(identityProblem("EXPENSE", { ...p, expense_date: "2026-12-01" }, ex), null);
  assert.match(identityProblem("EXPENSE", { ...p, expense_date: "2026-12-02" }, ex), /different date/);
  const sp = { type: "SUPPLIER_PAYMENT", id: null, no: "PB", businessId: 7, amountPaise: 1n, rows: 1, voidRows: 0, supplierIds: [2], parts: {}, dates: ["2026-12-15"], methods: ["UPI"], sources: ["BUSINESS_BANK"] };
  assert.equal(identityProblem("SUPPLIER_PAYMENT", { supplier_id: "2", payment_method: "UPI", payment_source: "BUSINESS_BANK" }, sp), null);
  assert.match(identityProblem("SUPPLIER_PAYMENT", { supplier_id: "2", payment_method: "CASH" }, sp), /different way/);
  assert.match(identityProblem("SUPPLIER_PAYMENT", { supplier_id: "2", payment_source: "OWNER_PERSONAL" }, sp), /different source of money/);
});

// Tracker 1.60 (review D12-01 and D12-02), Ravi Shanker Vidapalapati.
const P = (id, rupees, extra = {}) => ({ id, amountPaise: BigInt(Math.round(rupees * 100)), void: false, cash: 5, bank: null, party: null, source: "BUSINESS_CASH", method: "CASH", ...extra });

test("D12-01 shop spending: the cash actually paid must add up to the approved amount, all from the approved drawer", () => {
  const found = (payments) => ({ type: "EXPENSE", id: 1, no: "E-1", businessId: 7, amountPaise: 25_000n, rows: 1, voidRows: 0, category: "TRANSPORT",
    payee: null, description: "Auto, transport or delivery: Auto · Approved by Owner", payments });
  const pay = { kind: "TRANSPORT", note: "Auto", payee: "", drawer: "5" };
  assert.equal(identityProblem("SHOP_SPENDING", pay, found([P(1, 250)])), null, "₹250 paid: approved");
  assert.match(identityProblem("SHOP_SPENDING", pay, found([P(1, 100)])), /\(less\) does not match/, "₹100 paid: held");
  assert.match(identityProblem("SHOP_SPENDING", pay, found([P(1, 500)])), /\(more\) does not match/, "₹500 paid: held");
  assert.equal(identityProblem("SHOP_SPENDING", pay, found([P(1, 100), P(2, 150)])), null, "₹100 + ₹150: approved");
  assert.match(identityProblem("SHOP_SPENDING", pay, found([P(1, 100), P(2, 150, { void: true })])), /\(less\)/, "₹150 cancelled: held");
  assert.match(identityProblem("SHOP_SPENDING", pay, found([P(1, 100), P(2, 150, { cash: 6 })])), /approved cash drawer/, "part from another drawer: held");
  assert.match(identityProblem("SHOP_SPENDING", pay, found([P(1, 250, { void: true })])), /approved cash drawer/, "all cancelled: held");
});

test("D12-01 expense approved with a payment made at the time: that payment must be there, right amount and account", () => {
  // Saved with the payment link (tracker 1.60): payment 1 is the one named by the save.
  const f = (payments) => ({ type: "EXPENSE", id: 1, no: "E-1", businessId: 7, amountPaise: 100_000n, rows: 1, voidRows: 0, category: "RENT", description: "Rent", payee: "R", payments, linkedPaymentId: 1, expectedPaymentId: 1 });
  const p = { category: "RENT", description: "Rent", payee_name: "R", initial_payment_source: "BUSINESS_BANK", initial_paid_amount: "400", initial_payment_account: "BANK:3" };
  const bank = (id, r, extra = {}) => P(id, r, { cash: null, bank: 3, source: "BUSINESS_BANK", method: "UPI", ...extra });
  assert.equal(identityProblem("EXPENSE", p, f([bank(1, 400)])), null);
  assert.equal(identityProblem("EXPENSE", p, f([bank(1, 400), bank(2, 600)])), null, "the rest paid later is fine");
  assert.match(identityProblem("EXPENSE", p, f([])), /is missing/);
  assert.match(identityProblem("EXPENSE", p, f([bank(1, 400, { void: true })])), /was cancelled/);
  assert.match(identityProblem("EXPENSE", p, f([bank(1, 300)])), /different amount/);
  assert.match(identityProblem("EXPENSE", p, f([bank(1, 400, { bank: 4 })])), /different bank account/, "HDFC approved, SBI used");
  assert.match(identityProblem("EXPENSE", p, f([bank(1, 400, { source: "INVESTOR_BANK" })])), /different source of money/);
  assert.match(identityProblem("EXPENSE", p, f([bank(1, 400), bank(2, 700)])), /More has been paid/);
  assert.equal(identityProblem("EXPENSE", { ...p, initial_payment_source: "UNPAID" }, f([])), null, "approved as unpaid: no payment compared");
  assert.match(identityProblem("EXPENSE", { ...p, initial_payment_source: "INVESTOR_CASH", initial_payment_account: "", initial_funding_party_id: "9" }, f([bank(1, 400, { source: "INVESTOR_CASH", bank: null, party: 8 })])), /different funding person/);
});

test("D12-02 supplier payment: the exact bank account, drawer, funding person, agreement and owner account", () => {
  const acc = (x = {}) => ({ source_bank_account_id: "3", source_cash_account_id: "", funding_party_id: "", funding_agreement_id: "", owner_account_id: "", ...x });
  const f = (accounts) => ({ type: "SUPPLIER_PAYMENT", id: null, no: "PB", businessId: 7, amountPaise: 1n, rows: 1, voidRows: 0, supplierIds: [2], parts: {}, dates: [], methods: ["UPI"], sources: ["BUSINESS_BANK"], accounts });
  const p = { supplier_id: "2", payment_method: "UPI", payment_source: "BUSINESS_BANK", source_bank_account_id: "3", source_cash_account_id: "", funding_party_id: "", funding_agreement_id: "", owner_account_id: "" };
  assert.equal(identityProblem("SUPPLIER_PAYMENT", p, f([acc()])), null);
  assert.match(identityProblem("SUPPLIER_PAYMENT", p, f([acc({ source_bank_account_id: "4" })])), /different bank account/, "HDFC approved, SBI used");
  assert.match(identityProblem("SUPPLIER_PAYMENT", p, f([acc(), acc({ source_bank_account_id: "4" })])), /different bank account/, "one row of the batch from another bank");
  assert.match(identityProblem("SUPPLIER_PAYMENT", { ...p, payment_source: undefined, source_bank_account_id: "", source_cash_account_id: "7" }, f([acc({ source_bank_account_id: "", source_cash_account_id: "8" })])), /different cash drawer/);
  assert.match(identityProblem("SUPPLIER_PAYMENT", { ...p, funding_party_id: "11" }, f([acc({ funding_party_id: "12" })])), /different funding person/);
  assert.match(identityProblem("SUPPLIER_PAYMENT", { ...p, funding_agreement_id: "21" }, f([acc()])), /different funding agreement/, "agreement approved, none saved");
  assert.match(identityProblem("SUPPLIER_PAYMENT", p, f([acc({ owner_account_id: "31" })])), /different owner account/, "none approved, one saved");
  assert.equal(identityProblem("SUPPLIER_PAYMENT", { ...p, owner_account_id: "0", funding_party_id: " " }, f([acc()])), null, "0 or blank is read as empty, as the form does");
  const older = { supplier_id: "2" };
  assert.equal(identityProblem("SUPPLIER_PAYMENT", older, f([acc({ source_bank_account_id: "4" })])), null, "an older request without these fields is not compared");
});

// Tracker 1.60 (review "original expense payment identity"), Ravi Shanker Vidapalapati.
test("original expense payment: the LINKED payment, with method, payment date and reference; later instalments allowed", () => {
  const pay = (id, r, x = {}) => P(id, r, { cash: null, bank: 3, source: "BUSINESS_BANK", method: "UPI", date: "2026-12-10", reference: "UTR123", savedAt: 1000, ...x });
  const f = (payments, x = {}) => ({ type: "EXPENSE", id: 1, no: "E-1", businessId: 7, amountPaise: 100_000n, rows: 1, voidRows: 0, category: "RENT", description: "Rent", payee: "R", payments, linkedPaymentId: 1, expectedPaymentId: 1, savedAt: 1000, ...x });
  const p = { category: "RENT", description: "Rent", payee_name: "R", initial_payment_source: "BUSINESS_BANK", initial_paid_amount: "400",
    initial_payment_account: "BANK:3", initial_payment_method: "UPI", initial_payment_date: "2026-12-10", initial_payment_reference: "UTR123" };
  assert.equal(identityProblem("EXPENSE", p, f([pay(1, 400)])), null);
  assert.equal(identityProblem("EXPENSE", p, f([pay(1, 400), pay(2, 600, { reference: "UTR999", date: "2026-12-12" })])), null, "a later instalment is fine");
  assert.match(identityProblem("EXPENSE", p, f([pay(1, 400, { method: "CHEQUE" })])), /made a different way/, "UPI approved, cheque recorded");
  assert.match(identityProblem("EXPENSE", p, f([pay(1, 400, { date: "2026-12-11" })])), /different payment date/);
  assert.match(identityProblem("EXPENSE", p, f([pay(1, 400, { reference: "UTR124" })])), /different payment reference/);
  assert.equal(identityProblem("EXPENSE", { ...p, initial_payment_reference: "" }, f([pay(1, 400, { reference: null })])), null, "no reference typed: not compared");
  // The original is gone; a later payment of the same amount remains: held.
  assert.match(identityProblem("EXPENSE", p, f([pay(2, 400)])), /missing \(a later payment does not count/);
  // Older saves (no link): the oldest payment counts only if saved with the expense.
  assert.equal(identityProblem("EXPENSE", p, f([pay(1, 400, { savedAt: 1002 })], { linkedPaymentId: null, expectedPaymentId: null })), null, "saved together: accepted");
  assert.match(identityProblem("EXPENSE", p, f([pay(5, 400, { savedAt: 9000 })], { linkedPaymentId: null, expectedPaymentId: null })), /Cannot tell which payment/, "saved later: held to check by hand");
  // An older approval without method, payment date or reference fields: not compared (not rejected for that).
  const older = { category: "RENT", description: "Rent", payee_name: "R", initial_payment_source: "BUSINESS_BANK", initial_paid_amount: "400", initial_payment_account: "BANK:3" };
  assert.equal(identityProblem("EXPENSE", older, f([pay(1, 400, { method: "CHEQUE", date: "2026-12-01", reference: "X" })])), null);
});

// Tracker 1.60 (review of 15 Dec 20:45), Ravi Shanker Vidapalapati: strict fallback for older saves; expected links.
test("older save fallback: only 0 to 5 seconds AFTER the expense; a newer save whose link is missing or changed is held", () => {
  const pay = (id, x = {}) => P(id, 400, { cash: null, bank: 3, source: "BUSINESS_BANK", method: "UPI", savedAt: 1000, ...x });
  const f = (payments, x = {}) => ({ type: "EXPENSE", id: 1, no: "E-1", businessId: 7, amountPaise: 100_000n, rows: 1, voidRows: 0, category: "RENT", description: "Rent", payee: "R", payments, savedAt: 1000, ...x });
  const p = { category: "RENT", description: "Rent", payee_name: "R", initial_payment_source: "BUSINESS_BANK", initial_paid_amount: "400", initial_payment_account: "BANK:3" };
  const old = { linkedPaymentId: null, expectedPaymentId: null };
  assert.equal(identityProblem("EXPENSE", p, f([pay(1, { savedAt: 1000 })], old)), null, "same second: accepted");
  assert.equal(identityProblem("EXPENSE", p, f([pay(1, { savedAt: 1005 })], old)), null, "exactly 5 seconds later: accepted");
  assert.match(identityProblem("EXPENSE", p, f([pay(1, { savedAt: 1006 })], old)), /Cannot tell which payment/, "6 seconds later: held");
  assert.match(identityProblem("EXPENSE", p, f([pay(1, { savedAt: 996 })], old)), /Cannot tell which payment/, "4 seconds BEFORE the expense: held");
  assert.match(identityProblem("EXPENSE", p, f([pay(1, { savedAt: 4600 })], old)), /Cannot tell which payment/, "1 hour later, also without migration 135: held");
  assert.match(identityProblem("EXPENSE", p, f([pay(1, { savedAt: null })], old)), /Cannot tell which payment/, "no time known: held");
  // A newer save named its payment: the link must be there and the same.
  assert.equal(identityProblem("EXPENSE", p, f([pay(1)], { linkedPaymentId: 1, expectedPaymentId: 1 })), null);
  assert.match(identityProblem("EXPENSE", p, f([pay(1, { savedAt: 1001 })], { linkedPaymentId: null, expectedPaymentId: 1 })), /link to the payment .* missing or changed/, "link row removed: held, not treated as old");
  assert.match(identityProblem("EXPENSE", p, f([pay(1), pay(2)], { linkedPaymentId: 2, expectedPaymentId: 1 })), /missing or changed/, "link row changed: held");
  assert.match(identityProblem("EXPENSE", p, f([pay(1)], { linkedPaymentId: 1, expectedPaymentId: null })), /does not match its reference/, "link row with nothing named: held");
});
