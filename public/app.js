(() => {
  const socket = io();
  const $ = (selector) => document.querySelector(selector);
  const entryForm = $("#entry-form");
  const nicknameInput = $("#nickname");
  const entryError = $("#entry-error");
  const chatSection = $("#chat-experience");
  const entryCard = $("#entry-card");
  const modeCard = $("#mode-card");
  const groupPage = $("#group-page");
  const groupList = $("#group-list");
  const groupMemberTarget = $("#group-member-target");
  const messageInput = $("#message-input");
  const photoInput = $("#photo-input");
  const photoButton = $("#photo-button");
  const messages = $("#messages");
  const typingIndicator = $("#typing-indicator");
  const stickerPicker = $("#sticker-picker");
  const reportModal = $("#report-modal");
  const inviteModal = $("#invite-modal");
  const sessionStorageKey = "mitra-session-id";
  const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
  const PHOTO_DATA_URL_PATTERN = /^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/;
  const STICKERS = [
    { id: "wave", label: "Wave hello" },
    { id: "heart", label: "Heart" },
    { id: "sparkle", label: "Sparkles" },
    { id: "coffee", label: "Coffee break" },
    { id: "plant", label: "Little plant" },
    { id: "rainbow", label: "Rainbow" }
  ];
  const STICKER_BY_ID = new Map(STICKERS.map((sticker) => [sticker.id, sticker]));
  const GENDER_LABELS = Object.freeze({
    male: "Male",
    female: "Female",
    transgender: "Transgender",
    "prefer-not-to-say": "Prefer not to say"
  });
  let nickname = "";
  let ageGroup = "";
  let gender = "";
  let partner = "";
  let typingTimer;
  let toastTimer;
  let matched = false;
  let conversationVersion = 0;
  let activeGroupRoomId = "";
  let activeGroupName = "";
  let activeGroupMemberKey = "";

  function getSessionId() {
    let value = localStorage.getItem(sessionStorageKey);
    if (!value) {
      value = crypto.randomUUID().replace(/-/g, "");
      localStorage.setItem(sessionStorageKey, value);
    }
    return value;
  }

  function genderLabel(identity) {
    return GENDER_LABELS[identity] || "";
  }

  function setPeerGender(identity) {
    const element = $("#peer-gender");
    const label = genderLabel(identity);
    element.textContent = label;
    element.hidden = !label;
  }

  function toast(message, duration = 3000) {
    const element = $("#global-toast");
    element.textContent = message;
    element.classList.add("visible");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => element.classList.remove("visible"), duration);
  }

  function hideStickerPicker() {
    stickerPicker.hidden = true;
    $("#sticker-picker-button").setAttribute("aria-expanded", "false");
  }

  function escapeText(text) {
    return String(text).replace(/[&<>"']/g, (character) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
    })[character]);
  }

  function setChatControls(enabled) {
    messageInput.disabled = !enabled;
    $("#send-button").disabled = !enabled;
    photoButton.disabled = !enabled;
    $("#sticker-picker-button").disabled = !enabled;
    const isGroup = Boolean(activeGroupRoomId);
    $("#invite-button").hidden = isGroup;
    $("#group-leave-button").hidden = !isGroup;
    $("#rail-room-button").hidden = isGroup;
    $("#group-member-tools").hidden = !isGroup;
    groupMemberTarget.disabled = !enabled || !isGroup;
    const canTargetMember = !isGroup || Boolean(groupMemberTarget.value);
    $("#report-button").disabled = !enabled || !canTargetMember;
    $("#block-button").disabled = !enabled || !canTargetMember;
    if (!enabled) hideStickerPicker();
  }

  function clearConversation() {
    conversationVersion += 1;
    activeGroupRoomId = "";
    activeGroupName = "";
    activeGroupMemberKey = "";
    groupMemberTarget.value = "";
    messages.replaceChildren();
    messageInput.value = "";
    messageInput.style.height = "auto";
    $("#character-count").textContent = "0 / 1000";
    partner = "";
    matched = false;
    setChatControls(false);
    $("#peer-name").textContent = "Waiting for someone";
    $("#peer-status").textContent = "Not connected";
    $("#peer-avatar").textContent = "?";
    setPeerGender("");
    $("#conversation-title").textContent = "Your conversation";
    $("#conversation-subtitle").textContent = "A new connection is just around the corner.";
    $("#chat-mode-label").textContent = "Ready when you are";
    $("#sidebar-chat-label").textContent = "YOUR CONVERSATION";
    $("#report-button").disabled = true;
    $("#block-button").disabled = true;
    typingIndicator.hidden = true;
    showWelcome();
  }

  function showWelcome() {
    const existing = $("#welcome-message");
    if (existing) existing.remove();
    const card = document.createElement("div");
    card.className = "welcome-message";
    card.id = "welcome-message";
    card.innerHTML = '<div class="welcome-orb">✳</div><h3>Every good chat starts somewhere.</h3><p>Say hello to a new connection, or make a private room and invite a friend.</p><button class="primary-button compact-button" id="find-match-button" type="button">Find someone to chat with <span aria-hidden="true">→</span></button>';
    messages.append(card);
    $("#find-match-button").addEventListener("click", findMatch);
  }

  function renderGroupList(groups) {
    groupList.replaceChildren();
    if (!groups.length) {
      const empty = document.createElement("p");
      empty.className = "group-empty";
      empty.textContent = "No open groups yet. Create one to get the conversation started.";
      groupList.append(empty);
      $("#group-list-status").textContent = "No open groups";
      return;
    }

    groups.forEach((group) => {
      const card = document.createElement("article");
      card.className = "group-room-card";
      const heading = document.createElement("div");
      heading.className = "group-room-heading";
      const name = document.createElement("h4");
      name.textContent = group.name;
      const count = document.createElement("span");
      count.textContent = `${group.count}/${group.capacity}`;
      heading.append(name, count);

      const description = document.createElement("p");
      description.textContent = "Public · same age group";
      const joinButton = document.createElement("button");
      joinButton.type = "button";
      joinButton.className = "group-join-button";
      joinButton.textContent = group.count >= group.capacity ? "Full" : "Join group";
      joinButton.disabled = group.count >= group.capacity;
      joinButton.addEventListener("click", () => joinGroup(group.id));
      card.append(heading, description, joinButton);
      groupList.append(card);
    });
    $("#group-list-status").textContent = `${groups.length} ${groups.length === 1 ? "open group" : "open groups"}`;
  }

  function loadGroupList() {
    $("#group-list-status").textContent = "Refreshing…";
    socket.timeout(10_000).emit("list-groups", (error, response) => {
      if (error || response?.error) {
        $("#group-list-status").textContent = "Could not load groups";
        toast(response?.error || "Could not load groups. Check your connection and try again.");
        return;
      }
      renderGroupList(Array.isArray(response.groups) ? response.groups : []);
    });
  }

  function openGroupDirectory() {
    modeCard.hidden = true;
    chatSection.hidden = true;
    groupPage.hidden = false;
    $("#group-age-label").textContent = ageGroup;
    groupPage.scrollIntoView({ behavior: "smooth", block: "start" });
    loadGroupList();
  }

  function updateGroupMembers(group) {
    if (!Array.isArray(group.members)) return;
    const selectedKey = groupMemberTarget.value;
    groupMemberTarget.replaceChildren();
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Choose a member";
    groupMemberTarget.append(placeholder);

    group.members
      .filter((member) => member.key !== activeGroupMemberKey)
      .forEach((member) => {
        const option = document.createElement("option");
        option.value = member.key;
        const label = genderLabel(member.gender);
        option.textContent = label ? `${member.nickname} · ${label}` : member.nickname;
        groupMemberTarget.append(option);
      });
    if ([...groupMemberTarget.options].some((option) => option.value === selectedKey)) {
      groupMemberTarget.value = selectedKey;
    }
    $("#peer-status").textContent = `${group.members.length} ${group.members.length === 1 ? "member" : "members"}`;
    $("#online-summary").textContent = `${group.members.length}/${group.capacity} members`;
    setChatControls(matched);
  }

  function openGroupChat(group) {
    if (!group || typeof group.id !== "string" || typeof group.name !== "string" || typeof group.memberKey !== "string") {
      toast("Could not open this group. Please try again.");
      return;
    }
    const entering = activeGroupRoomId !== group.id;
    if (entering) {
      clearConversation();
      activeGroupRoomId = group.id;
      activeGroupName = group.name;
      activeGroupMemberKey = group.memberKey;
      matched = true;
      modeCard.hidden = true;
      groupPage.hidden = true;
      chatSection.hidden = false;
      $("#sidebar-chat-label").textContent = "GROUP CHAT";
      $("#peer-name").textContent = group.name;
      $("#peer-avatar").textContent = group.name.slice(0, 1).toUpperCase();
      $("#conversation-title").textContent = group.name;
      $("#conversation-subtitle").textContent = "A public group in your selected age group.";
      $("#chat-mode-label").textContent = "Group chat";
      $("#welcome-message")?.remove();
      setChatControls(true);
      addMessage({
        sender: "MITRA",
        text: `You joined ${group.name}. Be kind, and remember group members can save or screenshot messages.`,
        time: new Date().toISOString(),
        mine: false
      });
    } else {
      activeGroupName = group.name;
      activeGroupMemberKey = group.memberKey;
    }
    $("#conversation-title").textContent = activeGroupName;
    updateGroupMembers(group);
    if (entering) chatSection.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function joinGroup(groupId) {
    socket.timeout(15_000).emit("join-group", groupId, (error, response) => {
      if (error || response?.error) {
        toast(response?.error || "Could not join this group. Check your connection and try again.");
        loadGroupList();
        return;
      }
      openGroupChat(response.group);
    });
  }

  function leaveGroup() {
    socket.timeout(10_000).emit("leave-group", (error, response) => {
      if (error || response?.error) {
        toast(response?.error || "Could not leave this group. Please try again.");
        return;
      }
      matched = false;
      clearConversation();
      groupPage.hidden = false;
      modeCard.hidden = true;
      loadGroupList();
      groupPage.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  function addMessage({ sender, text, time, mine, stickerId, photoDataUrl, gender: senderGender }) {
    const row = document.createElement("div");
    row.className = `message-row ${mine ? "mine" : "theirs"}`;
    const initials = escapeText((sender || "?").slice(0, 1).toUpperCase());
    const safeSender = escapeText(sender);
    const safeGender = genderLabel(senderGender);
    const genderBadge = safeGender ? `<span class="gender-badge message-gender">${escapeText(safeGender)}</span>` : "";
    const safeText = escapeText(text).replace(/\n/g, "<br>");
    const sticker = stickerId ? STICKER_BY_ID.get(stickerId) : null;
    const hasPhoto = photoDataUrl !== undefined && photoDataUrl !== null;
    if (stickerId && !sticker) {
      toast("An unsupported sticker could not be displayed.");
      return;
    }
    if (hasPhoto && (typeof photoDataUrl !== "string" || photoDataUrl.length > 560_000 || !PHOTO_DATA_URL_PATTERN.test(photoDataUrl))) {
      toast("An unsupported photo could not be displayed.");
      return;
    }
    const timeLabel = new Date(time).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    const content = sticker
      ? `<img class="sticker-message" src="/stickers/${sticker.id}.svg" alt="${escapeText(sticker.label)} sticker">`
      : hasPhoto ? "" : safeText;
    row.innerHTML = `<span class="avatar ${mine ? "avatar-you" : "avatar-peer"}">${initials}</span><div class="message-content"><div class="message-meta"><strong>${safeSender}</strong>${genderBadge}<time>${escapeText(timeLabel)}</time></div><div class="message-bubble${sticker ? " sticker-bubble" : ""}">${content}</div></div>`;
    if (hasPhoto) {
      const bubble = row.querySelector(".message-bubble");
      bubble.classList.add("photo-bubble");
      const image = document.createElement("img");
      image.className = "shared-photo";
      image.src = photoDataUrl;
      image.alt = "Photo shared in chat";
      bubble.append(image);
    }
    messages.append(row);
    messages.scrollTop = messages.scrollHeight;
  }

  function findMatch() {
    if (!matched) {
      clearConversation();
      $("#welcome-message")?.remove();
      $("#chat-mode-label").textContent = "Finding a conversation…";
      const searching = document.createElement("div");
      searching.className = "searching-card";
      searching.id = "searching-card";
      searching.innerHTML = '<span class="searching-spinner"></span><strong>Looking for your person</strong><p>We’re finding someone in your age group.</p><button id="cancel-search" class="text-button" type="button">Cancel search</button>';
      messages.append(searching);
      $("#cancel-search").addEventListener("click", () => socket.emit("cancel-search"));
      socket.emit("find-match");
    } else {
      socket.emit("leave-chat");
      clearConversation();
      findMatch();
    }
  }

  function onMatched(data) {
    conversationVersion += 1;
    activeGroupRoomId = "";
    activeGroupName = "";
    activeGroupMemberKey = "";
    matched = true;
    partner = data.nickname;
    $("#searching-card")?.remove();
    $("#welcome-message")?.remove();
    $("#peer-name").textContent = partner;
    setPeerGender(data.gender);
    $("#peer-status").textContent = "Here with you";
    $("#peer-avatar").textContent = partner.slice(0, 1).toUpperCase();
    $("#conversation-title").textContent = `You & ${partner}`;
    $("#conversation-subtitle").textContent = "A new connection. Make it a good one.";
    $("#chat-mode-label").textContent = "You’re connected";
    $("#sidebar-chat-label").textContent = "YOUR CONVERSATION";
    setChatControls(true);
    messageInput.focus();
    addMessage({ sender: "MITRA", text: `You’re connected with ${partner}. Say hello, and remember to keep personal details private.`, time: new Date().toISOString(), mine: false });
  }

  function displayIncoming(data) {
    const mine = Boolean(activeGroupRoomId && data.memberKey === activeGroupMemberKey);
    addMessage({ sender: data.nickname, gender: data.gender, text: data.text, time: data.time, mine });
  }

  function sendMessage() {
    const text = messageInput.value.trim();
    if (!text || messageInput.disabled) return;
    socket.emit("message", text, (response) => {
      if (response?.error) {
        toast(response.error);
        return;
      }
      addMessage({ sender: nickname, gender, text, time: new Date().toISOString(), mine: true });
      messageInput.value = "";
      messageInput.style.height = "auto";
      $("#character-count").textContent = "0 / 1000";
      socket.emit("stop-typing");
    });
  }

  function sendSticker(stickerId) {
    const sticker = STICKER_BY_ID.get(stickerId);
    if (!sticker || $("#sticker-picker-button").disabled) return;

    socket.emit("sticker", stickerId, (response) => {
      if (response?.error) {
        toast(response.error);
        return;
      }
      addMessage({
        sender: nickname,
        gender,
        text: sticker.label,
        time: new Date().toISOString(),
        mine: true,
        stickerId
      });
    });
    hideStickerPicker();
  }

  async function sendPhoto(file) {
    if (!matched || photoButton.disabled || !socket.connected) {
      toast("Connect to a chat before sending a photo.");
      return;
    }
    if (!file || file.size === 0 || file.size > MAX_PHOTO_BYTES) {
      toast("Choose a photo smaller than 2 MB.");
      return;
    }
    if (file.type && !["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      toast("Choose a JPEG, PNG, or WebP photo.");
      return;
    }
    if (!window.confirm("Send this photo to everyone in this chat? MITRA does not automatically scan photos. Explicit or sexual images are not allowed. The photo will be compressed, have its metadata removed, and not be stored by MITRA, but recipients may save or screenshot it.")) {
      return;
    }

    const version = conversationVersion;
    photoButton.disabled = true;
    photoButton.setAttribute("aria-busy", "true");
    try {
      const image = new Uint8Array(await file.arrayBuffer());
      if (!matched || version !== conversationVersion) {
        photoButton.disabled = !matched;
        photoButton.removeAttribute("aria-busy");
        toast("Your chat ended before the photo could be sent.");
        return;
      }

      socket.timeout(15_000).emit("photo", image, (error, response) => {
        photoButton.disabled = !matched;
        photoButton.removeAttribute("aria-busy");
        if (error) {
          toast("Photo sending timed out. Check your connection and try again.");
          return;
        }
        if (response?.error) {
          toast(response.error);
          return;
        }
        if (!matched || version !== conversationVersion) {
          toast("Your chat ended before the photo could be displayed.");
          return;
        }
        if (typeof response?.imageDataUrl !== "string") {
          toast("The photo could not be displayed.");
          return;
        }
        addMessage({
          sender: nickname,
          gender,
          text: "Photo shared",
          time: new Date().toISOString(),
          mine: true,
          photoDataUrl: response.imageDataUrl
        });
      });
    } catch (error) {
      photoButton.disabled = !matched;
      photoButton.removeAttribute("aria-busy");
      console.error("Could not read selected photo:", error.message);
      toast("Could not read this photo. Please choose another one.");
    }
  }

  function buildStickerPicker() {
    const grid = $("#sticker-grid");
    STICKERS.forEach((sticker) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "sticker-choice";
      button.setAttribute("aria-label", `Send ${sticker.label} sticker`);

      const image = document.createElement("img");
      image.src = `/stickers/${sticker.id}.svg`;
      image.alt = "";

      const label = document.createElement("span");
      label.textContent = sticker.label;
      button.append(image, label);
      button.addEventListener("click", () => sendSticker(sticker.id));
      grid.append(button);
    });
  }

  buildStickerPicker();

  function enter(payload) {
    socket.emit("enter", payload, (response) => {
      if (!response || response.error) {
        entryError.textContent = response?.error || "Could not start MITRA. Please try again.";
        entryError.hidden = false;
        return;
      }
      nickname = payload.nickname;
      ageGroup = payload.ageGroup;
      gender = payload.gender;
      entryError.hidden = true;
      entryCard.hidden = true;
      modeCard.hidden = true;
      groupPage.hidden = true;
      chatSection.hidden = false;
      $("#my-nickname").textContent = nickname;
      $("#my-avatar").textContent = nickname.slice(0, 1).toUpperCase();
      $("#my-age-group").textContent = `Age group ${ageGroup} · ${genderLabel(gender)}`;
      const invite = new URLSearchParams(location.search).get("room");
      if (invite) {
        socket.emit("join-room", invite);
        history.replaceState(null, "", location.pathname);
      } else {
        chatSection.hidden = true;
        modeCard.hidden = false;
      }
      (invite ? chatSection : modeCard).scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  nicknameInput.addEventListener("input", () => {
    $("#nickname-count").textContent = `${nicknameInput.value.length}/20`;
    entryError.hidden = true;
  });

  entryForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = new FormData(entryForm);
    enter({
      nickname: data.get("nickname").trim(),
      ageGroup: data.get("ageGroup"),
      gender: data.get("gender"),
      sessionId: getSessionId()
    });
  });

  socket.on("connect", () => {
    if (nickname && ageGroup) {
      clearConversation();
      enter({ nickname, ageGroup, gender, sessionId: getSessionId() });
    }
  });
  socket.on("matched", onMatched);
  socket.on("group-state", openGroupChat);
  socket.on("group-list-update", (data) => {
    if (data && Array.isArray(data.groups)) renderGroupList(data.groups);
  });
  socket.on("group-member-joined", (data) => {
    if (activeGroupRoomId && data && typeof data.nickname === "string") {
      const label = genderLabel(data.gender);
      const member = label ? `${data.nickname} · ${label}` : data.nickname;
      addMessage({ sender: "MITRA", text: `${member} joined the group.`, time: new Date().toISOString(), mine: false });
    }
  });
  socket.on("group-member-left", (data) => {
    if (activeGroupRoomId && data && typeof data.nickname === "string") {
      addMessage({ sender: "MITRA", text: `${data.nickname} left the group.`, time: new Date().toISOString(), mine: false });
    }
  });
  socket.on("message", displayIncoming);
  socket.on("sticker", (data) => {
    if (!data || !STICKER_BY_ID.has(data.stickerId)) {
      toast("An unsupported sticker was received.");
      return;
    }
    const sticker = STICKER_BY_ID.get(data.stickerId);
    addMessage({
      sender: data.nickname,
      gender: data.gender,
      text: sticker.label,
      time: data.time,
      mine: Boolean(activeGroupRoomId && data.memberKey === activeGroupMemberKey),
      stickerId: data.stickerId
    });
  });
  socket.on("photo", (data) => {
    if (!matched || !data || typeof data.nickname !== "string" || typeof data.time !== "string" || typeof data.imageDataUrl !== "string") {
      toast("An unsupported photo was received.");
      return;
    }
    addMessage({
      sender: data.nickname,
      gender: data.gender,
      text: "Photo shared",
      time: data.time,
      mine: Boolean(activeGroupRoomId && data.memberKey === activeGroupMemberKey),
      photoDataUrl: data.imageDataUrl
    });
  });
  socket.on("searching", () => { $("#chat-mode-label").textContent = "Looking for someone…"; });
  socket.on("search-cancelled", () => { $("#searching-card")?.remove(); $("#chat-mode-label").textContent = "Ready when you are"; showWelcome(); });
  socket.on("chat-error", (data) => toast(data.message));
  socket.on("typing", (data) => {
    $("#typing-label").textContent = `${data.nickname} is typing`;
    typingIndicator.hidden = false;
    window.clearTimeout(typingTimer);
    typingTimer = window.setTimeout(() => { typingIndicator.hidden = true; }, 2500);
  });
  socket.on("stop-typing", () => { typingIndicator.hidden = true; });
  socket.on("peer-left", () => {
    conversationVersion += 1;
    const disconnectedName = partner || $("#peer-name").textContent;
    matched = false;
    partner = "";
    setChatControls(false);
    $("#peer-name").textContent = disconnectedName;
    $("#peer-status").textContent = "Disconnected";
    $("#peer-avatar").textContent = disconnectedName.slice(0, 1).toUpperCase();
    $("#conversation-title").textContent = "Friend disconnected";
    $("#conversation-subtitle").textContent = "This conversation has ended. You can meet someone new whenever you're ready.";
    $("#chat-mode-label").textContent = "Friend disconnected";
    addMessage({
      sender: "MITRA",
      text: `${disconnectedName} disconnected. You can start a new conversation whenever you're ready.`,
      time: new Date().toISOString(),
      mine: false
    });
    toast(`${disconnectedName} disconnected.`);
    showWelcome();
    messages.scrollTop = messages.scrollHeight;
  });
  socket.on("room-expired", () => {
    $("#chat-mode-label").textContent = "Private room expired";
    toast("This invite room expired after 10 minutes.");
    showWelcome();
  });
  socket.on("room-created", ({ code }) => {
    const link = new URL(location.href);
    link.search = "";
    link.searchParams.set("room", code);
    $("#invite-link").value = link.toString();
    inviteModal.showModal();
    $("#chat-mode-label").textContent = "Private room · waiting for your guest";
  });
  socket.on("online-count", ({ ageGroup: group, count }) => {
    if (group === ageGroup) $("#online-summary").textContent = `${count} ${count === 1 ? "person" : "people"} around`;
  });
  socket.on("restricted", ({ expiresAt }) => {
    toast(`Access restricted until ${new Date(expiresAt).toLocaleTimeString()}.`, 7000);
    chatSection.hidden = true;
    groupPage.hidden = true;
    modeCard.hidden = true;
    entryCard.hidden = false;
  });
  socket.on("disconnect", () => {
    if (nickname) toast("Connection lost. Reconnecting…");
  });

  $("#search-person-button").addEventListener("click", () => {
    modeCard.hidden = true;
    groupPage.hidden = true;
    chatSection.hidden = false;
    clearConversation();
    findMatch();
  });
  $("#open-groups-button").addEventListener("click", openGroupDirectory);
  $("#group-back-button").addEventListener("click", () => {
    groupPage.hidden = true;
    modeCard.hidden = false;
    modeCard.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  $("#group-refresh-button").addEventListener("click", loadGroupList);
  $("#group-create-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const button = $("#create-group-button");
    const name = $("#group-name").value.trim();
    button.disabled = true;
    socket.timeout(15_000).emit("create-group", name, (error, response) => {
      button.disabled = false;
      if (error || response?.error) {
        toast(response?.error || "Could not create this group. Check your connection and try again.");
        return;
      }
      $("#group-name").value = "";
      openGroupChat(response.group);
    });
  });
  groupMemberTarget.addEventListener("change", () => setChatControls(matched));
  $("#group-leave-button").addEventListener("click", leaveGroup);

  $("#find-match-button").addEventListener("click", findMatch);
  $("#rail-match-button").addEventListener("click", findMatch);
  $("#rail-room-button").addEventListener("click", () => socket.emit("create-room"));
  $("#invite-button").addEventListener("click", () => socket.emit("create-room"));
  $("#exit-button").addEventListener("click", () => {
    socket.emit("exit-session");
    nickname = "";
    chatSection.hidden = true;
    groupPage.hidden = true;
    modeCard.hidden = true;
    entryCard.hidden = false;
    clearConversation();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
  $("#send-button").addEventListener("click", sendMessage);
  photoButton.addEventListener("click", () => photoInput.click());
  photoInput.addEventListener("change", () => {
    const file = photoInput.files && photoInput.files[0];
    photoInput.value = "";
    if (file) sendPhoto(file);
  });
  $("#sticker-picker-button").addEventListener("click", () => {
    stickerPicker.hidden = !stickerPicker.hidden;
    $("#sticker-picker-button").setAttribute("aria-expanded", String(!stickerPicker.hidden));
    if (!stickerPicker.hidden) $("#sticker-picker-close").focus();
  });
  $("#sticker-picker-close").addEventListener("click", () => {
    hideStickerPicker();
    $("#sticker-picker-button").focus();
  });
  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!stickerPicker.hidden && !stickerPicker.contains(target) && !$("#sticker-picker-button").contains(target)) {
      hideStickerPicker();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !stickerPicker.hidden) {
      hideStickerPicker();
      $("#sticker-picker-button").focus();
    }
  });
  messageInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      sendMessage();
    }
  });
  messageInput.addEventListener("input", () => {
    $("#character-count").textContent = `${messageInput.value.length} / 1000`;
    messageInput.style.height = "auto";
    messageInput.style.height = `${Math.min(messageInput.scrollHeight, 120)}px`;
    if (messageInput.value.trim()) socket.emit("typing");
    else socket.emit("stop-typing");
  });

  $("#emoji-button").addEventListener("click", () => {
    const start = messageInput.selectionStart;
    const end = messageInput.selectionEnd;
    messageInput.setRangeText(" 😊 ", start, end, "end");
    messageInput.dispatchEvent(new Event("input"));
    messageInput.focus();
  });

  $("#report-button").addEventListener("click", () => reportModal.showModal());
  $("#report-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const reason = $("#report-reason").value;
    const report = activeGroupRoomId
      ? { reason, targetKey: groupMemberTarget.value }
      : reason;
    socket.emit("report-peer", report, (response) => {
      if (response?.error) return toast(response.error);
      reportModal.close();
      $("#report-reason").value = "";
      toast("Report sent privately. Thank you for helping keep MITRA safe.");
    });
  });
  $("#block-button").addEventListener("click", () => {
    const groupTarget = groupMemberTarget.selectedOptions[0]?.textContent;
    const prompt = activeGroupRoomId
      ? `Block ${groupTarget} and leave this group? You won't be able to join groups with this person.`
      : "Block this person? You won’t be paired with them again.";
    if (!window.confirm(prompt)) return;
    const onBlocked = (response) => {
      if (response?.error) return toast(response.error);
      matched = false;
      clearConversation();
      if (response?.leftGroup) {
        groupPage.hidden = false;
        modeCard.hidden = true;
        loadGroupList();
        toast("Person blocked. You left the group and can't join groups with them.");
        return;
      }
      toast("Person blocked. You won’t be matched with them again.");
    };
    if (activeGroupRoomId) socket.emit("block-peer", groupMemberTarget.value, onBlocked);
    else socket.emit("block-peer", onBlocked);
  });
  $("#copy-invite").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText($("#invite-link").value);
      toast("Invite link copied.");
    } catch (_error) {
      $("#invite-link").select();
      document.execCommand("copy");
      toast("Invite link copied.");
    }
  });

  const theme = localStorage.getItem("mitra-theme") || "dark";
  document.documentElement.dataset.theme = theme;
  $("#theme-toggle").addEventListener("click", () => {
    const nextTheme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = nextTheme;
    document.querySelector('meta[name="theme-color"]').content = nextTheme === "dark" ? "#070b1d" : "#f4f6ff";
    localStorage.setItem("mitra-theme", nextTheme);
  });

  $("#admin-open").addEventListener("click", () => $("#admin-modal").showModal());
  $("#admin-close").addEventListener("click", () => $("#admin-modal").close());
  $("#admin-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const token = $("#admin-token").value;
    const list = $("#admin-reports");
    list.textContent = "Loading reports…";
    try {
      const response = await fetch("/api/admin/reports", { headers: { Authorization: `Bearer ${token}` } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load reports.");
      list.replaceChildren();
      if (!data.reports.length) {
        list.textContent = "No reports to review.";
        return;
      }
      data.reports.forEach((report) => {
        const card = document.createElement("article");
        card.className = "admin-report";
        const description = document.createElement("p");
        description.textContent = `${report.status.toUpperCase()} · ${report.reason} · ${report.reporterNickname} reported ${report.targetNickname}`;
        const quote = document.createElement("blockquote");
        quote.textContent = report.message || "No message was attached.";
        card.append(description, quote);
        if (report.status === "pending") {
          ["confirm", "dismiss"].forEach((action) => {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "admin-action";
            button.textContent = action === "confirm" ? "Confirm" : "Dismiss";
            button.addEventListener("click", async () => {
              const result = await fetch(`/api/admin/reports/${encodeURIComponent(report._id)}/action`, {
                method: "POST",
                headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
                body: JSON.stringify({ action })
              });
              const answer = await result.json();
              if (!result.ok) return toast(answer.error || "Could not review report.");
              $("#admin-form").requestSubmit();
            });
            card.append(button);
          });
        }
        list.append(card);
      });
    } catch (error) {
      list.textContent = error.message;
    }
  });
})();
