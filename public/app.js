(() => {
  const socket = io();
  const $ = (selector) => document.querySelector(selector);
  const entryForm = $("#entry-form");
  const nicknameInput = $("#nickname");
  const entryError = $("#entry-error");
  const chatSection = $("#chat-experience");
  const entryCard = $("#entry-card");
  const messageInput = $("#message-input");
  const messages = $("#messages");
  const typingIndicator = $("#typing-indicator");
  const reportModal = $("#report-modal");
  const inviteModal = $("#invite-modal");
  const sessionStorageKey = "mitra-session-id";
  let nickname = "";
  let ageGroup = "";
  let partner = "";
  let typingTimer;
  let toastTimer;
  let matched = false;

  function getSessionId() {
    let value = localStorage.getItem(sessionStorageKey);
    if (!value) {
      value = crypto.randomUUID().replace(/-/g, "");
      localStorage.setItem(sessionStorageKey, value);
    }
    return value;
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

  function setChatControls(enabled) {
    messageInput.disabled = !enabled;
    $("#send-button").disabled = !enabled;
    $("#report-button").disabled = !enabled;
    $("#block-button").disabled = !enabled;
  }

  function clearConversation() {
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
    $("#conversation-title").textContent = "Your conversation";
    $("#conversation-subtitle").textContent = "A new connection is just around the corner.";
    $("#chat-mode-label").textContent = "Ready when you are";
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

  function addMessage({ sender, text, time, mine }) {
    const row = document.createElement("div");
    row.className = `message-row ${mine ? "mine" : "theirs"}`;
    const initials = escapeText((sender || "?").slice(0, 1).toUpperCase());
    const safeSender = escapeText(sender);
    const safeText = escapeText(text).replace(/\n/g, "<br>");
    const timeLabel = new Date(time).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    row.innerHTML = `<span class="avatar ${mine ? "avatar-you" : "avatar-peer"}">${initials}</span><div class="message-content"><div class="message-meta"><strong>${safeSender}</strong><time>${escapeText(timeLabel)}</time></div><div class="message-bubble">${safeText}</div></div>`;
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
    matched = true;
    partner = data.nickname;
    $("#searching-card")?.remove();
    $("#welcome-message")?.remove();
    $("#peer-name").textContent = partner;
    $("#peer-status").textContent = "Here with you";
    $("#peer-avatar").textContent = partner.slice(0, 1).toUpperCase();
    $("#conversation-title").textContent = `You & ${partner}`;
    $("#conversation-subtitle").textContent = "A new connection. Make it a good one.";
    $("#chat-mode-label").textContent = "You’re connected";
    setChatControls(true);
    messageInput.focus();
    addMessage({ sender: "MITRA", text: `You’re connected with ${partner}. Say hello, and remember to keep personal details private.`, time: new Date().toISOString(), mine: false });
  }

  function displayIncoming(data) {
    addMessage({ sender: data.nickname, text: data.text, time: data.time, mine: false });
  }

  function sendMessage() {
    const text = messageInput.value.trim();
    if (!text || messageInput.disabled) return;
    socket.emit("message", text, (response) => {
      if (response?.error) {
        toast(response.error);
        return;
      }
      addMessage({ sender: nickname, text, time: new Date().toISOString(), mine: true });
      messageInput.value = "";
      messageInput.style.height = "auto";
      $("#character-count").textContent = "0 / 1000";
      socket.emit("stop-typing");
    });
  }

  function enter(payload) {
    socket.emit("enter", payload, (response) => {
      if (!response || response.error) {
        entryError.textContent = response?.error || "Could not start MITRA. Please try again.";
        entryError.hidden = false;
        return;
      }
      nickname = payload.nickname;
      ageGroup = payload.ageGroup;
      entryError.hidden = true;
      entryCard.hidden = true;
      chatSection.hidden = false;
      $("#my-nickname").textContent = nickname;
      $("#my-avatar").textContent = nickname.slice(0, 1).toUpperCase();
      $("#my-age-group").textContent = `Age group ${ageGroup}`;
      const invite = new URLSearchParams(location.search).get("room");
      if (invite) {
        socket.emit("join-room", invite);
        history.replaceState(null, "", location.pathname);
      }
      chatSection.scrollIntoView({ behavior: "smooth", block: "start" });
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
      sessionId: getSessionId()
    });
  });

  socket.on("connect", () => {
    if (nickname && ageGroup) {
      clearConversation();
      enter({ nickname, ageGroup, sessionId: getSessionId() });
    }
  });
  socket.on("matched", onMatched);
  socket.on("message", displayIncoming);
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
    matched = false;
    partner = "";
    setChatControls(false);
    $("#peer-name").textContent = "Waiting for someone";
    $("#peer-status").textContent = "Offline";
    $("#peer-avatar").textContent = "?";
    $("#conversation-title").textContent = "Your conversation";
    $("#conversation-subtitle").textContent = "A new connection is just around the corner.";
    $("#chat-mode-label").textContent = "Ready when you are";
    toast("The other person has left the conversation.");
    showWelcome();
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
    entryCard.hidden = false;
  });
  socket.on("disconnect", () => {
    if (nickname) toast("Connection lost. Reconnecting…");
  });

  $("#find-match-button").addEventListener("click", findMatch);
  $("#rail-match-button").addEventListener("click", findMatch);
  $("#rail-room-button").addEventListener("click", () => socket.emit("create-room"));
  $("#invite-button").addEventListener("click", () => socket.emit("create-room"));
  $("#exit-button").addEventListener("click", () => {
    socket.emit("exit-session");
    nickname = "";
    chatSection.hidden = true;
    entryCard.hidden = false;
    clearConversation();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
  $("#send-button").addEventListener("click", sendMessage);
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

  const theme = localStorage.getItem("mitra-theme");
  if (theme === "dark") document.documentElement.dataset.theme = "dark";
  $("#theme-toggle").addEventListener("click", () => {
    const dark = document.documentElement.dataset.theme !== "dark";
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    localStorage.setItem("mitra-theme", dark ? "dark" : "light");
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
