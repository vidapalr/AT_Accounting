import { test } from "node:test";
import assert from "node:assert/strict";
import { loginId, makePassword, loginMessage } from "../src/lib/staff-login-rules.ts";

test("sign in with email or mobile", () => {
  assert.deepEqual(loginId(" Ravi@Shop.IN "), { kind: "email", value: "ravi@shop.in" });
  assert.deepEqual(loginId("9876543210"), { kind: "phone", value: "9876543210" });
  assert.deepEqual(loginId("+91 98765 43210"), { kind: "phone", value: "9876543210" });
  assert.deepEqual(loginId("09876543210"), { kind: "phone", value: "9876543210" });
  assert.equal(loginId("12345"), null);
  assert.equal(loginId("5876543210"), null);
  assert.equal(loginId("ravi@"), null);
  assert.equal(loginId(""), null);
});

test("starting password: 10 characters with a letter and a digit, nothing confusable", () => {
  for (let i = 0; i < 200; i++) {
    const bytes = new Uint8Array(10).map(() => Math.floor(Math.random() * 256));
    const p = makePassword(bytes);
    assert.equal(p.length, 10);
    assert.match(p, /\d/);
    assert.match(p, /[A-Za-z]/);
    assert.doesNotMatch(p, /[0O1lI]/);
  }
  assert.match(makePassword(new Uint8Array(10).fill(0)), /\d/); // all letters would come out: a digit is put in
  assert.match(makePassword(new Uint8Array(10).fill(47)), /[A-Za-z]/); // all digits: a letter is put in
});

test("login message", () => {
  const m = loginMessage({ name: "Asha", app: "AbhiCore", url: "https://x.in/login", id: "9876543210", password: "abc23DEF45" });
  assert.match(m, /Asha/); assert.match(m, /9876543210/); assert.match(m, /abc23DEF45/); assert.match(m, /x\.in\/login/);
});
