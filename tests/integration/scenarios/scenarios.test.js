/**
 * Integration Tests: Scenarios API & ScenarioEngine
 * ===================================================
 * Tests scenario CRUD routes and the ScenarioEngine evaluation logic.
 */

jest.mock("../../../config", () => ({
  CONF_tablesAllowedForAPI:          ["individuals", "rooms", "users", "sos", "settings", "push_tokens", "alert_rules"],
  CONF_tablesMaxEntriesReturned:     500,
  CONF_apiKey:                       "",  // dev mode
  CONF_apiCallTimeoutMilliseconds:   3000,
  CONF_scenarioCooldownMilliseconds: 500,  // short cooldown for tests
  CONF_scanTimeDefaultSeconds:       30,
  CONF_bridges:                      ["ZigBee", "HTTP", "Bluetooth", "LoRa"],
  CONF_corsURL:                      "",
  CONF_baseURL:                      "http://localhost",
}));

const request = require("supertest");
const scenarioTriggers = require("../../../server/libs/scenarios/scenarioTriggers");
const scenarioActions = require("../../../server/libs/scenarios/scenarioActions");
const { createTestDatabase, setupGlobals, createTestApp, insertTestDevice } = require("../../setup");

let app, db;
let sensor001ID; // numeric PK for sensor_001 (bluetooth)
let light001ID;  // numeric PK for light_001 (zigbee)

beforeAll(() => {
  db  = createTestDatabase();
  setupGlobals(db);

  // Set up AlertsEngine (needed for notification/push_notification scenario actions)
  const AlertsEngine = require("../../../server/libs/alerts/AlertsEngine");
  global.alertsEngine = new AlertsEngine();

  // Set up ScenarioEngine
  const ScenarioEngine = require("../../../server/libs/scenarios/ScenarioEngine");
  global.scenarioEngine = new ScenarioEngine();

  app = createTestApp();
});

afterAll(() => {
  db.close();
});

// ─── Scenario CRUD ──────────────────────────────────────────────────────────

