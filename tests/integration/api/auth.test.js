/**
 * Integration Tests: API Authentication & Security
 * ==================================================
 * Tests the auth middleware with different API key configurations.
 */

// Mock config - loaded before any route modules
jest.mock("../../../config", () => ({
  CONF_tablesAllowedForAPI:        ["individuals", "rooms", "users", "users_sessions", "USERS_SESSIONS", "sos", "settings", "push_tokens", "alert_rules"],
  CONF_tablesMaxEntriesReturned:   500,
  CONF_apiKey:                     "test-secret-key-12345",
  CONF_apiAuthJwtSecret:               "test-session-secret-with-at-least-32-characters",
  CONF_apiAuthJwtSessionHours:        2,
  CONF_usersAuthLoginAttemptsMax:     10,
  CONF_usersAuthLoginTimeWindowMinutes: 15,
  CONF_usersPasswordLengthMin:       16,
  CONF_apiCallTimeoutMilliseconds: 3000,
  CONF_scenarioCooldownMilliseconds: 5000,
  CONF_scanTimeDefaultSeconds:     30,
  CONF_bridges:                    ["ZigBee", "HTTP", "Bluetooth", "LoRa"],
  CONF_corsURL:                    "",
  CONF_baseURL:                    "http://localhost",
}));

const request = require("supertest");
const { createTestDatabase, setupGlobals, createTestApp } = require("../../setup");

let app, db;

beforeAll(() => {
  db = createTestDatabase();
  setupGlobals(db);
  app = createTestApp();
});

afterAll(() => {
  db.close();
});

describe("API Key Authentication", () => {
  test("invalid JSON returns HTTP 400", async () => {
    const res = await request(app)
      .post("/data/sos")
      .set("x-api-key", "test-secret-key-12345")
      .set("Content-Type", "application/json")
      .send("{");

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("JSON in request is invalid.");
  });

  describe("Protected routes require x-api-key header", () => {

    test("GET /data/sos without API key → 401", async () => {
      const res = await request(app).get("/data/sos");
      expect(res.status).toBe(401);
      expect(res.body.status).toBe("error");
      expect(res.body.error).toContain("Authentication required");
    });

    test("POST /data/sos without API key → 401", async () => {
      const res = await request(app)
        .post("/data/sos")
        .send({ name: "Test", number: "12345" });
      expect(res.status).toBe(401);
      expect(res.body.status).toBe("error");
    });

    test("GET /devices/all without API key → 401", async () => {
      const res = await request(app).get("/devices/all");
      expect(res.status).toBe(401);
    });

    test("GET /scenarios/all without API key → 401", async () => {
      const res = await request(app).get("/scenarios/all");
      expect(res.status).toBe(401);
    });
  });

  describe("Wrong API key → 403", () => {

    test("GET /data/sos with wrong key → 403", async () => {
      const res = await request(app)
        .get("/data/sos")
        .set("x-api-key", "wrong-key");
      expect(res.status).toBe(403);
      expect(res.body.status).toBe("error");
      expect(res.body.error).toContain("Invalid API key");
    });

    test("POST /data/sos with wrong key → 403", async () => {
      const res = await request(app)
        .post("/data/sos")
        .set("x-api-key", "another-wrong-key")
        .send({ name: "Test", number: "12345" });
      expect(res.status).toBe(403);
    });

    test("GET /scenarios/all with wrong key → 403", async () => {
      const res = await request(app)
        .get("/scenarios/all")
        .set("x-api-key", "bad");
      expect(res.status).toBe(403);
    });
  });

  describe("Correct API key → passes through to route", () => {

    test("GET /data/sos with correct key → 200", async () => {
      const res = await request(app)
        .get("/data/sos")
        .set("x-api-key", "test-secret-key-12345");
      expect(res.status).toBe(200);
      expect(res.body.status).toBe("ok");
    });

    test("GET /devices/all with correct key → 200", async () => {
      const res = await request(app)
        .get("/devices/all")
        .set("x-api-key", "test-secret-key-12345");
      expect(res.status).toBe(200);
      expect(res.body.status).toBe("ok");
    });

    test("GET /scenarios/all with correct key → 200", async () => {
      const res = await request(app)
        .get("/scenarios/all")
        .set("x-api-key", "test-secret-key-12345");
      expect(res.status).toBe(200);
      expect(res.body.status).toBe("ok");
    });
  });
});

