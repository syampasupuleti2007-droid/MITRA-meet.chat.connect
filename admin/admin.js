(() => {
  const TOKEN_KEY = "mitra-admin-token";
  const tokenStore = window.sessionStorage;
  const $ = (selector) => document.querySelector(selector);

  async function request(path, options = {}) {
    const headers = new Headers(options.headers || {});
    const token = tokenStore.getItem(TOKEN_KEY);
    if (token) headers.set("x-admin-token", token);
    if (options.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    const response = await fetch(`/api/admin${path}`, { ...options, headers });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.error || data.message || `Request failed (${response.status}).`);
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function setMessage(element, message, isError = false) {
    element.textContent = message;
    element.classList.toggle("error-text", isError);
  }

  function addCell(row, value) {
    const cell = document.createElement("td");
    cell.textContent = value == null || value === "" ? "-" : String(value);
    row.append(cell);
    return cell;
  }

  function addEmptyRow(body, message, columnCount) {
    const row = document.createElement("tr");
    const cell = addCell(row, message);
    cell.colSpan = columnCount;
    body.append(row);
  }

  function logout() {
    tokenStore.removeItem(TOKEN_KEY);
    window.location.replace("/admin/");
  }

  async function handleLogin(event) {
    event.preventDefault();
    const form = $("#loginForm");
    const errorElement = $("#loginError");
    const submitButton = form.querySelector('button[type="submit"]');
    const password = $("#adminPass").value;
    submitButton.disabled = true;
    setMessage(errorElement, "");

    try {
      const result = await request("/login", {
        method: "POST",
        body: JSON.stringify({ password })
      });
      tokenStore.setItem(TOKEN_KEY, result.token);
      window.location.assign("/admin/dashboard.html");
    } catch (error) {
      setMessage(errorElement, error.message, true);
    } finally {
      submitButton.disabled = false;
    }
  }

  function renderReports(reports, statusElement) {
    const body = $("#reportsTable");
    body.replaceChildren();
    if (!reports.length) {
      addEmptyRow(body, "No reports found.", 4);
      return;
    }

    for (const report of reports) {
      const row = document.createElement("tr");
      const userId = report.targetId || "";
      addCell(row, userId || "Unknown");
      addCell(row, report.reason || report.message || "-");
      addCell(row, report.status || "pending");

      const actionCell = document.createElement("td");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn-danger";
      button.textContent = "Restrict";
      button.disabled = !userId;
      button.addEventListener("click", async () => {
        button.disabled = true;
        setMessage(statusElement, "Applying restriction…");
        try {
          await request("/restrict", {
            method: "POST",
            body: JSON.stringify({
              userId,
              reason: report.reason || "Violation",
              reportId: report._id
            })
          });
          await loadDashboard("Restriction applied.");
        } catch (error) {
          setMessage(statusElement, error.message, true);
          button.disabled = false;
        }
      });
      actionCell.append(button);
      row.append(actionCell);
      body.append(row);
    }
  }

  function renderRestrictions(restrictions, statusElement) {
    const body = $("#restrictionsTable");
    body.replaceChildren();
    if (!restrictions.length) {
      addEmptyRow(body, "No active restrictions.", 4);
      return;
    }

    for (const restriction of restrictions) {
      const row = document.createElement("tr");
      addCell(row, restriction.userId);
      addCell(row, restriction.reason);
      addCell(row, new Date(restriction.expiresAt).toLocaleString());

      const actionCell = document.createElement("td");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn-success";
      button.textContent = "Unrestrict";
      button.addEventListener("click", async () => {
        button.disabled = true;
        setMessage(statusElement, "Removing restriction…");
        try {
          await request(`/restriction/${encodeURIComponent(restriction._id)}`, { method: "DELETE" });
          await loadDashboard("Restriction removed.");
        } catch (error) {
          setMessage(statusElement, error.message, true);
          button.disabled = false;
        }
      });
      actionCell.append(button);
      row.append(actionCell);
      body.append(row);
    }
  }

  async function loadDashboard(notice = "") {
    const token = tokenStore.getItem(TOKEN_KEY);
    if (!token) {
      window.location.replace("/admin/");
      return;
    }

    const statusElement = $("#dashboardMessage");
    setMessage(statusElement, notice || "Loading moderation data…");
    try {
      const data = await request("/overview");
      $("#statReports").textContent = data.stats.totalReports;
      $("#statRestrictions").textContent = data.stats.activeRestrictions;
      $("#statBlocks").textContent = data.stats.totalBlocks;
      renderReports(data.reports || [], statusElement);
      renderRestrictions(data.restrictions || [], statusElement);
      if (!notice) setMessage(statusElement, "");
    } catch (error) {
      if (error.status === 401) {
        logout();
        return;
      }
      setMessage(statusElement, error.message, true);
    }
  }

  const loginForm = $("#loginForm");
  if (loginForm) loginForm.addEventListener("submit", handleLogin);

  const reportsTable = $("#reportsTable");
  if (reportsTable) {
    $("#refreshButton").addEventListener("click", () => loadDashboard());
    $("#logoutButton").addEventListener("click", logout);
    loadDashboard();
  }
})();