describe("Scenario CRUD", () => {
  let scenarioID;

  beforeAll(() => {
    // Insert devices referenced in scenarios; capture numeric IDs
    const sensor001 = insertTestDevice(db, { uuid: "sensor_001", bridge: "bluetooth", productName: "BangleJS2" });
    const light001  = insertTestDevice(db, { uuid: "light_001", bridge: "zigbee", productName: "IKEA TRADFRI" });
    sensor001ID = sensor001.deviceID;
    light001ID  = light001.deviceID;
  });

  test("POST /scenarios - create scenario → 200 with ID", async () => {
    const res = await request(app)
      .post("/scenarios")
      .send({
        name:             "High Heartrate Alert",
        description:      "Alert when heartRate exceeds 100",
        priority:         1,
        icon:             "heart",
        triggers: [{
          type:      "device_value",
          uuid:      "sensor_001",
          bridge:    "bluetooth",
          property:  "heartRate",
          operator:  "greater",
          value:     "100",
          valueType: "Numeric",
        }],
        actions: [{
          type:      "set_device_value",
          uuid:      "light_001",
          bridge:    "zigbee",
          property:  "state",
          value:     "on",
          valueType: "String",
          delay:     0,
        }],
      });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(typeof res.body.ID).toBe("number");
    scenarioID = Number(res.body.ID);
  });

  test("GET /scenarios/all - returns created scenario", async () => {
    const res = await request(app).get("/scenarios/all");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(res.body.results.length).toBeGreaterThanOrEqual(1);

    const scenario = res.body.results.find((s) => s.scenarioID === scenarioID);
    expect(scenario).toBeDefined();
    expect(scenario.name).toBe("High Heartrate Alert");
    expect(scenario.enabled).toBe(true);
    expect(scenario.triggers.length).toBe(1);
    expect(scenario.actions.length).toBe(1);
    expect(scenario.triggers[0].type).toBe("device_value");
    expect(scenario.triggers[0].operator).toBe("greater");
    expect(scenario.triggers[0].value).toBe("100");
    expect(scenario.actions[0].type).toBe("set_device_value");
  });

  test("GET /scenarios/:id - returns single scenario with triggers & actions", async () => {
    const res = await request(app).get(`/scenarios/${scenarioID}`);
    expect(res.status).toBe(200);
    expect(res.body.results.length).toBe(1);
    expect(res.body.results[0].triggers.length).toBe(1);
    expect(res.body.results[0].actions.length).toBe(1);
    expect(res.body.results[0].actions[0].property).toBe("state");
  });

  test("GET /scenarios/:id - non-existent → 400", async () => {
    const res = await request(app).get("/scenarios/99999");
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("Scenario not found");
  });

  test("PATCH /scenarios/:id - update name and add second action", async () => {
    const res = await request(app)
      .patch(`/scenarios/${scenarioID}`)
      .send({
        name: "Updated Alert",
        actions: [
          { type: "set_device_value", uuid: "light_001", bridge: "zigbee", property: "state", value: "on", valueType: "String", delay: 0 },
          { type: "set_device_value", uuid: "light_001", bridge: "zigbee", property: "brightness", value: "254", valueType: "Numeric", delay: 0 },
        ],
      });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");

    // Verify update
    const check = await request(app).get(`/scenarios/${scenarioID}`);
    expect(check.body.results[0].name).toBe("Updated Alert");
    expect(check.body.results[0].actions.length).toBe(2);
  });

  test("PATCH /scenarios/:id - update non-existent → 400", async () => {
    const res = await request(app)
      .patch("/scenarios/99999")
      .send({ name: "Ghost" });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("Scenario not found");
  });

  test("POST /scenarios - missing required fields → 400", async () => {
    const res = await request(app)
      .post("/scenarios")
      .send({ name: "No Triggers" });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("Missing required fields");
  });

  test("POST /scenarios - triggers not an array → 400", async () => {
    const res = await request(app)
      .post("/scenarios")
      .send({ name: "Bad", triggers: "not-array", actions: [] });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("must be arrays");
  });

  test("POST /scenarios - invalid pause action → 400", async () => {
    const res = await request(app)
      .post("/scenarios")
      .send({
        name: "Invalid Pause",
        triggers: [{ type: "time", value: "08:00" }],
        actions: [{ type: "pause", value: "0", delay: 0 }],
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain("Invalid pause action");
  });

  test("POST /scenarios - pause delay is normalized to 0", async () => {
    const res = await request(app)
      .post("/scenarios")
      .send({
        name: "Pause Delay Normalize",
        triggers: [{ type: "time", value: "08:00" }],
        actions: [{ type: "pause", value: "5", delay: 99 }],
      });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");

    const scenarioIDLocal = Number(res.body.ID);
    const pauseAction     = db.prepare("SELECT * FROM scenarios_actions WHERE scenarioID = ? LIMIT 1").get(scenarioIDLocal);

    expect(pauseAction).toBeDefined();
    expect(pauseAction.type).toBe("pause");
    expect(Number(pauseAction.delay)).toBe(0);

    db.prepare("DELETE FROM scenarios WHERE scenarioID = ?").run(scenarioIDLocal);
    db.prepare("DELETE FROM scenarios_triggers WHERE scenarioID = ?").run(scenarioIDLocal);
    db.prepare("DELETE FROM scenarios_actions WHERE scenarioID = ?").run(scenarioIDLocal);
  });

  test("POST /scenarios - notification delays are normalized to 0", async () => {
    const res = await request(app)
      .post("/scenarios")
      .send({
        name: "Notification Delay Normalize",
        triggers: [{ type: "time", value: "08:00" }],
        actions: [
          { type: "push_notification", value: "Title", property: "Body", delay: 42 },
          { type: "notification", value: "Local Alert", delay: 77 }
        ],
      });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");

    const scenarioIDLocal = Number(res.body.ID);
    const actions         = db.prepare("SELECT * FROM scenarios_actions WHERE scenarioID = ? ORDER BY actionID ASC").all(scenarioIDLocal);

    expect(actions.length).toBe(2);
    expect(actions[0].type).toBe("push_notification");
    expect(Number(actions[0].delay)).toBe(0);
    expect(actions[1].type).toBe("notification");
    expect(Number(actions[1].delay)).toBe(0);

    db.prepare("DELETE FROM scenarios WHERE scenarioID = ?").run(scenarioIDLocal);
    db.prepare("DELETE FROM scenarios_triggers WHERE scenarioID = ?").run(scenarioIDLocal);
    db.prepare("DELETE FROM scenarios_actions WHERE scenarioID = ?").run(scenarioIDLocal);
  });

  test("POST /scenarios/:id/execute - manual execution", async () => {
    const res = await request(app).post(`/scenarios/${scenarioID}/execute`);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");

    // Verify MQTT was published (executeAction publishes to bridge/devices/values/set)
    // The actions have a delay, so we wait a short moment for setTimeout to fire
    await new Promise((r) => setTimeout(r, 100));
    expect(global.mqttClient.publish).toHaveBeenCalled();
  });

  test("POST /scenarios/99999/execute - non-existent → 400", async () => {
    const res = await request(app).post("/scenarios/99999/execute");
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("Scenario not found");
  });

  test("DELETE /scenarios/:id → 200", async () => {
    // Create a throwaway scenario
    const create = await request(app)
      .post("/scenarios")
      .send({
        name: "ToDelete", icon: "trash",
        triggers: [{ type: "device_value", uuid: "sensor_001", bridge: "bluetooth", property: "heartRate", operator: "equals", value: "0" }],
        actions:  [{ type: "set_device_value", uuid: "light_001", bridge: "zigbee", property: "state", value: "off" }],
      });
    const deleteID = Number(create.body.ID);

    const res = await request(app).delete(`/scenarios/${deleteID}`);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");

    // Verify deleted
    const check = await request(app).get(`/scenarios/${deleteID}`);
    expect(check.status).toBe(400);
    expect(check.body.error).toContain("Scenario not found");

    // Verify triggers and actions also deleted
    const triggers = db.prepare("SELECT * FROM scenarios_triggers WHERE scenarioID = ?").all(deleteID);
    const actions  = db.prepare("SELECT * FROM scenarios_actions WHERE scenarioID = ?").all(deleteID);
    expect(triggers.length).toBe(0);
    expect(actions.length).toBe(0);
  });

  test("DELETE /scenarios/99999 - non-existent → 400", async () => {
    const res = await request(app).delete("/scenarios/99999");
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("Scenario not found");
  });
});

// ─── ScenarioEngine ────────────────────────────────────────────────────────

describe("ScenarioEngine", () => {
  let scenarioID;

  beforeAll(() => {
    // Create a scenario in DB: heartRate > 50 → turn on light
    // sensor001ID and light001ID were set in "Scenario CRUD" beforeAll above
    const result = db.prepare(
      "INSERT INTO scenarios (name, description, enabled, priority, icon) VALUES (?, ?, 1, 1, ?)"
    ).run("Engine Test", "Heartrate alert", "heart");
    scenarioID = result.lastInsertRowid;

    db.prepare(
      "INSERT INTO scenarios_triggers (scenarioID, type, deviceID, property, operator, value, valueType) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).run(scenarioID, "device_value", sensor001ID, "heartRate", "greater", "50", "Numeric");

    db.prepare(
      "INSERT INTO scenarios_actions (scenarioID, type, deviceID, property, value, valueType, delay) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).run(scenarioID, "set_device_value", light001ID, "state", "on", "String", 0);
  });

  beforeEach(() => {
    global.mqttClient.publish.mockClear();
    global.scenarioEngine.executionCooldowns.clear();
    db.prepare("DELETE FROM alerts WHERE source = 'scenario'").run(); // clean up scenario alerts between tests
  });

  test("compareValues - equals (String)", () => {
    expect(scenarioTriggers.compareValues("on", "equals", "on", "String")).toBe(true);
    expect(scenarioTriggers.compareValues("on", "equals", "off", "String")).toBe(false);
  });

  test("compareValues - equals (Numeric)", () => {
    expect(scenarioTriggers.compareValues(100, "equals", "100", "Numeric")).toBe(true);
    expect(scenarioTriggers.compareValues(99, "equals", "100", "Numeric")).toBe(false);
  });

  test("compareValues - greater (Numeric)", () => {
    expect(scenarioTriggers.compareValues(101, "greater", "100", "Numeric")).toBe(true);
    expect(scenarioTriggers.compareValues(100, "greater", "100", "Numeric")).toBe(false);
    expect(scenarioTriggers.compareValues(99, "greater", "100", "Numeric")).toBe(false);
  });

  test("compareValues - less (Numeric)", () => {
    expect(scenarioTriggers.compareValues(50, "less", "100", "Numeric")).toBe(true);
    expect(scenarioTriggers.compareValues(100, "less", "100", "Numeric")).toBe(false);
  });

  test("compareValues - greater on String returns false", () => {
    expect(scenarioTriggers.compareValues("abc", "greater", "abc", "String")).toBe(false);
  });

  test("compareValues - between (Numeric)", () => {
    expect(scenarioTriggers.compareValues(75, "between", [50, 100], "Numeric")).toBe(true);
    expect(scenarioTriggers.compareValues(50, "between", [50, 100], "Numeric")).toBe(true);
    expect(scenarioTriggers.compareValues(100, "between", [50, 100], "Numeric")).toBe(true);
    expect(scenarioTriggers.compareValues(49, "between", [50, 100], "Numeric")).toBe(false);
    expect(scenarioTriggers.compareValues(101, "between", [50, 100], "Numeric")).toBe(false);
  });

  test("compareValues - between with JSON string", () => {
    expect(scenarioTriggers.compareValues(75, "between", "[50,100]", "Numeric")).toBe(true);
    expect(scenarioTriggers.compareValues(49, "between", "[50,100]", "Numeric")).toBe(false);
  });

  test("compareValues - between with invalid input returns false", () => {
    expect(scenarioTriggers.compareValues(75, "between", "not-json", "Numeric")).toBe(false);
    expect(scenarioTriggers.compareValues(75, "between", "[50]", "Numeric")).toBe(false);
    expect(scenarioTriggers.compareValues(75, "between", 50, "Numeric")).toBe(false);
  });

  test("compareValues - contains (String)", () => {
    expect(scenarioTriggers.compareValues("hello world", "contains", "world", "String")).toBe(true);
    expect(scenarioTriggers.compareValues("hello", "contains", "world", "String")).toBe(false);
  });

  test("compareValues - contains is case-insensitive", () => {
    expect(scenarioTriggers.compareValues("Hello World", "contains", "hello", "String")).toBe(true);
  });

  test("compareValues - unknown operator returns false", () => {
    expect(scenarioTriggers.compareValues(1, "unknown", 1, "Numeric")).toBe(false);
  });

  test("convertValue - Numeric", () => {
    expect(scenarioTriggers.convertValue("42.5", "Numeric")).toBe(42.5);
    expect(scenarioTriggers.convertValue("0", "Numeric")).toBe(0);
  });

  test("convertValue - Boolean", () => {
    expect(scenarioTriggers.convertValue("true", "Boolean")).toBe(true);
    expect(scenarioTriggers.convertValue("1", "Boolean")).toBe(true);
    expect(scenarioTriggers.convertValue(true, "Boolean")).toBe(true);
    expect(scenarioTriggers.convertValue("false", "Boolean")).toBe(false);
    expect(scenarioTriggers.convertValue("0", "Boolean")).toBe(false);
  });

  test("convertValue - String (default)", () => {
    expect(scenarioTriggers.convertValue(42, "String")).toBe("42");
    expect(scenarioTriggers.convertValue(42)).toBe("42");
  });

  test("handleEvent - triggers scenario when value > 50", async () => {
    await global.scenarioEngine.handleEvent("device_value", {
      uuid:     "sensor_001",
      bridge:   "bluetooth",
      property: "heartRate",
      value:    "80",
    });

    // Wait for delayed actions (delay=0, but uses setTimeout)
    await new Promise((r) => setTimeout(r, 100));

    expect(global.mqttClient.publish).toHaveBeenCalledWith(
      "zigbee/devices/values/set",
      expect.any(String)
    );

    // Verify the published message content
    const publishedMsg = JSON.parse(global.mqttClient.publish.mock.calls[0][1]);
    expect(publishedMsg.uuid).toBe("light_001");
    expect(publishedMsg.values.state).toBe("on");
  });

  test("handleEvent - applies device assignment context to the event", async () => {
    const roomID = db.prepare("INSERT INTO rooms (name) VALUES (?)").run("Scenario Room").lastInsertRowid;
    const individualID = db.prepare("INSERT INTO individuals (firstname, lastname, roomID) VALUES (?, ?, ?)")
      .run("Scenario", "Tester", roomID).lastInsertRowid;

    db.prepare("UPDATE devices SET individualID = ?, roomID = ? WHERE deviceID = ?")
      .run(individualID, roomID, sensor001ID);

    const scenarioResult = db.prepare(
      "INSERT INTO scenarios (name, enabled, priority, icon, individualID, roomID) VALUES (?, 1, 1, ?, ?, ?)"
    ).run("Context-bound scenario", "heart", individualID, roomID);
    const contextScenarioID = scenarioResult.lastInsertRowid;

    db.prepare(
      "INSERT INTO scenarios_triggers (scenarioID, type, deviceID, property, operator, value, valueType) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).run(contextScenarioID, "device_value", sensor001ID, "heartRate", "greater", "50", "Numeric");
    db.prepare("INSERT INTO scenarios_actions (scenarioID, type, value) VALUES (?, ?, ?)")
      .run(contextScenarioID, "notification", "Context scenario fired");

    await global.scenarioEngine.handleEvent("device_value", {
      uuid: "sensor_001", bridge: "bluetooth", property: "heartRate", value: "80",
    });
    await new Promise((resolve) => setTimeout(resolve, 100));

    const alert = db.prepare("SELECT * FROM alerts WHERE scenarioID = ?").get(contextScenarioID);
    expect(alert).toBeDefined();

    db.prepare("DELETE FROM alerts WHERE scenarioID = ?").run(contextScenarioID);
    db.prepare("DELETE FROM scenarios_actions WHERE scenarioID = ?").run(contextScenarioID);
    db.prepare("DELETE FROM scenarios_triggers WHERE scenarioID = ?").run(contextScenarioID);
    db.prepare("DELETE FROM scenarios WHERE scenarioID = ?").run(contextScenarioID);
    db.prepare("UPDATE devices SET individualID = NULL, roomID = NULL WHERE deviceID = ?").run(sensor001ID);
    db.prepare("DELETE FROM individuals WHERE individualID = ?").run(individualID);
    db.prepare("DELETE FROM rooms WHERE roomID = ?").run(roomID);
  });

  test("handleEvent - does NOT trigger when value ≤ 50", async () => {
    global.mqttClient.publish.mockClear();
    global.scenarioEngine.executionCooldowns.clear();

    await global.scenarioEngine.handleEvent("device_value", {
      uuid:     "sensor_001",
      bridge:   "bluetooth",
      property: "heartRate",
      value:    "30",
    });

    await new Promise((r) => setTimeout(r, 100));
    // publish may have been called for other things but NOT for zigbee/devices/values/set
    const setCalls = global.mqttClient.publish.mock.calls.filter((c) => c[0] === "zigbee/devices/values/set");
    expect(setCalls.length).toBe(0);
  });

  test("handleEvent - cooldown prevents rapid re-execution", async () => {
    global.mqttClient.publish.mockClear();
    global.scenarioEngine.executionCooldowns.clear();

    // First trigger
    await global.scenarioEngine.handleEvent("device_value", {
      uuid: "sensor_001", bridge: "bluetooth", property: "heartRate", value: "80",
    });

    // Second trigger immediately
    await global.scenarioEngine.handleEvent("device_value", {
      uuid: "sensor_001", bridge: "bluetooth", property: "heartRate", value: "90",
    });

    await new Promise((r) => setTimeout(r, 100));

    const setCalls = global.mqttClient.publish.mock.calls.filter((c) => c[0] === "zigbee/devices/values/set");
    expect(setCalls.length).toBe(1); // Only first one fires
  });

  test("handleEvent - cooldown expires, allows re-execution", async () => {
    global.mqttClient.publish.mockClear();
    global.scenarioEngine.executionCooldowns.clear();

    // First trigger
    await global.scenarioEngine.handleEvent("device_value", {
      uuid: "sensor_001", bridge: "bluetooth", property: "heartRate", value: "80",
    });

    // Wait for cooldown to expire (CONF_scenarioCooldownMilliseconds = 500)
    await new Promise((r) => setTimeout(r, 600));
    global.mqttClient.publish.mockClear();

    // Second trigger after cooldown
    await global.scenarioEngine.handleEvent("device_value", {
      uuid: "sensor_001", bridge: "bluetooth", property: "heartRate", value: "90",
    });

    await new Promise((r) => setTimeout(r, 100));

    const setCalls = global.mqttClient.publish.mock.calls.filter((c) => c[0] === "zigbee/devices/values/set");
    expect(setCalls.length).toBe(1);
  });

  test("handleEvent - disabled scenario does NOT trigger", async () => {
    db.prepare("UPDATE scenarios SET enabled = 0 WHERE scenarioID = ?").run(scenarioID);
    global.mqttClient.publish.mockClear();
    global.scenarioEngine.executionCooldowns.clear();

    await global.scenarioEngine.handleEvent("device_value", {
      uuid: "sensor_001", bridge: "bluetooth", property: "heartRate", value: "80",
    });

    await new Promise((r) => setTimeout(r, 100));
    const setCalls = global.mqttClient.publish.mock.calls.filter((c) => c[0] === "zigbee/devices/values/set");
    expect(setCalls.length).toBe(0);

    // Re-enable for subsequent tests
    db.prepare("UPDATE scenarios SET enabled = 1 WHERE scenarioID = ?").run(scenarioID);
  });

  test("getCurrentDeviceValue - returns null when no data", async () => {
    const val = await scenarioTriggers.getCurrentDeviceValue(99999, "temp");
    expect(val).toBeNull();
  });

  test("getCurrentDeviceValue - returns latest value from DB", async () => {
    db.prepare(
      "INSERT INTO mqtt_devices_values (deviceID, property, value, valueAsNumeric, dateTimeAsNumeric) VALUES (?, ?, ?, ?, ?)"
    ).run(sensor001ID, "heartRate", "75", 75, Date.now() - 1000);
    db.prepare(
      "INSERT INTO mqtt_devices_values (deviceID, property, value, valueAsNumeric, dateTimeAsNumeric) VALUES (?, ?, ?, ?, ?)"
    ).run(sensor001ID, "heartRate", "80", 80, Date.now());

    const val = await scenarioTriggers.getCurrentDeviceValue(sensor001ID, "heartRate");
    expect(val).toBe(80);
  });

  test("Scenario execution logs to scenarios_executions", async () => {
    global.scenarioEngine.executionCooldowns.clear();

    await global.scenarioEngine.handleEvent("device_value", {
      uuid: "sensor_001", bridge: "bluetooth", property: "heartRate", value: "80",
    });

    const executions = db.prepare("SELECT * FROM scenarios_executions WHERE scenarioID = ?").all(scenarioID);
    expect(executions.length).toBeGreaterThanOrEqual(1);
    expect(executions[executions.length - 1].triggerDeviceID).toBe(sensor001ID); // numeric FK
    expect(executions[executions.length - 1].success).toBe(1);
  });

  test("Scenario execution creates alert via notification action", async () => {
    // Add a notification action to the engine test scenario
    db.prepare(
      "INSERT INTO scenarios_actions (scenarioID, type, value, delay) VALUES (?, ?, ?, ?)"
    ).run(scenarioID, "notification", "Engine Test Notification", 0);

    global.scenarioEngine.executionCooldowns.clear();

    await global.scenarioEngine.handleEvent("device_value", {
      uuid: "sensor_001", bridge: "bluetooth", property: "heartRate", value: "80",
    });

    await new Promise((r) => setTimeout(r, 100));

    const alerts = db.prepare("SELECT * FROM alerts WHERE title = ? AND source = 'scenario'").all("Engine Test Notification");
    expect(alerts.length).toBeGreaterThanOrEqual(1);
  });

  test("pause action type does not publish MQTT", async () => {
    global.mqttClient.publish.mockClear();

    await scenarioActions.executeAction({ type: "pause", value: "2" }, { name: "Pause Scenario" }, null);

    const setCalls = global.mqttClient.publish.mock.calls.filter((c) => c[0] === "zigbee/devices/values/set");
    expect(setCalls.length).toBe(0);
  });

  test("pause adds cumulative delay for following actions", async () => {
    const actions = [
      { type: "set_device_value", delay: 0 },
      { type: "pause", value: "1", delay: 0 },
      { type: "set_device_value", delay: 1 }
    ];

    const timeoutSpy = jest.spyOn(global, "setTimeout").mockImplementation(() => 0);

    scenarioActions.scheduleScenarioActions(actions, { scenarioID: 999, name: "Pause Timeline" }, null);

    const timeoutDelays = timeoutSpy.mock.calls.map((c) => c[1]);
    expect(timeoutDelays).toEqual([0, 0, 2000]);

    timeoutSpy.mockRestore();
  });
});

// ─── Multi-Trigger Scenarios ────────────────────────────────────────────────

describe("Multi-Trigger Scenarios", () => {

  let multiScenarioID;

  beforeAll(() => {
    // Scenario: heartRate > 50 AND motion = yes → turn on light
    const result = db.prepare(
      "INSERT INTO scenarios (name, description, enabled, priority, icon) VALUES (?, ?, 1, 2, ?)"
    ).run("Multi Trigger", "Both conditions must be met", "alert");
    multiScenarioID = result.lastInsertRowid;

    db.prepare(
      "INSERT INTO scenarios_triggers (scenarioID, type, deviceID, property, operator, value, valueType) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).run(multiScenarioID, "device_value", sensor001ID, "heartRate", "greater", "50", "Numeric");

    db.prepare(
      "INSERT INTO scenarios_triggers (scenarioID, type, deviceID, property, operator, value, valueType) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).run(multiScenarioID, "device_value", sensor001ID, "motion", "equals", "yes", "String");

    db.prepare(
      "INSERT INTO scenarios_actions (scenarioID, type, deviceID, property, value, valueType, delay) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).run(multiScenarioID, "set_device_value", light001ID, "state", "on", "String", 0);
  });

  beforeEach(() => {
    global.mqttClient.publish.mockClear();
    global.scenarioEngine.executionCooldowns.clear();
  });

  test("Multi-trigger: all conditions met → triggers", async () => {
    // Seed existing motion value = "yes" in DB
    db.prepare(
      "INSERT INTO mqtt_devices_values (deviceID, property, value, valueAsNumeric, dateTimeAsNumeric) VALUES (?, ?, ?, ?, ?)"
    ).run(sensor001ID, "motion", "yes", 0, Date.now());

    await global.scenarioEngine.handleEvent("device_value", {
      uuid: "sensor_001", bridge: "bluetooth", property: "heartRate", value: "80",
    });

    await new Promise((r) => setTimeout(r, 100));
    const setCalls = global.mqttClient.publish.mock.calls.filter((c) => c[0] === "zigbee/devices/values/set");
    expect(setCalls.length).toBeGreaterThanOrEqual(1);
  });

  test("Multi-trigger: one condition NOT met → multi-trigger scenario does NOT fire", async () => {
    // Disable the single-trigger scenario to avoid interference
    const singleTriggerScenarios = db.prepare("SELECT scenarioID FROM scenarios WHERE name = 'Engine Test'").all();
    for (const s of singleTriggerScenarios) {
      db.prepare("UPDATE scenarios SET enabled = 0 WHERE scenarioID = ?").run(s.scenarioID);
    }

    // Set motion = "no" in DB
    db.prepare("DELETE FROM mqtt_devices_values WHERE deviceID = ? AND property = ?").run(sensor001ID, "motion");
    db.prepare(
      "INSERT INTO mqtt_devices_values (deviceID, property, value, valueAsNumeric, dateTimeAsNumeric) VALUES (?, ?, ?, ?, ?)"
    ).run(sensor001ID, "motion", "no", 0, Date.now());

    await global.scenarioEngine.handleEvent("device_value", {
      uuid: "sensor_001", bridge: "bluetooth", property: "heartRate", value: "80",
    });

    await new Promise((r) => setTimeout(r, 100));
    const setCalls = global.mqttClient.publish.mock.calls.filter((c) => c[0] === "zigbee/devices/values/set");
    expect(setCalls.length).toBe(0);

    // Re-enable for other tests
    for (const s of singleTriggerScenarios) {
      db.prepare("UPDATE scenarios SET enabled = 1 WHERE scenarioID = ?").run(s.scenarioID);
    }
  });
});

// ─── Alert Trigger Scenarios ────────────────────────────────────────────────

describe("Alert Trigger Scenarios", () => {

  let careScenarioID;
  let careRuleID;
  let careRoomID;
  let careIndividualID;
  let glass001ID; // numeric PK for glass_001 device

  beforeAll(() => {
    careRoomID       = db.prepare("INSERT INTO rooms (name) VALUES (?)").run("Hydration Room").lastInsertRowid;
    careIndividualID = db.prepare("INSERT INTO individuals (firstname, lastname, roomID) VALUES (?, ?, ?)").run("Lea", "Example", careRoomID).lastInsertRowid;

    // Insert glass_001 device so it can be used as a numeric FK in triggers
    const glass001 = insertTestDevice(db, { uuid: "glass_001", bridge: "http", productName: "DrinkSensor" });
    glass001ID     = glass001.deviceID;

    careRuleID = db.prepare(
      "INSERT INTO alert_rules (title, sourceProperty, aggregationType, aggregationWindowHours, thresholdMin, minReadings) VALUES (?, ?, ?, ?, ?, ?)"
    ).run("Hydration risk detected", "drink_ml", "SumBelowThreshold", 72, 1500, 3).lastInsertRowid;

    const scenarioResult = db.prepare(
      "INSERT INTO scenarios (name, description, enabled, priority, icon, roomID, individualID) VALUES (?, ?, 1, 3, ?, ?, ?)"
    ).run("Hydration Alert", "React to hydration alerts", "water", careRoomID, careIndividualID);
    careScenarioID = scenarioResult.lastInsertRowid;

    db.prepare(
      "INSERT INTO scenarios_triggers (scenarioID, type, property) VALUES (?, ?, ?)"
    ).run(careScenarioID, "alert_opened", String(careRuleID));

    db.prepare(
      "INSERT INTO scenarios_actions (scenarioID, type, value, delay) VALUES (?, ?, ?, ?)"
    ).run(careScenarioID, "notification", "Hydration scenario triggered", 0);
  });

  beforeEach(() => {
    global.mqttClient.publish.mockClear();
    global.scenarioEngine.executionCooldowns.clear();
  });

  test("alert_opened trigger executes matching scenario", async () => {
    await global.scenarioEngine.handleEvent("alert_opened", {
      alertID:   1,
      ruleID:    careRuleID,
      alertType: "SumBelowThreshold",
      score:     0.8,
      deviceID:  glass001ID, // numeric FK from AlertsEngine
      individualID: careIndividualID,
      roomID:    careRoomID
    });

    await new Promise((r) => setTimeout(r, 100));

    const alerts = db.prepare("SELECT * FROM alerts WHERE title = ? AND source = 'scenario'").all("Hydration scenario triggered");
    expect(alerts.length).toBeGreaterThanOrEqual(1);
  });

  test("alert_opened trigger respects scenario individual and room context", async () => {
    global.scenarioEngine.executionCooldowns.clear();

    await global.scenarioEngine.handleEvent("alert_opened", {
      alertID:      2,
      ruleID:       careRuleID,
      alertType:    "SumBelowThreshold",
      score:        0.8,
      deviceID:     glass001ID,
      individualID: 999,
      roomID:       999
    });

    await new Promise((r) => setTimeout(r, 100));

    const alerts = db.prepare("SELECT * FROM alerts WHERE title = ? AND source = 'scenario'").all("Hydration scenario triggered");
    expect(alerts.length).toBe(1);
  });

  test("alert trigger with device filter only fires for matching device", async () => {
    const deviceScenarioID = db.prepare(
      "INSERT INTO scenarios (name, description, enabled, priority, icon, roomID, individualID) VALUES (?, ?, 1, 3, ?, ?, ?)"
    ).run("Device-Specific Hydration Alert", "Only glass_001", "water", 0, 0).lastInsertRowid;

    // Use numeric glass001ID as FK; no bridge column in scenarios_triggers
    db.prepare(
      "INSERT INTO scenarios_triggers (scenarioID, type, property, deviceID) VALUES (?, ?, ?, ?)"
    ).run(deviceScenarioID, "alert_opened", String(careRuleID), glass001ID);

    db.prepare(
      "INSERT INTO scenarios_actions (scenarioID, type, value, delay) VALUES (?, ?, ?, ?)"
    ).run(deviceScenarioID, "notification", "Device-specific hydration alert", 0);

    global.scenarioEngine.executionCooldowns.clear();

    // Matching device - should trigger
    await global.scenarioEngine.handleEvent("alert_opened", {
      alertID:      10,
      ruleID:       careRuleID,
      alertType:    "SumBelowThreshold",
      score:        0.8,
      deviceID:     glass001ID, // numeric - matches trigger.deviceID
      individualID: 0,
      roomID:       0
    });

    await new Promise((r) => setTimeout(r, 100));

    const alertsMatch = db.prepare("SELECT * FROM alerts WHERE title = ? AND source = 'scenario'").all("Device-specific hydration alert");
    expect(alertsMatch.length).toBe(1);

    global.scenarioEngine.executionCooldowns.clear();

    // Non-matching device - should NOT trigger
    await global.scenarioEngine.handleEvent("alert_opened", {
      alertID:      11,
      ruleID:       careRuleID,
      alertType:    "SumBelowThreshold",
      score:        0.8,
      deviceID:     99999, // numeric - does not match glass001ID
      individualID: 0,
      roomID:       0
    });

    await new Promise((r) => setTimeout(r, 100));

    const alertsNoMatch = db.prepare("SELECT * FROM alerts WHERE title = ? AND source = 'scenario'").all("Device-specific hydration alert");
    expect(alertsNoMatch.length).toBe(1); // Still only 1 from before
  });
});

// ─── Event-Based Triggers (device_disconnected, device_connected, battery_low) ──

describe("Event-Based Triggers", () => {

  beforeEach(() => {
    global.mqttClient.publish.mockClear();
    global.scenarioEngine.executionCooldowns.clear();
  });

  test("device_disconnected trigger fires on disconnect event", async () => {
    const result = db.prepare(
      "INSERT INTO scenarios (name, description, enabled, priority, icon) VALUES (?, ?, 1, 1, ?)"
    ).run("Disconnect Alert", "Device went offline", "wifi-off");
    const sid = result.lastInsertRowid;

    db.prepare(
      "INSERT INTO scenarios_triggers (scenarioID, type, deviceID) VALUES (?, ?, ?)"
    ).run(sid, "device_disconnected", sensor001ID);

    db.prepare(
      "INSERT INTO scenarios_actions (scenarioID, type, deviceID, property, value, valueType, delay) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).run(sid, "set_device_value", light001ID, "state", "on", "String", 0);

    await global.scenarioEngine.handleEvent("device_disconnected", {
      uuid: "sensor_001", bridge: "bluetooth",
    });

    await new Promise((r) => setTimeout(r, 100));
    const setCalls = global.mqttClient.publish.mock.calls.filter((c) => c[0] === "zigbee/devices/values/set");
    expect(setCalls.length).toBe(1);

    db.prepare("DELETE FROM scenarios WHERE scenarioID = ?").run(sid);
    db.prepare("DELETE FROM scenarios_triggers WHERE scenarioID = ?").run(sid);
    db.prepare("DELETE FROM scenarios_actions WHERE scenarioID = ?").run(sid);
  });

  test("device_connected trigger fires on connect event", async () => {
    const result = db.prepare(
      "INSERT INTO scenarios (name, description, enabled, priority, icon) VALUES (?, ?, 1, 1, ?)"
    ).run("Reconnect Alert", "Device back online", "wifi");
    const sid = result.lastInsertRowid;

    db.prepare(
      "INSERT INTO scenarios_triggers (scenarioID, type, deviceID) VALUES (?, ?, ?)"
    ).run(sid, "device_connected", sensor001ID);

    db.prepare(
      "INSERT INTO scenarios_actions (scenarioID, type, deviceID, property, value, valueType, delay) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).run(sid, "set_device_value", light001ID, "state", "off", "String", 0);

    await global.scenarioEngine.handleEvent("device_connected", {
      uuid: "sensor_001", bridge: "bluetooth",
    });

    await new Promise((r) => setTimeout(r, 100));
    const setCalls = global.mqttClient.publish.mock.calls
      .filter((c) => c[0] === "zigbee/devices/values/set")
      .map((c) => JSON.parse(c[1]))
      .filter((message) => message.uuid === "light_001" && message.values && message.values.state === "off");
    expect(setCalls.length).toBe(1);

    db.prepare("DELETE FROM scenarios WHERE scenarioID = ?").run(sid);
    db.prepare("DELETE FROM scenarios_triggers WHERE scenarioID = ?").run(sid);
    db.prepare("DELETE FROM scenarios_actions WHERE scenarioID = ?").run(sid);
  });

  test("battery_low trigger fires when battery below threshold", async () => {
    const result = db.prepare(
      "INSERT INTO scenarios (name, description, enabled, priority, icon) VALUES (?, ?, 1, 1, ?)"
    ).run("Low Battery", "Battery critical", "battery");
    const sid = result.lastInsertRowid;

    db.prepare(
      "INSERT INTO scenarios_triggers (scenarioID, type, deviceID, value) VALUES (?, ?, ?, ?)"
    ).run(sid, "battery_low", sensor001ID, "20");

    db.prepare(
      "INSERT INTO scenarios_actions (scenarioID, type, value) VALUES (?, ?, ?)"
    ).run(sid, "notification", "Battery is low!");

    await global.scenarioEngine.handleEvent("battery_low", {
      uuid: "sensor_001", bridge: "bluetooth", property: "battery", value: "15",
    });

    await new Promise((r) => setTimeout(r, 100));
    const alerts = db.prepare("SELECT * FROM alerts WHERE title = ? AND source = 'scenario'").all("Battery is low!");
    expect(alerts.length).toBeGreaterThanOrEqual(1);

    db.prepare("DELETE FROM scenarios WHERE scenarioID = ?").run(sid);
    db.prepare("DELETE FROM scenarios_triggers WHERE scenarioID = ?").run(sid);
    db.prepare("DELETE FROM scenarios_actions WHERE scenarioID = ?").run(sid);
  });

  test("battery_low trigger does NOT fire when battery above threshold", async () => {
    const result = db.prepare(
      "INSERT INTO scenarios (name, description, enabled, priority, icon) VALUES (?, ?, 1, 1, ?)"
    ).run("Low Battery No Fire", "Battery ok", "battery");
    const sid = result.lastInsertRowid;

    db.prepare(
      "INSERT INTO scenarios_triggers (scenarioID, type, deviceID, value) VALUES (?, ?, ?, ?)"
    ).run(sid, "battery_low", sensor001ID, "20");

    db.prepare(
      "INSERT INTO scenarios_actions (scenarioID, type, value) VALUES (?, ?, ?)"
    ).run(sid, "notification", "Should not appear");

    await global.scenarioEngine.handleEvent("battery_low", {
      uuid: "sensor_001", bridge: "bluetooth", property: "battery", value: "50",
    });

    await new Promise((r) => setTimeout(r, 100));
    const alerts = db.prepare("SELECT * FROM alerts WHERE title = ? AND source = 'scenario'").all("Should not appear");
    expect(alerts.length).toBe(0);

    db.prepare("DELETE FROM scenarios WHERE scenarioID = ?").run(sid);
    db.prepare("DELETE FROM scenarios_triggers WHERE scenarioID = ?").run(sid);
    db.prepare("DELETE FROM scenarios_actions WHERE scenarioID = ?").run(sid);
  });

  test("push_notification action type works", async () => {
    const result = db.prepare(
      "INSERT INTO scenarios (name, description, enabled, priority, icon) VALUES (?, ?, 1, 1, ?)"
    ).run("Push Test", "Push scenario", "bell");
    const sid = result.lastInsertRowid;

    db.prepare(
      "INSERT INTO scenarios_triggers (scenarioID, type, deviceID, property, operator, value, valueType) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).run(sid, "device_value", sensor001ID, "heartRate", "greater", "50", "Numeric");

    db.prepare(
      "INSERT INTO scenarios_actions (scenarioID, type, value, property) VALUES (?, ?, ?, ?)"
    ).run(sid, "push_notification", "Alert!", "Heart rate too high");

    // Mock pushService
    const mockPushService = { sendAll: jest.fn() };
    global.scenarioEngine.pushService = mockPushService;

    await global.scenarioEngine.handleEvent("device_value", {
      uuid: "sensor_001", bridge: "bluetooth", property: "heartRate", value: "80",
    });

    await new Promise((r) => setTimeout(r, 100));
    expect(mockPushService.sendAll).toHaveBeenCalledWith("Alert!", "Heart rate too high");

    // A push_notification should also create a scenario alert in the database
    const alert = db.prepare("SELECT * FROM alerts WHERE scenarioID = ? AND source = 'scenario'").get(sid);
    expect(alert).toBeTruthy();
    expect(alert.title).toBe("Alert!");
    expect(alert.summary).toBe("Heart rate too high");

    global.scenarioEngine.pushService = null;
    db.prepare("DELETE FROM alerts WHERE scenarioID = ?").run(sid);
    db.prepare("DELETE FROM scenarios WHERE scenarioID = ?").run(sid);
    db.prepare("DELETE FROM scenarios_triggers WHERE scenarioID = ?").run(sid);
    db.prepare("DELETE FROM scenarios_actions WHERE scenarioID = ?").run(sid);
  });

  test("time trigger fires at matching time", async () => {
    const result = db.prepare(
      "INSERT INTO scenarios (name, description, enabled, priority, icon) VALUES (?, ?, 1, 1, ?)"
    ).run("Morning Alarm", "Turn on light at 08:00", "alarm");
    const sid = result.lastInsertRowid;

    db.prepare(
      "INSERT INTO scenarios_triggers (scenarioID, type, value) VALUES (?, ?, ?)"
    ).run(sid, "time", "08:00");

    db.prepare(
      "INSERT INTO scenarios_actions (scenarioID, type, deviceID, property, value, valueType) VALUES (?, ?, ?, ?, ?, ?)"
    ).run(sid, "set_device_value", light001ID, "state", "on", "String");

    global.scenarioEngine.executionCooldowns.clear();

    await global.scenarioEngine.handleTimeEvent("08:00");
    await new Promise((r) => setTimeout(r, 100));

    const exec = db.prepare("SELECT * FROM scenarios_executions WHERE scenarioID = ? ORDER BY executionID DESC LIMIT 1").get(sid);
    expect(exec).toBeDefined();
    expect(exec.success).toBe(1);

    db.prepare("DELETE FROM scenarios WHERE scenarioID = ?").run(sid);
    db.prepare("DELETE FROM scenarios_triggers WHERE scenarioID = ?").run(sid);
    db.prepare("DELETE FROM scenarios_actions WHERE scenarioID = ?").run(sid);
    db.prepare("DELETE FROM scenarios_executions WHERE scenarioID = ?").run(sid);
  });

  test("time trigger does NOT fire at non-matching time", async () => {
    const result = db.prepare(
      "INSERT INTO scenarios (name, description, enabled, priority, icon) VALUES (?, ?, 1, 1, ?)"
    ).run("Morning Alarm 2", "Turn on light at 08:00", "alarm");
    const sid = result.lastInsertRowid;

    db.prepare(
      "INSERT INTO scenarios_triggers (scenarioID, type, value) VALUES (?, ?, ?)"
    ).run(sid, "time", "08:00");

    db.prepare(
      "INSERT INTO scenarios_actions (scenarioID, type, deviceID, property, value, valueType) VALUES (?, ?, ?, ?, ?, ?)"
    ).run(sid, "set_device_value", light001ID, "state", "on", "String");

    global.scenarioEngine.executionCooldowns.clear();

    await global.scenarioEngine.handleTimeEvent("09:00");
    await new Promise((r) => setTimeout(r, 100));

    const exec = db.prepare("SELECT * FROM scenarios_executions WHERE scenarioID = ?").get(sid);
    expect(exec).toBeUndefined();

    db.prepare("DELETE FROM scenarios WHERE scenarioID = ?").run(sid);
    db.prepare("DELETE FROM scenarios_triggers WHERE scenarioID = ?").run(sid);
    db.prepare("DELETE FROM scenarios_actions WHERE scenarioID = ?").run(sid);
  });
});
