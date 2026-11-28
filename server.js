require("dotenv").config();

const crypto = require("node:crypto");
const path = require("node:path");
const http = require("node:http");
const express = require("express");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");
const mongoose = require("mongoose");
const { Server } = require("socket.io");
const Block = require("./src/models/Block");
const Report = require("./src/models/Report");
const Restriction = require("./src/models/Restriction");
const { checkMessage, isSeriousViolation } = require("./src/safety");
const { createRoomCode, isRateLimited } = require("./src/chat");
const { isValidInviteCode, validateEntry } = require("./src/validation");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e5 });
const port = Number(process.env.PORT) || 3000;
const activeUsers = new Map();
const waitingUsers = new Map([["16-17", []], ["18+", []]]);
const privateRooms = new Map();
const matchingGroups = new Set();
const adminToken = process.env.ADMIN_TOKEN || "";

app.disable("x-powered-by");
app.use(helmet());
app.use(express.json({ limit: "12kb" }));
app.use(express.static(path.join(__dirname, "public")));
app.use("/api/", rateLimit({
  windowMs: 60_000,
  limit: 60,
  standardHeaders: "draft-7",
  legacyHeaders: false
}));

function sameSecret(provided) {
  if (typeof provided !== "string" || !adminToken) return false;
  const candidate = Buffer.from(provided);
  const expected = Buffer.from(adminToken);
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}

function requireAdmin(req, res, next) {
  if (!adminToken) {
    return res.status(503).json({ error: "Admin moderation is not configured on this server." });
  }
  const authorization = req.get("authorization") || "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!sameSecret(token)) return res.status(401).json({ error: "Admin token is invalid." });
  next();
}

app.get("/api/health", (_req, res) => {
  res.json({ status: mongoose.connection.readyState === 1 ? "ok" : "unavailable" });
});

app.get("/api/admin/reports", requireAdmin, async (_req, res, next) => {
  try {
    const reports = await Report.find().sort({ createdAt: -1 }).limit(100).lean();
    res.json({ reports });
  } catch (error) {
    next(error);
  }
});

app.post("/api/admin/reports/:id/action", requireAdmin, async (req, res, next) => {
  try {
    const { action } = req.body || {};
    if (!["dismiss", "confirm"].includes(action)) {
      return res.status(400).json({ error: "Choose dismiss or confirm." });
    }

    let report;
    let expiresAt;
    await mongoose.connection.transaction(async (session) => {
      report = await Report.findById(req.params.id).session(session);
      if (!report) {
        const error = new Error("Report not found.");
        error.statusCode = 404;
        throw error;
      }
      if (report.status !== "pending") {
        const error = new Error("This report has already been reviewed.");
        error.statusCode = 409;
        throw error;
      }

      report.status = action === "confirm" ? "confirmed" : "dismissed";
      report.reviewedAt = new Date();
      if (action === "confirm" && isSeriousViolation(report.reason)) {
        expiresAt = new Date(Date.now() + 60 * 60 * 1000);
        await Restriction.findOneAndUpdate(
          { userId: report.targetId },
          { userId: report.targetId, reason: report.reason, expiresAt },
          { upsert: true, new: true, setDefaultsOnInsert: true, session }
        );
      }
      await report.save({ session });
    });

    if (expiresAt) {
      const target = activeUsers.get(report.targetId);
      if (target) {
        target.socket.emit("restricted", { expiresAt });
        target.socket.disconnect(true);
      }
    }

    res.json({ report: report.toObject() });
  } catch (error) {
    next(error);
  }
});

app.use((error, _req, res, _next) => {
  console.error("Request failed:", error.message);
  res.status(error.statusCode || 500).json({
    error: error.statusCode ? error.message : "The request could not be completed."
  });
});

function publicStatus(ageGroup) {
  const count = [...activeUsers.values()].filter((user) => user.ageGroup === ageGroup).length;
  io.to(`cohort:${ageGroup}`).emit("online-count", { ageGroup, count });
}

async function areBlocked(firstId, secondId) {
  const block = await Block.exists({
    $or: [
      { blockerId: firstId, blockedId: secondId },
      { blockerId: secondId, blockedId: firstId }
    ]
  });
  return Boolean(block);
}

