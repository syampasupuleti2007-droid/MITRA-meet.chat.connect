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
const { createRoomCode, isRateLimited, MAX_GROUP_MEMBERS } = require("./src/chat");
const { getSticker } = require("./src/stickers");
const { isValidInviteCode, isValidStickerId, validateEntry, validateGroupName } = require("./src/validation");
const { MAX_SHARED_IMAGE_BYTES, InvalidSharedImageError, sanitizeSharedImage } = require("./src/images");

const app = express();
app.use((req, res, next) => {
  const allowedOrigins = [
    "https://chat-mitra-admin.onrender.com",
    "https://mitra-meet-chat-connect-1.onrender.com",
    "http://localhost:3000",
    "http://localhost:5500",
    "http://127.0.0.1:5500"
  ];
  const origin = req.get("origin");
  if (allowedOrigins.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.vary("Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, x-admin-token");
  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }
  next();
});
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: MAX_SHARED_IMAGE_BYTES + 64 * 1024 });
const port = Number(process.env.PORT) || 3000;
const activeUsers = new Map();
const waitingUsers = new Map([["16-17", []], ["18+", []]]);
const privateRooms = new Map();
const groupRooms = new Map();
const matchingGroups = new Set();
const MAX_PUBLIC_GROUPS_PER_COHORT = 50;
const adminToken = process.env.ADMIN_TOKEN || "";
app.disable("x-powered-by");
app.use(helmet());
app.use(express.json({ limit: "12kb" }));
app.use(express.static(path.join(__dirname, "public")));
app.use("/admin", express.static(path.join(__dirname, "admin")));

app.get("/search", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "search.html"));
});

app.get("/groups", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "groups.html"));
});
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

function verifyAdmin(req, res, next) {
  if (!sameSecret(req.get("x-admin-token"))) {
    return res.status(401).json({ error: "Unauthorized admin access" });
  }
  next();
}

