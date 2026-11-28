(() => {
  const $ = (selector) => document.querySelector(selector);
  const sessionStorageKey = "mitra-session-id";
  const profileStorageKey = "mitra-entry-profile";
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

  function loadProfile() {
    try {
      const raw = sessionStorage.getItem(profileStorageKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed.nickname !== "string" || !parsed.ageGroup || !parsed.gender) return null;
      return parsed;
    } catch (_error) {
      return null;
    }
  }

  const profile = loadProfile();
  if (!profile) {
    window.location.replace("/");
    return;
  }

  const socket = io();
  const groupPage = $("#group-page");
  const chatSection = $("#chat-experience");
  const groupList = $("#group-list");
  const groupMemberTarget = $("#group-member-target");
  const groupMembersRail = $("#group-members-rail");
  const messageInput = $("#message-input");
  const photoInput = $("#photo-input");
  const photoButton = $("#photo-button");
  const messages = $("#messages");
  const typingIndicator = $("#typing-indicator");
  const reportModal = $("#report-modal");

  let typingTimer;
  let toastTimer;
  let entered = false;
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

  function toast(message, duration = 3000) {
    const element = $("#global-toast");
    element.textContent = message;
    element.classList.add("visible");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => element.classList.remove("visible"), duration);
  }

  function escapeText(text) {
    return String(text).replace(/[&<>"']/g, (character) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
    })[character]);
  }

  function navigateTo(url) {
    if (socket.connected) {
      socket.emit("exit-session");
      socket.disconnect();
    }
    window.location.assign(url);
  }

  function setChatControls(enabled) {
    messageInput.disabled = !enabled;
    $("#send-button").disabled = !enabled;
    photoButton.disabled = !enabled;
    groupMemberTarget.disabled = !enabled;
    const canTargetMember = Boolean(groupMemberTarget.value);
    $("#report-button").disabled = !enabled || !canTargetMember;
    $("#block-button").disabled = !enabled || !canTargetMember;
  }

  function clearConversation() {
    conversationVersion += 1;
    activeGroupRoomId = "";
    activeGroupName = "";
    activeGroupMemberKey = "";
    groupMemberTarget.value = "";
    groupMembersRail.replaceChildren();
    messages.replaceChildren();
    messageInput.value = "";
    messageInput.style.height = "auto";
    $("#character-count").textContent = "0 / 1000";
    matched = false;
    setChatControls(false);
    typingIndicator.hidden = true;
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
    if (!entered) return;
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

  function updateGroupMembers(group) {
    if (!Array.isArray(group.members)) return;
    const selectedKey = groupMemberTarget.value;
    groupMemberTarget.replaceChildren();
    groupMembersRail.replaceChildren();

    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Choose a member";
    groupMemberTarget.append(placeholder);

    group.members.forEach((member) => {
      const label = genderLabel(member.gender);
      const isSelf = member.key === activeGroupMemberKey;

      const item = document.createElement("li");
      item.className = "group-member-item";
      const name = document.createElement("strong");
      name.textContent = isSelf ? `${member.nickname} (you)` : member.nickname;
      item.append(name);
      if (label) {
        const badge = document.createElement("span");
        badge.className = "gender-badge";
        badge.textContent = label;
        item.append(badge);
      }
      groupMembersRail.append(item);

      if (!isSelf) {
        const option = document.createElement("option");
        option.value = member.key;
        option.textContent = label ? `${member.nickname} · ${label}` : member.nickname;
        groupMemberTarget.append(option);
      }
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
      groupPage.hidden = true;
      chatSection.hidden = false;
      $("#peer-name").textContent = group.name;
      $("#peer-avatar").textContent = group.name.slice(0, 1).toUpperCase();
      $("#conversation-title").textContent = group.name;
      $("#conversation-subtitle").textContent = "A public group in your selected age group.";
      $("#chat-mode-label").textContent = "Group chat";
      setChatControls(true);
      addMessage({
        sender: "MITRA",
        text: `You joined ${group.name}. Be kind, and remember group members can save or screenshot messages.`,
        time: new Date().toISOString(),
        mine: false
      });
      messageInput.focus();
    } else {
      activeGroupName = group.name;
      activeGroupMemberKey = group.memberKey;
    }
    $("#conversation-title").textContent = activeGroupName;
    updateGroupMembers(group);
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
      chatSection.hidden = true;
      groupPage.hidden = false;
      loadGroupList();
    });
  }

  function sendMessage() {
    const text = messageInput.value.trim();
    if (!text || messageInput.disabled) return;
    socket.emit("message", text, (response) => {
      if (response?.error) {
        toast(response.error);
        return;
      }
      addMessage({ sender: profile.nickname, gender: profile.gender, text, time: new Date().toISOString(), mine: true });
      messageInput.value = "";
      messageInput.style.height = "auto";
      $("#character-count").textContent = "0 / 1000";
      socket.emit("stop-typing");
    });
  }

  async function sendPhoto(file) {
    if (!matched || photoButton.disabled || !socket.connected) {
      toast("Join a group before sending a photo.");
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
          sender: profile.nickname,
          gender: profile.gender,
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

  function connectSession(attempt = 0) {
    socket.emit("enter", {
      nickname: profile.nickname,
      ageGroup: profile.ageGroup,
      gender: profile.gender,
      sessionId: getSessionId()
    }, (response) => {
      if (!response || response.error) {
        if (response?.error === "This session is already connected elsewhere." && attempt < 4) {
          window.setTimeout(() => connectSession(attempt + 1), 250);
          return;
        }
        toast(response?.error || "Could not start MITRA. Returning home…");
        sessionStorage.removeItem(profileStorageKey);
        window.setTimeout(() => window.location.replace("/"), 1200);
        return;
      }

      entered = true;
      const ageLabel = `Age group ${profile.ageGroup} · ${genderLabel(profile.gender)}`;
      $("#group-age-label").textContent = profile.ageGroup;
      $("#dir-nickname").textContent = profile.nickname;
      $("#dir-avatar").textContent = profile.nickname.slice(0, 1).toUpperCase();
      $("#dir-age-group").textContent = ageLabel;
      $("#my-nickname").textContent = profile.nickname;
      $("#my-avatar").textContent = profile.nickname.slice(0, 1).toUpperCase();
      $("#my-age-group").textContent = ageLabel;
      loadGroupList();
    });
  }

  socket.on("connect", () => {
    entered = false;
    clearConversation();
    chatSection.hidden = true;
    groupPage.hidden = false;
    connectSession();
  });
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
  socket.on("message", (data) => {
    const mine = Boolean(activeGroupRoomId && data.memberKey === activeGroupMemberKey);
    addMessage({ sender: data.nickname, gender: data.gender, text: data.text, time: data.time, mine });
  });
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
  socket.on("chat-error", (data) => toast(data.message));
  socket.on("typing", (data) => {
    $("#typing-label").textContent = `${data.nickname} is typing`;
    typingIndicator.hidden = false;
    window.clearTimeout(typingTimer);
    typingTimer = window.setTimeout(() => { typingIndicator.hidden = true; }, 2500);
  });
  socket.on("stop-typing", () => { typingIndicator.hidden = true; });
  socket.on("restricted", ({ expiresAt }) => {
    sessionStorage.removeItem(profileStorageKey);
    toast(`Access restricted until ${new Date(expiresAt).toLocaleTimeString()}.`, 7000);
    window.setTimeout(() => window.location.replace("/"), 1200);
  });
  socket.on("disconnect", () => {
    if (entered) toast("Connection lost. Reconnecting…");
  });

  $("#back-modes-button").addEventListener("click", () => navigateTo("/"));
  $("#group-back-button").addEventListener("click", () => navigateTo("/"));
  $("#switch-search-button").addEventListener("click", () => navigateTo("/search.html"));
  $("#exit-button").addEventListener("click", () => {
    sessionStorage.removeItem(profileStorageKey);
    navigateTo("/");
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
  $("#rail-groups-button").addEventListener("click", leaveGroup);
  $("#send-button").addEventListener("click", sendMessage);
  photoButton.addEventListener("click", () => photoInput.click());
  photoInput.addEventListener("change", () => {
    const file = photoInput.files && photoInput.files[0];
    photoInput.value = "";
    if (file) sendPhoto(file);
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

  $("#report-button").addEventListener("click", () => reportModal.showModal());
  $("#report-close").addEventListener("click", () => reportModal.close());
  $("#report-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const reason = $("#report-reason").value;
    socket.emit("report-peer", { reason, targetKey: groupMemberTarget.value }, (response) => {
      if (response?.error) return toast(response.error);
      reportModal.close();
      $("#report-reason").value = "";
      toast("Report sent privately. Thank you for helping keep MITRA safe.");
    });
  });
  $("#block-button").addEventListener("click", () => {
    const groupTarget = groupMemberTarget.selectedOptions[0]?.textContent;
    const prompt = `Block ${groupTarget} and leave this group? You won't be able to join groups with this person.`;
    if (!window.confirm(prompt)) return;
    socket.emit("block-peer", groupMemberTarget.value, (response) => {
      if (response?.error) return toast(response.error);
      matched = false;
      clearConversation();
      chatSection.hidden = true;
      groupPage.hidden = false;
      loadGroupList();
      toast("Person blocked. You left the group and can't join groups with them.");
    });
  });

  const theme = localStorage.getItem("mitra-theme") || "dark";
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').content = theme === "dark" ? "#070b1d" : "#f4f6ff";
  $("#theme-toggle").addEventListener("click", () => {
    const nextTheme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = nextTheme;
    document.querySelector('meta[name="theme-color"]').content = nextTheme === "dark" ? "#070b1d" : "#f4f6ff";
    localStorage.setItem("mitra-theme", nextTheme);
  });
})();
