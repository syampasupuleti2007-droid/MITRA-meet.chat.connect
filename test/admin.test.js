const test = require("node:test");
const assert = require("node:assert/strict");

process.env.ADMIN_TOKEN = "test-admin-token-that-is-at-least-32-chars";

const { server } = require("../server");
const Restriction = require("../src/models/Restriction");

test("admin restriction route accepts panel and legacy admin authentication", async () => {
  const originalFindOneAndUpdate = Restriction.findOneAndUpdate;
  const restrictions = new Map();
  Restriction.findOneAndUpdate = async (filter, update, options) => {
    assert.equal(options.upsert, true);
    assert.equal(options.runValidators, true);
    const restriction = {
      userId: filter.userId,
      ...restrictions.get(filter.userId),
      ...update.$set
    };
    restrictions.set(filter.userId, restriction);
    return restriction;
  };

  await new Promise((resolve) => server.listen(0, resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const url = `${baseUrl}/api/admin/restrict`;

  try {
    const preflightResponse = await fetch(`${baseUrl}/api/admin/overview`, {
      method: "OPTIONS",
      headers: {
        Origin: "http://127.0.0.1:5500",
        "Access-Control-Request-Method": "GET",
        "Access-Control-Request-Headers": "x-admin-token"
      }
    });
    assert.equal(preflightResponse.status, 204);
    assert.equal(preflightResponse.headers.get("access-control-allow-origin"), "http://127.0.0.1:5500");

    const rejectedOriginResponse = await fetch(`${baseUrl}/api/admin/overview`, {
      method: "OPTIONS",
      headers: { Origin: "https://unapproved.example" }
    });
    assert.equal(rejectedOriginResponse.headers.get("access-control-allow-origin"), null);

    const adminPage = await fetch(`${baseUrl}/admin/`);
    assert.equal(adminPage.status, 200);
    assert.match(await adminPage.text(), /Chat Mitra Admin/);

    const dashboardPage = await fetch(`${baseUrl}/admin/dashboard.html`);
    assert.equal(dashboardPage.status, 200);
    assert.match(await dashboardPage.text(), /reportsTable/);

    const adminScript = await fetch(`${baseUrl}/admin/admin.js`);
    assert.equal(adminScript.status, 200);
    assert.match(await adminScript.text(), /\/api\/admin/);

    const loginResponse = await fetch(`${baseUrl}/api/admin/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: process.env.ADMIN_TOKEN })
    });
    assert.equal(loginResponse.status, 200);
    assert.equal((await loginResponse.json()).token, process.env.ADMIN_TOKEN);

    const panelResponse = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-admin-token": process.env.ADMIN_TOKEN
      },
      body: JSON.stringify({ userId: "panel-user" })
    });
    assert.equal(panelResponse.status, 201);

    const repeatResponse = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-admin-token": process.env.ADMIN_TOKEN
      },
      body: JSON.stringify({ userId: "panel-user", reason: "Updated reason" })
    });
    assert.equal(repeatResponse.status, 201);

    const legacyResponse = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.ADMIN_TOKEN}`
      },
      body: JSON.stringify({ userId: "legacy-user" })
    });
    assert.equal(legacyResponse.status, 201);

    const unauthorizedResponse = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-admin-token": "invalid-token"
      },
      body: JSON.stringify({ userId: "unauthorized-user" })
    });
    assert.equal(unauthorizedResponse.status, 401);
    assert.equal(restrictions.size, 2);
    assert.equal(restrictions.get("panel-user").reason, "Updated reason");
  } finally {
    Restriction.findOneAndUpdate = originalFindOneAndUpdate;
    const closed = new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
    server.closeAllConnections();
    await closed;
  }
});
