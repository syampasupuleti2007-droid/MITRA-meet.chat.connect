const crypto = require("node:crypto");

const MESSAGE_WINDOW_MS = 10_000;
const MESSAGE_LIMIT = 6;
const MAX_GROUP_MEMBERS = 8;

function createRoomCode() {
  return crypto.randomBytes(9).toString("base64url");
}

function isRateLimited(timestamps, now = Date.now(), limit = MESSAGE_LIMIT, windowMs = MESSAGE_WINDOW_MS) {
  const recent = timestamps.filter((timestamp) => now - timestamp < windowMs);
  timestamps.splice(0, timestamps.length, ...recent);
  if (recent.length >= limit) return true;
  timestamps.push(now);
  return false;
}

module.exports = { createRoomCode, isRateLimited, MESSAGE_WINDOW_MS, MESSAGE_LIMIT, MAX_GROUP_MEMBERS };
