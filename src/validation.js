const NICKNAME_PATTERN = /^[A-Za-z0-9_-]{2,20}$/;
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
const INVITE_CODE_PATTERN = /^[A-Za-z0-9_-]{12,32}$/;
const GROUP_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 _'-]{0,30}[A-Za-z0-9]$/;
const AGE_GROUPS = new Set(["16-17", "18+"]);
const GENDER_IDENTITIES = new Set(["male", "female", "transgender", "prefer-not-to-say"]);
const { STICKERS } = require("./stickers");

function validateEntry(payload) {
  if (!payload || typeof payload !== "object") {
    return { error: "Enter a nickname and choose your age group." };
  }

  const nickname = typeof payload.nickname === "string" ? payload.nickname.trim() : "";
  const sessionId = typeof payload.sessionId === "string" ? payload.sessionId : "";
  const ageGroup = typeof payload.ageGroup === "string" ? payload.ageGroup : "";
  const gender = typeof payload.gender === "string" ? payload.gender : "";

  if (!NICKNAME_PATTERN.test(nickname)) {
    return { error: "Use 2–20 letters, numbers, underscores, or hyphens for your nickname." };
  }
  if (!SESSION_ID_PATTERN.test(sessionId)) {
    return { error: "Your session could not be validated. Refresh and try again." };
  }
  if (!AGE_GROUPS.has(ageGroup)) {
    return { error: "Choose an age group to continue." };
  }
  if (!GENDER_IDENTITIES.has(gender)) {
    return { error: "Choose a gender option to continue." };
  }

  return { value: { nickname, sessionId, ageGroup, gender } };
}

function isValidInviteCode(code) {
  return typeof code === "string" && INVITE_CODE_PATTERN.test(code);
}

function validateGroupName(value) {
  const name = typeof value === "string" ? value.trim().replace(/\s{2,}/g, " ") : "";
  if (!GROUP_NAME_PATTERN.test(name)) {
    return { error: "Use 2–32 letters, numbers, spaces, apostrophes, hyphens, or underscores for the group name." };
  }
  return { value: name };
}

function isValidStickerId(id) {
  return typeof id === "string" && STICKERS.some((sticker) => sticker.id === id);
}

module.exports = { validateEntry, validateGroupName, isValidInviteCode, isValidStickerId };
