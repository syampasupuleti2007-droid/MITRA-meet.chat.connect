const NICKNAME_PATTERN = /^[A-Za-z0-9_-]{2,20}$/;
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
const INVITE_CODE_PATTERN = /^[A-Za-z0-9_-]{12,32}$/;
const AGE_GROUPS = new Set(["16-17", "18+"]);

function validateEntry(payload) {
  if (!payload || typeof payload !== "object") {
    return { error: "Enter a nickname and choose your age group." };
  }

  const nickname = typeof payload.nickname === "string" ? payload.nickname.trim() : "";
  const sessionId = typeof payload.sessionId === "string" ? payload.sessionId : "";
  const ageGroup = typeof payload.ageGroup === "string" ? payload.ageGroup : "";

  if (!NICKNAME_PATTERN.test(nickname)) {
    return { error: "Use 2–20 letters, numbers, underscores, or hyphens for your nickname." };
  }
  if (!SESSION_ID_PATTERN.test(sessionId)) {
    return { error: "Your session could not be validated. Refresh and try again." };
  }
  if (!AGE_GROUPS.has(ageGroup)) {
    return { error: "Choose an age group to continue." };
  }

  return { value: { nickname, sessionId, ageGroup } };
}

function isValidInviteCode(code) {
  return typeof code === "string" && INVITE_CODE_PATTERN.test(code);
}

module.exports = { validateEntry, isValidInviteCode };
