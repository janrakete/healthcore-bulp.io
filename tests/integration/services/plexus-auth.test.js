/**
 * Integration Tests: Plexus User Sessions
 * ================================================
 * Verifies login and protected API forwarding through the Plexus client.
 */

jest.mock("../../../config", () => ({
  CONF_plexusIdentifier: "test-instance",
  CONF_plexusURL: "ws://localhost",
  CONF_plexusApiKey: "test-plexus-key",
  CONF_plexusHeartbeatIntervalSeconds: 3600,
  CONF_plexusHeartbeatTimeoutSeconds: 10,
  CONF_plexusReconnectDelaySecondsBase: 60,
  CONF_plexusReconnectDelaySecondsMax: 60,
  CONF_baseURL: "http://localhost",
  CONF_tlsPath: "/missing/tls/",
  CONF_apiKey: "test-api-key",
  CONF_apiAuthJwtSecret: "test-session-secret-with-at-least-32-characters",
  CONF_apiAuthJwtSessionHours: 8,
  CONF_usersPasswordLengthMin: 12,
}));
jest.mock("websocket", () => ({
  client: class extends require("events").EventEmitter {
    connect() {}
  }
}));

const express = require("express");
const { EventEmitter } = require("events");
const config = require("../../../config");
const { createTestDatabase, setupGlobals } = require("../../setup");
const userAuth = require("../../../server/libs/auth/userAuth");
const apiAuth = require("../../../server/middleware/auth");
const PlexusClient = require("../../../server/libs/plexus/PlexusClient");

/**
 * Waits briefly for the mocked Plexus connection to emit a response.
 * @param {Array<Object>} sent - Outgoing mocked messages
 * @param {string} uuid - Response correlation ID
 * @returns {Promise<Object>}
 */
async function responseFor(sent, uuid) {
  for (let i = 0; i < 100; i++) {
    const response = sent.find(item => item.uuid === uuid);
    if (response) return response;

    await new Promise(resolve => setTimeout(resolve, 20));
  }

  throw new Error("Plexus response timeout");
}

test("Plexus forwards the user session and refuses a revoked session", async () => {
  const db = createTestDatabase();
  setupGlobals(db);
  const app = express();
  app.get("/protected", apiAuth, (req, res) => res.json({ status: "ok", userID: req.authSession.userID }));
  const server = await new Promise(resolve => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  config.CONF_baseURL = "http://127.0.0.1";
  config.CONF_portServer = server.address().port;
  const client = new PlexusClient();
  const connection = new EventEmitter();
  const sent = [];
  connection.sendUTF = text => sent.push(JSON.parse(text));
  const deliver = payload => connection.emit("message", { type: "utf8", utf8Data: JSON.stringify(payload) });

  try {
    const user = await userAuth.userCreate("plexus-user", "strong plexus password");
    client.connect();
    client.webserviceClient.emit("connect", connection);
    deliver({ type: "authenticate", status: "ok", clientID: "test" });
    deliver({ type: "login", username: "plexus-user", password: "strong plexus password", uuid: "login" });
    const login = await responseFor(sent, "login");
    expect(login.status).toBe("ok");
    deliver({ type: "call", call: "/protected", method: "GET", token: login.content.token, uuid: "first" });
    expect((await responseFor(sent, "first")).content.userID).toBe(user.userID);
    userAuth.sessionRevoke(userAuth.sessionGet(login.content.token).sessionID);
    deliver({ type: "call", call: "/protected", method: "GET", token: login.content.token, uuid: "revoked" });
    expect((await responseFor(sent, "revoked")).status).toBe("error");
  }
  finally {
    clearInterval(client.heartbeatTimer);
    clearTimeout(client.heartbeatTimeout);
    clearTimeout(client.reconnectTimer);
    await new Promise(resolve => server.close(resolve));
    db.close();
  }
});
