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
    const invite = new URLSearchParams(location.search).get("room");
    window.location.replace(invite ? `/?room=${encodeURIComponent(invite)}` : "/");
    return;
  }

  const socket = io();
  const messageInput = $("#message-input");
  const photoInput = $("#photo-input");
  const photoButton = $("#photo-button");
  const messages = $("#messages");
  const typingIndicator = $("#typing-indicator");
  const reportModal = $("#report-modal");
  const inviteModal = $("#invite-modal");

  let partner = "";
  let typingTimer;
  let toastTimer;
  let matched = false;
  let entered = false;
  let initialActionDone = false;
  let conversationVersion = 0;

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
    $("#end-chat-button").hidden = !enabled;
    $("#end-chat-button").disabled = !enabled;
    $("#report-button").disabled = !enabled;
    $("#block-button").disabled = !enabled;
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

  function clearConversation() {
    conversationVersion += 1;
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
    typingIndicator.hidden = true;
    showWelcome();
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
    if (!entered) {
      toast("Connecting to MITRA…");
      return;
    }
    if (matched) {
      socket.emit("leave-chat");
    }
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
  }

  function endCurrentChat() {
    if (!matched) return;
    conversationVersion += 1;
    const endedPartner = partner || $("#peer-name").textContent;
    socket.emit("stop-typing");
    socket.emit("leave-chat");
    matched = false;
    partner = "";
    typingIndicator.hidden = true;
    setChatControls(false);
    $("#peer-name").textContent = endedPartner;
    $("#peer-status").textContent = "Chat ended";
    $("#peer-avatar").textContent = endedPartner.slice(0, 1).toUpperCase();
    $("#conversation-title").textContent = "Chat ended";
    $("#conversation-subtitle").textContent = "You ended this conversation. You can meet someone new whenever you're ready.";
    $("#chat-mode-label").textContent = "Chat ended";
    addMessage({
      sender: "MITRA",
      text: "You ended the chat. You can start a new conversation whenever you're ready.",
      time: new Date().toISOString(),
      mine: false
    });
    toast("Chat ended.");
    showWelcome();
    messages.scrollTop = messages.scrollHeight;
  }

  function onMatched(data) {
    conversationVersion += 1;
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
    setChatControls(true);
    messageInput.focus();
    addMessage({
      sender: "MITRA",
      text: `You’re connected with ${partner}. Say hello, and remember to keep personal details private.`,
      time: new Date().toISOString(),
      mine: false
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
      $("#my-nickname").textContent = profile.nickname;
      $("#my-avatar").textContent = profile.nickname.slice(0, 1).toUpperCase();
      $("#my-age-group").textContent = `Age group ${profile.ageGroup} · ${genderLabel(profile.gender)}`;

      if (!initialActionDone) {
        initialActionDone = true;
        const invite = new URLSearchParams(location.search).get("room");
        if (invite) {
          clearConversation();
          $("#welcome-message")?.remove();
          $("#chat-mode-label").textContent = "Joining private room…";
          socket.emit("join-room", invite);
          history.replaceState(null, "", location.pathname);
        } else {
          findMatch();
        }
      }
    });
  }

  socket.on("connect", () => {
    entered = false;
    clearConversation();
    connectSession();
  });
  socket.on("matched", onMatched);
  socket.on("message", (data) => {
    addMessage({ sender: data.nickname, gender: data.gender, text: data.text, time: data.time, mine: false });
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
      mine: false,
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
      mine: false,
      photoDataUrl: data.imageDataUrl
    });
  });
  socket.on("searching", () => { $("#chat-mode-label").textContent = "Looking for someone…"; });
  socket.on("search-cancelled", () => {
    $("#searching-card")?.remove();
    $("#chat-mode-label").textContent = "Ready when you are";
    showWelcome();
  });
  socket.on("chat-error", (data) => {
    toast(data.message);
    if (!matched && !$("#searching-card")) showWelcome();
  });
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
    typingIndicator.hidden = true;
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
    const link = new URL("/search.html", location.origin);
    link.searchParams.set("room", code);
    $("#invite-link").value = link.toString();
    inviteModal.showModal();
    $("#chat-mode-label").textContent = "Private room · waiting for your guest";
  });
  socket.on("online-count", ({ ageGroup, count }) => {
    if (ageGroup === profile.ageGroup) {
      $("#online-summary").textContent = `${count} ${count === 1 ? "person" : "people"} around`;
    }
  });
  socket.on("restricted", ({ expiresAt }) => {
    sessionStorage.removeItem(profileStorageKey);
    toast(`Access restricted until ${new Date(expiresAt).toLocaleTimeString()}.`, 7000);
    window.setTimeout(() => window.location.replace("/"), 1200);
  });
  socket.on("disconnect", () => {
    if (entered) toast("Connection lost. Reconnecting…");
  });

  $("#back-modes-button").addEventListener("click", () => navigateTo("/"));
  $("#switch-groups-button").addEventListener("click", () => navigateTo("/groups.html"));
  $("#exit-button").addEventListener("click", () => {
    sessionStorage.removeItem(profileStorageKey);
    navigateTo("/");
  });
  $("#end-chat-button").addEventListener("click", endCurrentChat);
  $("#rail-match-button").addEventListener("click", findMatch);
  $("#rail-room-button").addEventListener("click", () => socket.emit("create-room"));
  $("#invite-button").addEventListener("click", () => socket.emit("create-room"));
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
    socket.emit("report-peer", reason, (response) => {
      if (response?.error) return toast(response.error);
      reportModal.close();
      $("#report-reason").value = "";
      toast("Report sent privately. Thank you for helping keep MITRA safe.");
    });
  });
  $("#block-button").addEventListener("click", () => {
    if (!window.confirm("Block this person? You won’t be paired with them again.")) return;
    socket.emit("block-peer", (response) => {
      if (response?.error) return toast(response.error);
      matched = false;
      clearConversation();
      toast("Person blocked. You won’t be matched with them again.");
    });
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
  document.querySelector('meta[name="theme-color"]').content = theme === "dark" ? "#070b1d" : "#f4f6ff";
  $("#theme-toggle").addEventListener("click", () => {
    const nextTheme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = nextTheme;
    document.querySelector('meta[name="theme-color"]').content = nextTheme === "dark" ? "#070b1d" : "#f4f6ff";
    localStorage.setItem("mitra-theme", nextTheme);
  });
})();
