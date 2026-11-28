(() => {
  const socket = io();
  const $ = (selector) => document.querySelector(selector);
  const entryForm = $("#entry-form");
  const nicknameInput = $("#nickname");
  const entryError = $("#entry-error");
  const entryCard = $("#entry-card");
  const modeCard = $("#mode-card");
  const sessionStorageKey = "mitra-session-id";
  const profileStorageKey = "mitra-entry-profile";
  const GENDER_LABELS = Object.freeze({
    male: "Male",
    female: "Female",
    transgender: "Transgender",
    "prefer-not-to-say": "Prefer not to say"
  });
  let toastTimer;

  function getSessionId() {
    let value = localStorage.getItem(sessionStorageKey);
    if (!value) {
      value = crypto.randomUUID().replace(/-/g, "");
      localStorage.setItem(sessionStorageKey, value);
    }
    return value;
  }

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

  function saveProfile(profile) {
    sessionStorage.setItem(profileStorageKey, JSON.stringify({
      nickname: profile.nickname,
      ageGroup: profile.ageGroup,
      gender: profile.gender
    }));
  }

  function clearProfile() {
    sessionStorage.removeItem(profileStorageKey);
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

  function navigateTo(url) {
    if (socket.connected) {
      socket.emit("exit-session");
      socket.disconnect();
    }
    window.location.assign(url);
  }

  function showModeSelection(profile) {
    entryError.hidden = true;
    entryCard.hidden = true;
    modeCard.hidden = false;
    $("#mode-profile-summary").textContent = `@${profile.nickname} · ${profile.ageGroup} · ${genderLabel(profile.gender)}`;
  }

  function showEntryForm(profile) {
    modeCard.hidden = true;
    entryCard.hidden = false;
    if (profile) {
      nicknameInput.value = profile.nickname;
      $("#nickname-count").textContent = `${profile.nickname.length}/20`;
      const ageRadio = entryForm.querySelector(`input[name="ageGroup"][value="${CSS.escape(profile.ageGroup)}"]`);
      const genderRadio = entryForm.querySelector(`input[name="gender"][value="${CSS.escape(profile.gender)}"]`);
      if (ageRadio) ageRadio.checked = true;
      if (genderRadio) genderRadio.checked = true;
    }
  }

  function enter(payload) {
    socket.emit("enter", payload, (response) => {
      if (!response || response.error) {
        entryError.textContent = response?.error || "Could not start MITRA. Please try again.";
        entryError.hidden = false;
        return;
      }
      saveProfile(payload);
      const invite = new URLSearchParams(location.search).get("room");
      if (invite) {
        navigateTo(`/search.html?room=${encodeURIComponent(invite)}`);
        return;
      }
      showModeSelection(payload);
      modeCard.scrollIntoView({ behavior: "smooth", block: "start" });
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

  $("#search-person-button").addEventListener("click", () => {
    if (!loadProfile()) {
      showEntryForm();
      return;
    }
    navigateTo("/search.html");
  });

  $("#open-groups-button").addEventListener("click", () => {
    if (!loadProfile()) {
      showEntryForm();
      return;
    }
    navigateTo("/groups.html");
  });

  $("#change-details-button").addEventListener("click", () => {
    const previous = loadProfile();
    clearProfile();
    if (socket.connected) socket.emit("exit-session");
    showEntryForm(previous);
  });

  socket.on("restricted", ({ expiresAt }) => {
    clearProfile();
    toast(`Access restricted until ${new Date(expiresAt).toLocaleTimeString()}.`, 7000);
    showEntryForm();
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

  const existingProfile = loadProfile();
  if (existingProfile) {
    const invite = new URLSearchParams(location.search).get("room");
    if (invite) {
      navigateTo(`/search.html?room=${encodeURIComponent(invite)}`);
    } else {
      showModeSelection(existingProfile);
    }
  }
})();