function requireEitherAdmin(req, res, next) {
  if (sameSecret(req.get("x-admin-token"))) return next();
  return requireAdmin(req, res, next);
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
app.post("/api/admin/restrict", requireEitherAdmin, async (req, res) => {
  try {
    const { userId, reason = "Violation", durationHours = 1, reportId } = req.body;

    if (!userId) {
      return res.status(400).json({ error: "userId is required" });
    }

    const hours = Number(durationHours) > 0 ? Number(durationHours) : 1;
    const expiresAt = new Date(Date.now() + hours * 60 * 60 * 1000);
    const normalizedUserId = String(userId).trim();

    const restriction = await Restriction.findOneAndUpdate(
      { userId: normalizedUserId },
      { $set: { reason: String(reason || "Violation").trim(), expiresAt } },
      { upsert: true, new: true, runValidators: true }
    );

    if (reportId && mongoose.isValidObjectId(reportId)) {
      await Report.findByIdAndUpdate(reportId, { status: "restricted" }).catch(() => {});
    }

    const target = activeUsers.get(normalizedUserId);
    if (target) {
      target.socket.emit("restricted", { expiresAt });
      target.socket.disconnect(true);
    }

    return res.status(201).json({ restriction });
  } catch (err) {
    console.error("Restrict error:", err);
    return res.status(500).json({ error: "Failed to restrict user" });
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

function getChatRoom(roomId) {
  return privateRooms.get(roomId) || groupRooms.get(roomId);
}

function getGroupMembers(room) {
  return [...room.members].map((socketId) => {
    const memberSocket = io.sockets.sockets.get(socketId);
    const member = memberSocket && memberSocket.data.user;
    return member ? { key: room.memberKeys.get(socketId), nickname: member.nickname, gender: member.gender } : null;
  }).filter(Boolean);
}

function getGroupState(room, socketId) {
  return {
    id: room.id,
    name: room.name,
    capacity: MAX_GROUP_MEMBERS,
    members: getGroupMembers(room),
    memberKey: room.memberKeys.get(socketId)
  };
}

function emitGroupState(room) {
  for (const socketId of room.members) {
    const memberSocket = io.sockets.sockets.get(socketId);
    if (memberSocket) memberSocket.emit("group-state", getGroupState(room, socketId));
  }
}

function getPublicGroups(ageGroup) {
  return [...groupRooms.values()]
    .filter((room) => room.ageGroup === ageGroup)
    .map((room) => ({
      id: room.id,
      name: room.name,
      count: room.members.size + room.pendingMembers.size,
      capacity: MAX_GROUP_MEMBERS
    }))
    .sort((first, second) => first.name.localeCompare(second.name));
}

function publishPublicGroups(ageGroup) {
  io.to(`cohort:${ageGroup}`).emit("group-list-update", { groups: getPublicGroups(ageGroup) });
}

function endChat(user, notify = true) {
  if (!user || !user.chat) return;
  const roomId = user.chat.roomId;
  const group = groupRooms.get(roomId);
  if (group) {
    const memberSocketId = user.socket.id;
    group.members.delete(memberSocketId);
    group.memberKeys.delete(memberSocketId);
    user.chat = null;
    user.socket.leave(roomId);
    if (notify) user.socket.to(roomId).emit("group-member-left", { nickname: user.nickname });
    if (group.members.size === 0 && group.pendingMembers.size === 0) {
      groupRooms.delete(roomId);
    } else {
      emitGroupState(group);
    }
    publishPublicGroups(group.ageGroup);
    return;
  }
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
  user.socket.leave(roomId);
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
      firstSocket.emit("matched", { nickname: secondSocket.data.user.nickname, gender: secondSocket.data.user.gender });
      secondSocket.emit("matched", { nickname: firstSocket.data.user.nickname, gender: firstSocket.data.user.gender });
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
      const { nickname, sessionId, ageGroup, gender } = result.value;
      const existing = activeUsers.get(sessionId);
      if (existing) return callback?.({ error: "This session is already connected elsewhere." });
      const restriction = await Restriction.findOne({ userId: sessionId, expiresAt: { $gt: new Date() } }).lean();
      if (restriction) {
        return callback?.({ error: `Access is restricted until ${restriction.expiresAt.toISOString()}.` });
      }

      const user = { id: sessionId, nickname, ageGroup, gender, socket, chat: null, messageTimes: [] };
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

  socket.on("list-groups", (callback) => {
    const user = socket.data.user;
    if (!user) return callback?.({ error: "Enter a nickname first." });
    callback?.({ groups: getPublicGroups(user.ageGroup) });
  });

  socket.on("create-group", async (value, callback) => {
    const user = socket.data.user;
    const reject = (message) => {
      if (callback) callback({ error: message });
      else socket.emit("chat-error", { message });
    };
    if (!user) return reject("Enter a nickname before creating a group.");
    const result = validateGroupName(value);
    if (result.error) return reject(result.error);
    const checkedName = checkMessage(result.value);
    if (!checkedName.ok) return reject(checkedName.error);
    user.roomCreationTimes = user.roomCreationTimes || [];
    if (isRateLimited(user.roomCreationTimes, Date.now(), 4, 60_000)) {
      return reject("Please wait a minute before creating another room.");
    }
    if ([...groupRooms.values()].filter((room) => room.ageGroup === user.ageGroup).length >= MAX_PUBLIC_GROUPS_PER_COHORT) {
      return reject("There are too many active groups right now. Try again later.");
    }

    if (user.chat) endChat(user);
    leaveQueue(user);
    const roomId = `group-${crypto.randomUUID()}`;
    const room = {
      id: roomId,
      mode: "group",
      name: checkedName.text,
      ageGroup: user.ageGroup,
      members: new Set([socket.id]),
      memberKeys: new Map([[socket.id, crypto.randomBytes(9).toString("base64url")]]),
      pendingMembers: new Map(),
      lastMessageByUser: new Map()
    };
    groupRooms.set(roomId, room);
    user.chat = { roomId, peerId: null, mode: "group" };
    try {
      await socket.join(roomId);
      const state = getGroupState(room, socket.id);
      callback?.({ ok: true, group: state });
      emitGroupState(room);
      publishPublicGroups(user.ageGroup);
    } catch (error) {
      groupRooms.delete(roomId);
      room.members.clear();
      room.memberKeys.clear();
      user.chat = null;
      console.error("Could not create public group:", error.message);
      reject("Could not create this group. Please try again.");
    }
  });

  socket.on("join-group", async (roomId, callback) => {
    const user = socket.data.user;
    const reject = (message) => {
      if (callback) callback({ error: message });
      else socket.emit("chat-error", { message });
    };
    if (!user) return reject("Enter a nickname before joining a group.");
    if (typeof roomId !== "string" || roomId.length > 80) return reject("That group is not available.");
    const room = groupRooms.get(roomId);
    if (!room || room.ageGroup !== user.ageGroup) return reject("That group is not available in your age group.");
    if (room.members.has(socket.id)) {
      return callback?.({ ok: true, group: getGroupState(room, socket.id) });
    }
    if (room.members.size + room.pendingMembers.size >= MAX_GROUP_MEMBERS) {
      return reject("This group is full.");
    }
    user.groupJoinTimes = user.groupJoinTimes || [];
    if (isRateLimited(user.groupJoinTimes, Date.now(), 12, 60_000)) {
      return reject("Please wait before joining another group.");
    }

    room.pendingMembers.set(socket.id, user);
    let joined = false;
    try {
      const participantIds = [...room.members, ...room.pendingMembers.keys()]
        .filter((memberSocketId) => memberSocketId !== socket.id);
      const blocked = await Promise.all(participantIds.map(async (memberSocketId) => {
        const memberSocket = io.sockets.sockets.get(memberSocketId);
        const member = memberSocket && memberSocket.data.user;
        return member ? areBlocked(user.id, member.id) : false;
      }));
      if (blocked.some(Boolean)) return reject("You cannot join a group with someone you have blocked.");
      if (groupRooms.get(room.id) !== room || !socket.connected || socket.data.user !== user) {
        return reject("That group is no longer available.");
      }
      if (room.members.size + room.pendingMembers.size > MAX_GROUP_MEMBERS) {
        return reject("This group is full.");
      }

      if (user.chat) endChat(user);
      leaveQueue(user);
      room.pendingMembers.delete(socket.id);
      room.members.add(socket.id);
      room.memberKeys.set(socket.id, crypto.randomBytes(9).toString("base64url"));
      user.chat = { roomId: room.id, peerId: null, mode: "group" };
      await socket.join(room.id);
      joined = true;
      callback?.({ ok: true, group: getGroupState(room, socket.id) });
      socket.to(room.id).emit("group-member-joined", { nickname: user.nickname, gender: user.gender });
      emitGroupState(room);
      publishPublicGroups(room.ageGroup);
    } catch (error) {
      if (user.chat && user.chat.roomId === room.id) endChat(user, false);
      console.error("Could not join public group:", error.message);
      reject("Could not join this group. Please try again.");
    } finally {
      room.pendingMembers.delete(socket.id);
      if (!joined && room.members.size === 0 && room.pendingMembers.size === 0 && groupRooms.get(room.id) === room) {
        groupRooms.delete(room.id);
        publishPublicGroups(room.ageGroup);
      }
    }
  });

  socket.on("leave-group", (callback) => {
    const user = socket.data.user;
    if (!user || !user.chat || user.chat.mode !== "group") {
      return callback?.({ error: "You are not in a group chat." });
    }
    endChat(user);
    callback?.({ ok: true });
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
      socket.emit("matched", { nickname: ownerSocket.data.user.nickname, gender: ownerSocket.data.user.gender });
      ownerSocket.emit("matched", { nickname: user.nickname, gender: user.gender });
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
    const room = getChatRoom(user.chat.roomId);
    if (!room || !room.members.has(socket.id)) return reject("This chat has ended.");
    room.lastMessageByUser.set(user.id, checked.text);
    const message = {
      nickname: user.nickname,
      gender: user.gender,
      text: checked.text,
      time: new Date().toISOString()
    };
    if (room.mode === "group") message.memberKey = room.memberKeys.get(socket.id);
    socket.to(room.id).emit("message", message);
    callback?.({ ok: true });
  });

  socket.on("sticker", (stickerId, callback) => {
    const user = socket.data.user;
    const reject = (message) => {
      if (callback) callback({ error: message });
      else socket.emit("chat-error", { message });
    };
    if (!user || !user.chat) return reject("Join a chat before sending a sticker.");
    if (isRateLimited(user.messageTimes)) return reject("Slow down a little before sending another sticker.");
    if (!isValidStickerId(stickerId)) return reject("That sticker is not available.");
    const room = getChatRoom(user.chat.roomId);
    if (!room || !room.members.has(socket.id)) return reject("This chat has ended.");

    const sticker = getSticker(stickerId);
    room.lastMessageByUser.set(user.id, `[Sticker: ${sticker.label}]`);
    const payload = {
      nickname: user.nickname,
      gender: user.gender,
      stickerId: sticker.id,
      time: new Date().toISOString()
    };
    if (room.mode === "group") payload.memberKey = room.memberKeys.get(socket.id);
    socket.to(room.id).emit("sticker", payload);
    callback?.({ ok: true });
  });

  socket.on("photo", async (image, callback) => {
    const user = socket.data.user;
    const reject = (message) => {
      if (callback) callback({ error: message });
      else socket.emit("chat-error", { message });
    };
    if (!user || !user.chat) return reject("Join a chat before sending a photo.");
    if (isRateLimited(user.messageTimes)) return reject("Slow down a little before sending another photo.");
    const room = getChatRoom(user.chat.roomId);
    if (!room || !room.members.has(socket.id)) return reject("This chat has ended.");

    try {
      const imageDataUrl = await sanitizeSharedImage(image);
      if (!user.chat || user.chat.roomId !== room.id || getChatRoom(room.id) !== room || !room.members.has(socket.id)) {
        return reject("This chat has ended.");
      }

      room.lastMessageByUser.set(user.id, "[Photo shared; image not stored]");
      const payload = {
        nickname: user.nickname,
        gender: user.gender,
        imageDataUrl,
        time: new Date().toISOString()
      };
      if (room.mode === "group") payload.memberKey = room.memberKeys.get(socket.id);
      socket.to(room.id).emit("photo", payload);
      callback?.({ ok: true, imageDataUrl });
    } catch (error) {
      if (error instanceof InvalidSharedImageError) return reject(error.message);
      console.error("Could not process shared photo:", error.message);
      reject("Could not process this photo. Please try another image.");
    }
  });

  socket.on("typing", () => {
    const user = socket.data.user;
    if (user && user.chat) socket.to(user.chat.roomId).emit("typing", { nickname: user.nickname });
  });

  socket.on("stop-typing", () => {
    const user = socket.data.user;
    if (user && user.chat) socket.to(user.chat.roomId).emit("stop-typing");
  });

  socket.on("block-peer", async (targetKey, callback) => {
    if (typeof targetKey === "function") {
      callback = targetKey;
      targetKey = "";
    }
    const user = socket.data.user;
    if (!user || !user.chat) return callback?.({ error: "There is no chat partner to block." });
    let targetId = user.chat.peerId;
    const group = groupRooms.get(user.chat.roomId);
    if (group) {
      const targetSocketId = [...group.memberKeys.entries()]
        .find(([memberSocketId, key]) => key === targetKey && memberSocketId !== socket.id)?.[0];
      const targetSocket = targetSocketId && io.sockets.sockets.get(targetSocketId);
      if (!targetSocket || !targetSocket.data.user) {
        return callback?.({ error: "Choose an available group member to block." });
      }
      targetId = targetSocket.data.user.id;
    }
    if (!targetId) return callback?.({ error: "There is no chat partner to block." });
    try {
      await Block.updateOne(
        { blockerId: user.id, blockedId: targetId },
        { $setOnInsert: { blockerId: user.id, blockedId: targetId } },
        { upsert: true }
      );
      endChat(user);
      callback?.({ ok: true, leftGroup: Boolean(group) });
    } catch (error) {
      console.error("Could not block user:", error.message);
      callback?.({ error: "Could not save your block. Please try again." });
    }
  });

  socket.on("report-peer", async (payload, callback) => {
    const user = socket.data.user;
    if (!user || !user.chat) return callback?.({ error: "There is no chat partner to report." });
    const reason = typeof payload === "string" ? payload : payload?.reason;
    const targetKey = typeof payload === "object" && payload ? payload.targetKey : "";
    if (!["harassment", "sexual-content", "spam", "other"].includes(reason)) {
      return callback?.({ error: "Choose a valid report reason." });
    }
    user.reportTimes = user.reportTimes || [];
    if (isRateLimited(user.reportTimes, Date.now(), 3, 60_000)) {
      return callback?.({ error: "Please wait a minute before submitting another report." });
    }
    const group = groupRooms.get(user.chat.roomId);
    let targetId = user.chat.peerId;
    if (group) {
      const targetSocketId = [...group.memberKeys.entries()]
        .find(([memberSocketId, key]) => key === targetKey && memberSocketId !== socket.id)?.[0];
      const targetSocket = targetSocketId && io.sockets.sockets.get(targetSocketId);
      targetId = targetSocket && targetSocket.data.user && targetSocket.data.user.id;
    }
    if (!targetId) return callback?.({ error: "Choose an available chat member to report." });
    const target = activeUsers.get(targetId);
    if (!target) return callback?.({ error: "This chat partner is no longer available." });
    try {
      const room = getChatRoom(user.chat.roomId);
      await Report.create({
        reporterId: user.id,
        reporterNickname: user.nickname,
        targetId: target.id,
        targetNickname: target.nickname,
        reason,
        message: room?.lastMessageByUser.get(target.id) || ""
      });
      callback?.({ ok: true });
    } catch (error) {
      console.error("Could not save report:", error.message);
      callback?.({ error: "Could not submit your report. Please try again." });
    }
  });

  socket.on("leave-chat", (callback) => {
    endChat(socket.data.user);
    callback?.({ ok: true });
  });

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

app.post("/api/admin/login", (req, res) => {
  const { password } = req.body || {};
  if (sameSecret(password)) {
    return res.json({ success: true, token: adminToken });
  }
  res.status(401).json({ success: false, message: "Invalid admin password" });
});

app.get("/api/admin/overview", verifyAdmin, async (req, res) => {
  try {
    const reports = await Report.find().sort({ createdAt: -1 }).limit(50);
    const activeRestrictionFilter = { expiresAt: { $gt: new Date() } };
    const restrictions = await Restriction.find(activeRestrictionFilter).sort({ createdAt: -1 }).limit(50);
    const blocks = await Block.find().sort({ createdAt: -1 }).limit(50);

    res.json({
      stats: {
        totalReports: await Report.countDocuments(),
        activeRestrictions: await Restriction.countDocuments(activeRestrictionFilter),
        totalBlocks: await Block.countDocuments(),
      },
      reports,
      restrictions,
      blocks,
    });
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch moderation data" });
  }
});



app.delete("/api/admin/restriction/:id", verifyAdmin, async (req, res) => {
  try {
    await Restriction.findByIdAndDelete(req.params.id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "Failed to remove restriction" });
  }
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