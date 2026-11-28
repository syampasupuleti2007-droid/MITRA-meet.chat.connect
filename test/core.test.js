const test = require("node:test");
const assert = require("node:assert/strict");
const { checkMessage } = require("../src/safety");
const { createRoomCode, isRateLimited } = require("../src/chat");
const { isValidInviteCode, validateEntry } = require("../src/validation");

test("entry validates nickname, session id, and allowed age group", () => {
  const valid = validateEntry({ nickname: "sunny_day", sessionId: "a".repeat(32), ageGroup: "16-17" });
  assert.equal(valid.value.nickname, "sunny_day");
  assert.match(validateEntry({ nickname: "a", sessionId: "short", ageGroup: "18+" }).error, /nickname/);
  assert.ok(validateEntry({ nickname: "friendly", sessionId: "a".repeat(32), ageGroup: "under-16" }).error);
});

test("messages are bounded and explicit-content indicators are rejected", () => {
  assert.equal(checkMessage("Hello 😊").ok, true);
  assert.equal(checkMessage("   ").ok, false);
  assert.equal(checkMessage("x".repeat(1001)).ok, false);
  assert.equal(checkMessage("Send me nudes").ok, false);
});

test("invite codes are random URL-safe codes with strict validation", () => {
  const code = createRoomCode();
  assert.equal(isValidInviteCode(code), true);
  assert.equal(isValidInviteCode("../unsafe"), false);
  assert.notEqual(code, createRoomCode());
});

test("message limiter allows six messages then limits the next in its window", () => {
  const timestamps = [];
  for (let index = 0; index < 6; index += 1) assert.equal(isRateLimited(timestamps, 1000 + index), false);
  assert.equal(isRateLimited(timestamps, 1007), true);
  assert.equal(isRateLimited(timestamps, 12_000), false);
});

test("custom rate limits enforce a room creation window", () => {
  const timestamps = [];
  for (let index = 0; index < 4; index += 1) {
    assert.equal(isRateLimited(timestamps, 1000 + index, 4, 60_000), false);
  }
  assert.equal(isRateLimited(timestamps, 1005, 4, 60_000), true);
  assert.equal(isRateLimited(timestamps, 61_002, 4, 60_000), false);
});