function leaveQueue(user) {
  if (!user || !waitingUsers.has(user.ageGroup)) return;
  const queue = waitingUsers.get(user.ageGroup);
  const index = queue.indexOf(user.socket.id);
  if (index !== -1) queue.splice(index, 1);
}

function endChat(user, notify = true) {
  if (!user || !user.chat) return;
  const roomId = user.chat.roomId;
  const room = privateRooms.get(roomId);
  const partner = room && [...room.members]
    .map((socketId) => io.sockets.sockets.get(socketId))
    .find((socket) => socket && socket.id !== user.socket.id);
  if (notify && partner) {
    partner.emit("peer-left");
    if (partner.data.user) partner.data.user.chat = null;
    partner.leave(roomId);
  }
  if (room) {
    if (room.expiration) clearTimeout(room.expiration);
    room.members.delete(user.socket.id);
    if (partner) room.members.delete(partner.id);
    privateRooms.delete(roomId);
  }
  user.chat = null;
}

async function matchUsers(ageGroup) {
  if (matchingGroups.has(ageGroup)) return;
  matchingGroups.add(ageGroup);
  const queue = waitingUsers.get(ageGroup);
  try {
    while (queue.length >= 2) {
      const firstSocket = io.sockets.sockets.get(queue.shift());
      if (!firstSocket || !firstSocket.data.user || firstSocket.data.user.chat) continue;

      let secondIndex = -1;
      for (let index = 0; index < queue.length; index += 1) {
        const candidate = io.sockets.sockets.get(queue[index]);
        if (!candidate || !candidate.data.user || candidate.data.user.chat) {
          queue.splice(index, 1);
          index -= 1;
          continue;
        }
        if (!(await areBlocked(firstSocket.data.user.id, candidate.data.user.id))) {
          secondIndex = index;
          break;
        }
      }

      if (secondIndex === -1) {
        queue.unshift(firstSocket.id);
        return;
      }

      const secondSocketId = queue.splice(secondIndex, 1)[0];
      const secondSocket = io.sockets.sockets.get(secondSocketId);
      if (!io.sockets.sockets.has(firstSocket.id) || !firstSocket.data.user || activeUsers.get(firstSocket.data.user.id) !== firstSocket.data.user) {
        if (secondSocket && secondSocket.data.user) queue.unshift(secondSocket.id);
        continue;
      }
      if (!secondSocket || !secondSocket.data.user || activeUsers.get(secondSocket.data.user.id) !== secondSocket.data.user) {
        queue.unshift(firstSocket.id);
        continue;
      }
      const roomId = `match-${crypto.randomUUID()}`;
      const room = { id: roomId, mode: "match", members: new Set([firstSocket.id, secondSocket.id]), lastMessageByUser: new Map() };
      privateRooms.set(roomId, room);
      firstSocket.data.user.chat = { roomId, peerId: secondSocket.data.user.id };
      secondSocket.data.user.chat = { roomId, peerId: firstSocket.data.user.id };
      await Promise.all([firstSocket.join(roomId), secondSocket.join(roomId)]);
      firstSocket.emit("matched", { nickname: secondSocket.data.user.nickname });
      secondSocket.emit("matched", { nickname: firstSocket.data.user.nickname });
    }
  } finally {
    matchingGroups.delete(ageGroup);
  }
}