describe("Access Control", () => {

  test("Access to disallowed table → 400", async () => {
    const res = await request(app)
      .get("/data/devices")
      .set("x-api-key", "test-secret-key-12345");
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("not allowed");
  });

  describe("User accounts", () => {
    let token;
    let userID;
    const headers = { "x-api-key": "test-secret-key-12345" };

    test("user accounts can be created without exposing password hashes", async () => {
      const result = await request(app).post("/users").set(headers).send({ username: "account-test", password: "correct password 123" });
      expect(result.status).toBe(200);
      expect(result.body.user.password).toBeUndefined();
      userID = result.body.user.userID;
      const list = await request(app).get("/users").set(headers);
      expect(JSON.stringify(list.body)).not.toContain("$2b$");
      const generic = await request(app).get("/data/users").set(headers);
      expect(generic.status).toBe(400);
      expect((await request(app).get("/data/users_sessions").set(headers)).status).toBe(400);
      expect((await request(app).get("/data/USERS_SESSIONS").set(headers)).status).toBe(400);
    });

    test("successful login does not log the token or password", async () => {
      const originalSendResponse = common.sendResponse;
      const consoleLog = jest.spyOn(console, "log").mockImplementation(() => {});
      common.sendResponse = require("../../../common").sendResponse;
      common.conLog.mockClear();

      try {
        const password = "correct password 123";
        const login = await request(app).post("/auth/login").send({ username: "account-test", password });
        expect(login.status).toBe(200);
        expect(login.body.token).toBeTruthy();

        const logs = JSON.stringify([...consoleLog.mock.calls, ...common.conLog.mock.calls]);
        expect(logs).not.toContain(login.body.token);
        expect(logs).not.toContain(password);
      }
      finally {
        common.sendResponse = originalSendResponse;
        consoleLog.mockRestore();
      }
    });

    test("login gives account access and logout immediately revokes the session", async () => {
      const bad = await request(app).post("/auth/login").send({ username: "account-test", password: "wrong password" });
      expect(bad.status).toBe(400);
      const login = await request(app).post("/auth/login").send({ username: "account-test", password: "correct password 123" });
      expect(login.status).toBe(200);
      token = login.body.token;
      const claims = require("jsonwebtoken").decode(token);
      expect(claims.exp - claims.iat).toBe(2 * 60 * 60);
      expect(login.body.expiresAt).toBe(claims.exp);
      expect(db.prepare("SELECT expiresAt FROM users_sessions WHERE sessionID = ?").get(claims.jti).expiresAt).toBe(claims.exp);
      expect((await request(app).get("/data/sos").set("Authorization", "Bearer " + token)).status).toBe(200);
      expect((await request(app).post("/auth/logout").set("Authorization", "Bearer " + token)).status).toBe(200);
      expect((await request(app).get("/data/sos").set("Authorization", "Bearer " + token)).status).toBe(401);
    });

    test("password changes invalidate sessions", async () => {
      const login = await request(app).post("/auth/login").send({ username: "account-test", password: "correct password 123" });
      token = login.body.token;
      const changed = await request(app).patch("/users/" + userID).set(headers).send({ password: "new correct password" });
      expect(changed.status).toBe(200);
      expect((await request(app).get("/data/sos").set("Authorization", "Bearer " + token)).status).toBe(401);
      expect((await request(app).post("/auth/login").send({ username: "account-test", password: "new correct password" })).status).toBe(200);
      const disabled = await request(app).patch("/users/" + userID).set(headers).send({ active: false });
      expect(disabled.status).toBe(200);
      expect((await request(app).post("/auth/login").send({ username: "account-test", password: "new correct password" })).status).toBe(400);
    });

    test("a password change rejects a login already verifying the old password", async () => {
      const bcrypt = require("bcrypt");
      const userAuth = require("../../../server/libs/auth/userAuth");
      const user = await userAuth.userCreate("concurrent-login", "old test password 123");
      const originalCompare = bcrypt.compare;
      let verified;
      let resume;
      const comparisonFinished = new Promise(resolve => { verified = resolve; });
      const continueLogin = new Promise(resolve => { resume = resolve; });
      const compare = jest.spyOn(bcrypt, "compare").mockImplementation(async (...args) => {
        const result = await originalCompare(...args);
        verified();
        await continueLogin;
        return result;
      });

      try {
        const login = userAuth.userLogin("concurrent-login", "old test password 123");
        await comparisonFinished;
        expect(await userAuth.passwordSet(user.userID, "new test password 123")).toBe(true);
        resume();
        expect(await login).toBeNull();
        expect(db.prepare("SELECT COUNT(*) AS count FROM users_sessions WHERE userID = ?").get(user.userID).count).toBe(0);
      }
      finally {
        resume();
        compare.mockRestore();
      }
    });

    test("another account can be disabled and immediately loses access", async () => {
      const created = await request(app).post("/users").set(headers).send({ username: "second-account", password: "another strong password" });
      expect(created.status).toBe(200);
      const login = await request(app).post("/auth/login").send({ username: "second-account", password: "another strong password" });
      expect(login.status).toBe(200);
      expect((await request(app).patch("/users/" + created.body.user.userID).set(headers).send({ active: false })).status).toBe(200);
      expect((await request(app).get("/data/sos").set("Authorization", "Bearer " + login.body.token)).status).toBe(401);
      expect((await request(app).post("/auth/login").send({ username: "second-account", password: "another strong password" })).status).toBe(400);
    });

    test("enforces the configured password minimum for account creation and password changes", async () => {
      const shortPassword = "a".repeat(15);
      const validPassword = "a".repeat(16);
      const short = await request(app).post("/users").set(headers).send({ username: "length-test", password: shortPassword });
      expect(short.status).toBe(400);
      expect(short.body.error).toContain("at least 16 characters");

      const created = await request(app).post("/users").set(headers).send({ username: "length-test", password: validPassword });
      expect(created.status).toBe(200);
      expect((await request(app).patch("/users/" + created.body.user.userID).set(headers).send({ password: shortPassword })).status).toBe(400);
      expect((await request(app).patch("/users/" + created.body.user.userID).set(headers).send({ password: "b".repeat(16) })).status).toBe(200);
      expect((await request(app).patch("/users/" + created.body.user.userID).set(headers).send({ password: "é".repeat(37) })).status).toBe(400);
    });

    test("limits concurrent failed login attempts by IP", async () => {
      const results = await Promise.all(Array.from({ length: 12 }, () =>
        request(app).post("/auth/login").send({ username: "unknown", password: "incorrect password" })
      ));
      expect(results.filter(result =>
        result.status === 400 && result.body.error === "Too many login attempts. Try again later."
      ).length).toBeGreaterThan(0);
    });
  });

  describe("CORS for native and browser clients", () => {
    const express = require("express");
    const corsMiddleware = require("../../../server/middleware/cors");
    const apiAuth = require("../../../server/middleware/auth");

    function appWithOrigins(origins) {
      const app = express();
      app.use(corsMiddleware({ CONF_corsURL: origins }));
      app.get("/", apiAuth, (req, res) => res.sendStatus(200));
      return app;
    }

    test("native requests without Origin remain authenticated when the list is empty", async () => {
      const app = appWithOrigins([]);
      expect((await request(app).get("/")).status).toBe(401);
      expect((await request(app).get("/").set("x-api-key", "test-secret-key-12345")).status).toBe(200);
    });

    test("only the exact configured Origin receives CORS permission", async () => {
      const app = appWithOrigins(["capacitor://localhost"]);
      const allowed = await request(app).get("/").set("Origin", "capacitor://localhost").set("x-api-key", "test-secret-key-12345");
      const denied = await request(app).get("/").set("Origin", "capacitor://localhost.evil").set("x-api-key", "test-secret-key-12345");
      const empty = await request(appWithOrigins([])).get("/").set("Origin", "https://example.com").set("x-api-key", "test-secret-key-12345");
      expect(allowed.headers["access-control-allow-origin"]).toBe("capacitor://localhost");
      expect(denied.headers["access-control-allow-origin"]).toBeUndefined();
      expect(empty.headers["access-control-allow-origin"]).toBeUndefined();
    });
  });

  test("Access to disallowed table mqtt_history → 400", async () => {
    const res = await request(app)
      .get("/data/mqtt_history")
      .set("x-api-key", "test-secret-key-12345");
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("not allowed");
  });

  test("Access to disallowed table scenarios → 400", async () => {
    const res = await request(app)
      .get("/data/scenarios")
      .set("x-api-key", "test-secret-key-12345");
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("not allowed");
  });

  test("SQL injection in table name → 400", async () => {
    const res = await request(app)
      .get("/data/sos;DROP TABLE sos")
      .set("x-api-key", "test-secret-key-12345");
    expect(res.status).toBe(400);
  });

  test("All allowed tables are accessible", async () => {
    const allowedTables = ["individuals", "rooms", "sos", "settings", "push_tokens", "alert_rules"];
    for (const table of allowedTables) {
      const res = await request(app)
        .get(`/data/${table}`)
        .set("x-api-key", "test-secret-key-12345");
      expect(res.status).toBe(200);
      expect(res.body.status).toBe("ok");
    }
  });
});
