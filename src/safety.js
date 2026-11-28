const EXPLICIT_CONTENT_PATTERNS = [
  /\b(send|show)\s+(me\s+)?(nudes?|naked|your body)\b/i,
  /\b(sexual|sex)\s+(role ?play|chat|content)\b/i,
  /\b(onlyfans|pornographic|pornography)\b/i
];

function checkMessage(value) {
  if (typeof value !== "string") {
    return { ok: false, error: "Message must be text." };
  }

  const text = value.trim();
  if (!text || text.length > 1000) {
    return { ok: false, error: "Messages must be between 1 and 1000 characters." };
  }
  if (EXPLICIT_CONTENT_PATTERNS.some((pattern) => pattern.test(text))) {
    return {
      ok: false,
      error: "That message was blocked because MITRA does not allow sexual or explicit content."
    };
  }

  return { ok: true, text };
}

function isSeriousViolation(reason) {
  return reason === "sexual-content" || reason === "harassment";
}

module.exports = { checkMessage, isSeriousViolation };
