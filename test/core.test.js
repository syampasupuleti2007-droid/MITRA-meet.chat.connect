const test = require("node:test");
const assert = require("node:assert/strict");
const { checkMessage } = require("../src/safety");
const { createRoomCode, isRateLimited } = require("../src/chat");
const { isValidInviteCode, isValidStickerId, validateEntry, validateGroupName } = require("../src/validation");
const sharp = require("sharp");
const {
  MAX_SHARED_IMAGE_BYTES,
  InvalidSharedImageError,
  sanitizeSharedImage
} = require("../src/images");

test("entry validates nickname, session id, and allowed age group", () => {
  const valid = validateEntry({ nickname: "sunny_day", sessionId: "a".repeat(32), ageGroup: "16-17", gender: "female" });
  assert.equal(valid.value.nickname, "sunny_day");
  assert.equal(valid.value.gender, "female");
  assert.match(validateEntry({ nickname: "a", sessionId: "short", ageGroup: "18+", gender: "male" }).error, /nickname/);
  assert.ok(validateEntry({ nickname: "friendly", sessionId: "a".repeat(32), ageGroup: "under-16", gender: "male" }).error);
  assert.match(validateEntry({ nickname: "friendly", sessionId: "a".repeat(32), ageGroup: "18+" }).error, /gender/);
  for (const gender of ["male", "female", "transgender", "prefer-not-to-say"]) {
    assert.equal(validateEntry({ nickname: "friendly", sessionId: "a".repeat(32), ageGroup: "18+", gender }).value.gender, gender);
  }
  assert.ok(validateEntry({ nickname: "friendly", sessionId: "a".repeat(32), ageGroup: "18+", gender: "other" }).error);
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

test("public group names are normalized and reject unsafe or out-of-range values", () => {
  assert.equal(validateGroupName("  book   club  ").value, "book club");
  assert.ok(validateGroupName("x").error);
  assert.ok(validateGroupName("a".repeat(33)).error);
  assert.ok(validateGroupName("<group>").error);
});

test("only curated sticker IDs are accepted", () => {
  assert.equal(isValidStickerId("wave"), true);
  assert.equal(isValidStickerId("heart"), true);
  assert.equal(isValidStickerId("../wave.svg"), false);
  assert.equal(isValidStickerId("https://example.com/image.png"), false);
});

test("shared photos are re-encoded as metadata-free WebP", async () => {
  const source = await sharp({
    create: { width: 12, height: 8, channels: 3, background: { r: 35, g: 120, b: 210 } }
  }).jpeg().withMetadata().toBuffer();
  const dataUrl = await sanitizeSharedImage(source);

  assert.match(dataUrl, /^data:image\/webp;base64,/);
  const output = Buffer.from(dataUrl.slice("data:image/webp;base64,".length), "base64");
  const metadata = await sharp(output).metadata();
  assert.equal(metadata.format, "webp");
  assert.equal(metadata.width, 12);
  assert.equal(metadata.height, 8);
  assert.equal(metadata.exif, undefined);
});

test("shared photos reject oversized and unsupported image data", async () => {
  await assert.rejects(
    sanitizeSharedImage(Buffer.alloc(MAX_SHARED_IMAGE_BYTES + 1)),
    InvalidSharedImageError
  );
  await assert.rejects(sanitizeSharedImage(Buffer.from("<svg></svg>")), InvalidSharedImageError);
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