io.on("connection", (socket) => {
  socket.on("enter", async (payload, callback) => {
    if (socket.data.user) return callback?.({ error: "You are already in MITRA." });
    const result = validateEntry(payload);
    if (result.error) return callback?.({ error: result.error });

    try {
      const { nickname, sessionId, ageGroup } = result.value;
      const existing = activeUsers.get(sessionId);
      if (existing) return callback?.({ error: "This session is already connected elsewhere." });
      const restriction = await Restriction.findOne({ userId: sessionId, expiresAt: { $gt: new Date() } }).lean();
      if (restriction) {
        return callback?.({ error: `Access is restricted until ${restriction.expiresAt.toISOString()}.` });
      }

      const user = { id: sessionId, nickname, ageGroup, socket, chat: null, messageTimes: [] };
      socket.data.user = user;
      activeUsers.set(sessionId, user);
      socket.join(`cohort:${ageGroup}`);
      callback?.({ ok: true });
      publicStatus(ageGroup);
    } catch (error) {
      console.error("Could not start user session:", error.message);
      callback?.({ error: "Could not start your session. Please try again." });
    }
  });

  socket.on("find-match", async () => {
    const user = socket.data.user;
    if (!user) return socket.emit("chat-error", { message: "Enter a nickname first." });
    if (user.chat) endChat(user);
    leaveQueue(user);
    waitingUsers.get(user.ageGroup).push(socket.id);
    socket.emit("searching");
    try {
      await matchUsers(user.ageGroup);
    } catch (error) {
      leaveQueue(user);
      console.error("Matching failed:", error.message);
      socket.emit("chat-error", { message: "Matching is temporarily unavailable." });
    }
  });

  socket.on("cancel-search", () => {
    leaveQueue(socket.data.user);
    socket.emit("search-cancelled");
  });

  socket.on("create-room", () => {
    const user = socket.data.user;
    if (!user) return socket.emit("chat-error", { message: "Enter a nickname first." });
    user.roomCreationTimes = user.roomCreationTimes || [];
    if (isRateLimited(user.roomCreationTimes, Date.now(), 4, 60_000)) {
      return socket.emit("chat-error", { message: "Please wait a minute before creating another room." });
    }
    if (user.chat) endChat(user);
    leaveQueue(user);
    const code = createRoomCode();
    const roomId = `private-${code}`;
    const room = { id: roomId, mode: "private", code, ageGroup: user.ageGroup, members: new Set([socket.id]), lastMessageByUser: new Map() };
    privateRooms.set(roomId, room);
    user.chat = { roomId, peerId: null };
    socket.join(roomId);
    room.expiration = setTimeout(() => {
      if (privateRooms.get(roomId) !== room || room.members.size !== 1) return;
      privateRooms.delete(roomId);
      user.chat = null;
      socket.leave(roomId);
      socket.emit("room-expired");
    }, 10 * 60_000);
    room.expiration.unref?.();
    socket.emit("room-created", { code });
  });

  socket.on("join-room", async (code) => {
    const user = socket.data.user;
    if (!user) return socket.emit("chat-error", { message: "Enter a nickname first." });
    if (!isValidInviteCode(code)) return socket.emit("chat-error", { message: "That invite link is invalid." });
    const room = privateRooms.get(`private-${code}`);
    if (!room) return socket.emit("chat-error", { message: "That room is no longer available." });
    if (room.ageGroup !== user.ageGroup) {
      return socket.emit("chat-error", { message: "This room is for a different age group." });
    }
    if (room.members.size >= 2) return socket.emit("chat-error", { message: "This room is already full." });
    const ownerSocket = io.sockets.sockets.get([...room.members][0]);
    if (!ownerSocket || !ownerSocket.data.user) {
      privateRooms.delete(room.id);
      return socket.emit("chat-error", { message: "The room creator has left." });
    }
    try {
      if (await areBlocked(user.id, ownerSocket.data.user.id)) {
        return socket.emit("chat-error", { message: "You cannot join a room with a blocked user." });
      }
      if (privateRooms.get(room.id) !== room || room.members.size >= 2 || !ownerSocket.data.user) {
        return socket.emit("chat-error", { message: "This room is no longer available." });
      }
      if (user.chat) endChat(user);
      leaveQueue(user);
      if (room.expiration) clearTimeout(room.expiration);
      room.members.add(socket.id);
      user.chat = { roomId: room.id, peerId: ownerSocket.data.user.id };
      ownerSocket.data.user.chat = { roomId: room.id, peerId: user.id };
      await socket.join(room.id);
      socket.emit("matched", { nickname: ownerSocket.data.user.nickname });
      ownerSocket.emit("matched", { nickname: user.nickname });
    } catch (error) {
      console.error("Could not join private room:", error.message);
      socket.emit("chat-error", { message: "Could not join this room. Please try again." });
    }
  });

  socket.on("message", (value, callback) => {
    const user = socket.data.user;
    const reject = (message) => {
      if (callback) callback({ error: message });
      else socket.emit("chat-error", { message });
    };
    if (!user || !user.chat) return reject("Join a chat before sending messages.");
    if (isRateLimited(user.messageTimes)) return reject("Slow down a little before sending another message.");
    const checked = checkMessage(value);
    if (!checked.ok) return reject(checked.error);
    const room = privateRooms.get(user.chat.roomId);
    if (!room) return reject("This chat has ended.");
    room.lastMessageByUser.set(user.id, checked.text);
    socket.to(room.id).emit("message", {
      nickname: user.nickname,
      text: checked.text,
      time: new Date().toISOString()
    });
    callback?.({ ok: true });
  });

  socket.on("typing", () => {
    const user = socket.data.user;
    if (user && user.chat) socket.to(user.chat.roomId).emit("typing", { nickname: user.nickname });
  });

  socket.on("stop-typing", () => {
    const user = socket.data.user;
    if (user && user.chat) socket.to(user.chat.roomId).emit("stop-typing");
  });

  socket.on("block-peer", async (callback) => {
    const user = socket.data.user;
    if (!user || !user.chat || !user.chat.peerId) {
      return callback?.({ error: "There is no chat partner to block." });
    }
    try {
      await Block.updateOne(
        { blockerId: user.id, blockedId: user.chat.peerId },
        { $setOnInsert: { blockerId: user.id, blockedId: user.chat.peerId } },
        { upsert: true }
      );
      endChat(user);
      callback?.({ ok: true });
    } catch (error) {
      console.error("Could not block user:", error.message);
      callback?.({ error: "Could not save your block. Please try again." });
    }
  });

  socket.on("report-peer", async (reason, callback) => {
    const user = socket.data.user;
    if (!user || !user.chat || !user.chat.peerId) {
      return callback?.({ error: "There is no chat partner to report." });
    }
    if (!["harassment", "sexual-content", "spam", "other"].includes(reason)) {
      return callback?.({ error: "Choose a valid report reason." });
    }
    user.reportTimes = user.reportTimes || [];
    if (isRateLimited(user.reportTimes, Date.now(), 3, 60_000)) {
      return callback?.({ error: "Please wait a minute before submitting another report." });
    }
    const target = activeUsers.get(user.chat.peerId);
    if (!target) return callback?.({ error: "This chat partner is no longer available." });
    try {
      await Report.create({
        reporterId: user.id,
        reporterNickname: user.nickname,
        targetId: target.id,
        targetNickname: target.nickname,
        reason,
        message: privateRooms.get(user.chat.roomId)?.lastMessageByUser.get(target.id) || ""
      });
      callback?.({ ok: true });
    } catch (error) {
      console.error("Could not save report:", error.message);
      callback?.({ error: "Could not submit your report. Please try again." });
    }
  });

  socket.on("leave-chat", () => endChat(socket.data.user));

  socket.on("exit-session", () => {
    const user = socket.data.user;
    if (!user) return;
    leaveQueue(user);
    endChat(user);
    activeUsers.delete(user.id);
    socket.leave(`cohort:${user.ageGroup}`);
    socket.data.user = null;
    publicStatus(user.ageGroup);
  });

  socket.on("disconnect", () => {
    const user = socket.data.user;
    if (!user) return;
    leaveQueue(user);
    endChat(user);
    activeUsers.delete(user.id);
    publicStatus(user.ageGroup);
  });
});

async function start() {
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is required. Copy .env.example to .env and configure MongoDB Atlas.");
  if (adminToken.length < 32) throw new Error("ADMIN_TOKEN must be at least 32 characters long.");
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10_000 });
  server.listen(port, () => {
    console.log(`MITRA is listening on port ${port}`);
  });
}

if (require.main === module) {
  start().catch((error) => {
    console.error("MITRA could not start:", error.message);
    process.exitCode = 1;
  });
}

module.exports = { app, io, server, start };
