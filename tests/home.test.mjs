import test from "node:test";
import assert from "node:assert/strict";

import { attendanceWords, greeting, initials, targetProgress } from "../src/lib/home.ts";

test("initials for a person without a photo", () => {
  assert.equal(initials("Hema Latha"), "HL");
  assert.equal(initials("sirisha"), "SI");
  assert.equal(initials("  "), "?");
  assert.equal(initials(null), "?");
  assert.equal(initials("A B C"), "AC");
});

test("attendance words: nothing marked is not absent", () => {
  assert.equal(attendanceWords(null), "Not marked yet");
  assert.equal(attendanceWords({ status: null, inTime: null }), "Not marked yet");
  assert.equal(attendanceWords({ status: "PRESENT", inTime: "09:40 AM" }), "In at 09:40 AM");
  assert.equal(attendanceWords({ status: "PRESENT", inTime: "09:40 AM", outTime: "08:05 PM" }), "In at 09:40 AM, out at 08:05 PM");
  assert.equal(attendanceWords({ status: null, inTime: "10:00 AM" }), "In at 10:00 AM");
  assert.equal(attendanceWords({ status: "LEAVE", inTime: null }), "On leave");
  assert.equal(attendanceWords({ status: "ABSENT", inTime: null }), "Absent");
  assert.equal(attendanceWords({ status: "PRESENT", inTime: null }), "Present");
});

test("target progress never divides by zero", () => {
  assert.deepEqual(targetProgress(5000000n, null), { percent: null, reached: false });
  assert.deepEqual(targetProgress(5000000n, 0n), { percent: null, reached: false });
  assert.deepEqual(targetProgress(2500000n, 10000000n), { percent: 25, reached: false });
  assert.deepEqual(targetProgress(10000000n, 10000000n), { percent: 100, reached: true });
  assert.equal(targetProgress(-100n, 10000n).percent, 0); // returns more than sales
});

test("greeting by the hour", () => {
  assert.equal(greeting(8), "Good morning");
  assert.equal(greeting(13), "Good afternoon");
  assert.equal(greeting(20), "Good evening");
});
