jest.mock("../../../config", () => ({
  CONF_tablesAllowedForAPI:          ["individuals", "rooms", "users", "sos", "settings", "push_tokens", "alert_rules"],
  CONF_tablesMaxEntriesReturned:     500,
  CONF_apiKey:                       "assistant-test-key",
  CONF_apiAuthJwtSecret:                "test-session-secret-with-at-least-32-characters",
  CONF_apiCallTimeoutMilliseconds:   1000,
  CONF_scenarioCooldownMilliseconds: 5000,
  CONF_scanTimeDefaultSeconds:       30,
  CONF_bridges:                      ["ZigBee", "HTTP", "Bluetooth", "LoRa"],
  CONF_corsURL:                      "",
  CONF_baseURL:                      "http://localhost",
  CONF_alertsActive:                 true,
  CONF_alertsAnomalyThreshold:       0.6,
  CONF_alertsHistorySize:             20,
  CONF_alertsMinHistoryEntries:       10,
  CONF_alertsMaxSignalsPerAlert:      5,
  CONF_language:                     "de",
  CONF_llmEngineModel:         "",
  CONF_reportingEnabled:             false,
  CONF_assistantEnabled:             true,
  CONF_reportingCron:                "5 0 * * *",
  CONF_reportingLanguageSupported:   ["de", "en"],
}));

const request = require("supertest");
const appConfig = require("../../../config");
const AssistantService = require("../../../server/assistant/AssistantService");
const createAssistantService = require("../../../server/assistant/assistantServiceCreate");
const LlmEngine = require("../../../server/libs/llm/LlmEngine");
const ReportService = require("../../../server/libs/reporting/ReportService");
const reportData = require("../../../server/libs/reporting/reportData");
const { alertGet } = require("../../../server/assistant/tools/alertTools");
const { individualFactsGet } = require("../../../server/assistant/tools/reportingTools");
const PromptTooLargeError = require("../../../server/libs/reporting/PromptTooLargeError");
const createAlertExplainerAgent = require("../../../server/assistant/agents/alertExplainerAgent");
const { createTestDatabase, setupGlobals, createTestApp, insertTestDevice } = require("../../setup");

function createModelEngine(prompt, tokenCount = 10, contextSize = 600) {
  const engine = new LlmEngine();
  const dispose = jest.fn().mockResolvedValue();
  const tokenize = jest.fn().mockReturnValue(new Array(tokenCount).fill(1));
  const generateContextState = jest.fn().mockReturnValue({ contextText: { tokenize } });
  const tokenizer = jest.fn();
  engine.model = {
    tokenizer,
    createContext: jest.fn().mockResolvedValue({ contextSize, getSequence: () => ({}), dispose })
  };
  engine.LlamaChatSession = class {
    constructor(options) {
      this.options = options;
      this.prompt = prompt;
      this.chatWrapper = { generateContextState };
    }

    getChatHistory() {
      return [{ type: "system", text: "System prompt" }];
    }
  };
  return { engine, dispose, tokenize, tokenizer, generateContextState };
}

function postAssistant(agentID, input) {
  return request(app)
    .post("/assistant/chat")
    .set("x-api-key", "assistant-test-key")
    .send({ agentID, input });
}

let app;
let db;
let model;
let alertID;
let individualID;

beforeAll(() => {
  db = createTestDatabase();
  setupGlobals(db);

  const room = db.prepare("INSERT INTO rooms (name) VALUES (?)").run("Test Room");
  individualID = db.prepare(
    "INSERT INTO individuals (firstname, lastname, roomID) VALUES (?, ?, ?)"
  ).run("Alex", "Example", room.lastInsertRowid).lastInsertRowid;

  const alert = db.prepare(
    "INSERT INTO alerts (type, title, summary, recommendation, individualID, roomID) VALUES (?, ?, ?, ?, ?, ?)"
  ).run("AnomalyDetection", "Unusual activity", "A reading differs from the baseline.", "Review the sensor.", individualID, room.lastInsertRowid);
  alertID = alert.lastInsertRowid;

  db.prepare(
    "INSERT INTO alert_signals (alertID, property, value, valueAsNumeric) VALUES (?, ?, ?, ?)"
  ).run(alertID, "motion", "1", 1);

  global.reportService = {
    resolveRange: jest.fn().mockReturnValue({ startUnix: 1000, endUnix: 2000 }),
    toDateString: jest.fn().mockReturnValue("1970-01-01"),
    buildFactsForIndividual: jest.fn().mockReturnValue({
      reportDate: "1970-01-01",
      windowStart: "1970-01-01T00:00:01.000Z",
      windowEnd: "1970-01-01T00:00:02.000Z",
      totalReadings: 1,
      firstActivity: "1970-01-01T00:00:01.000Z",
      lastActivity: "1970-01-01T00:00:01.000Z",
      numericPropertyStats: { motion: { min: 1, max: 1, avg: 1, count: 1 } },
      propertyDailySummaries: { motion: { totalCount: 1 } },
      propertySpikeFindings: [],
      inactivityFindings: [],
      alerts: [{ type: "AnomalyDetection", title: "Test alert" }]
    })
  };

  model = { generateText: jest.fn().mockResolvedValue("Eine belegte Zusammenfassung.") };
  global.assistantService = createAssistantService(model);
  app = createTestApp();
});

afterAll(() => {
  db.close();
});

describe("Assistant agent foundation", () => {
  test("keeps alert explainer input and response state local to each call", async () => {
    const agent = createAlertExplainerAgent();

    expect(agent.normalizeInput({ alertID: 0 }).error).toBeTruthy();
    expect(agent.normalizeInput({ alertID: 1 })).toEqual({ input: { alertID: 1 } });

    const run = (alertID) => agent.run(
      { alertID, language: "en" },
      {
        tools: {
          "alerts.get": async () => ({ alertID })
        },
        modelProvider: {
          generate: async (prompt) => {
            return prompt.includes('"alertID":1') ? "First answer" : "Second answer";
          }
        }
      }
    );

    const [first, second] = await Promise.all([run(1), run(2)]);

    expect(first).not.toBe(second);
    expect(first).toMatchObject({ status: "ok", answer: "First answer", facts: { alertID: 1 } });
    expect(second).toMatchObject({ status: "ok", answer: "Second answer", facts: { alertID: 2 } });
  });

  test("generates assistant text through the initialized local reporting model", async () => {
    const prompt = jest.fn().mockResolvedValue("  Local model response  ");
    const { engine, dispose, tokenize, tokenizer, generateContextState } = createModelEngine(prompt);

    await expect(engine.generateText("Summarize these facts.")).resolves.toBe("Local model response");
    expect(generateContextState).toHaveBeenCalledWith({ chatHistory: [
      { type: "system", text: "System prompt" },
      { type: "user", text: "Summarize these facts." },
      { type: "model", response: [] }
    ] });
    expect(tokenize).toHaveBeenCalledWith(tokenizer);
    expect(prompt).toHaveBeenCalledWith("Summarize these facts.", expect.objectContaining({
      temperature: undefined,
      maxTokens: 512,
      signal: expect.any(AbortSignal)
    }));
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  test.each([
    ["empty response", jest.fn().mockResolvedValue("   "), "empty response"],
    ["model failure", jest.fn().mockRejectedValue(new Error("Model failure")), "Model failure"]
  ])("releases the context on %s", async (_name, prompt, message) => {
    const { engine, dispose } = createModelEngine(prompt);

    await expect(engine.generateText("Test prompt")).rejects.toThrow(message);
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  test("reserves the configured response limit and rejects an invalid limit", async () => {
    const originalMaxTokens = appConfig.CONF_llmEngineMaxTokens;
    const prompt = jest.fn().mockResolvedValue("Response");
    const { engine } = createModelEngine(prompt, 86, 100);
    try {
      appConfig.CONF_llmEngineMaxTokens = 12;
      await expect(engine.generateText("Facts")).resolves.toBe("Response");
      expect(prompt).toHaveBeenCalledWith("Facts", expect.objectContaining({ maxTokens: 12 }));

      appConfig.CONF_llmEngineMaxTokens = 13;
      await expect(engine.generateText("Facts")).rejects.toBeInstanceOf(PromptTooLargeError);
      expect(prompt).toHaveBeenCalledTimes(1);

      appConfig.CONF_llmEngineMaxTokens = 0;
      await expect(engine.generateText("Facts")).rejects.toThrow("must be a positive integer");
      expect(engine.model.createContext).toHaveBeenCalledTimes(2);
    }
    finally {
      appConfig.CONF_llmEngineMaxTokens = originalMaxTokens;
    }
  });

  test.each([
    [86, true],
    [87, false],
    [88, false]
  ])("enforces token boundary at %i prompt tokens", async (tokenCount, fits) => {
    const prompt = jest.fn().mockResolvedValue("Response");
    const { engine, dispose } = createModelEngine(prompt, tokenCount, 600);
    if (fits) {
      await expect(engine.generateText("Facts")).resolves.toBe("Response");
      expect(prompt).toHaveBeenCalledTimes(1);
    }
    else {
      await expect(engine.generateText("Facts")).rejects.toBeInstanceOf(PromptTooLargeError);
      expect(prompt).not.toHaveBeenCalled();
    }
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  test("does not return an answer if the runtime attempts context compression", async () => {
    const { engine, dispose } = createModelEngine(jest.fn());
    engine.LlamaChatSession = class extends engine.LlamaChatSession {
      constructor(options) {
        super(options);
        delete this.prompt;
      }

      async prompt(_prompt, { signal }) {
        try {
          this.options.contextShift.strategy();
        }
        catch (error) {
          expect(signal.aborted).toBe(true);
        }
        return "Potentially incomplete response";
      }
    };
    await expect(engine.generateText("Facts")).rejects.toBeInstanceOf(PromptTooLargeError);
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  test("runs an agent with only its registered tools", async () => {
    const getStatus = jest.fn().mockResolvedValue({ status: "offline" });

    const tool = {
      id: "get-device-status",
      description: "Read device status",
      requiredPermissions: ["devices:read"],
      execute: getStatus
    };

    const agent = {
      id: "device-helper",
      description: "Explains device status",
      requiredPermissions: ["devices:read"],
      tools: ["get-device-status"],
      run: async (_input, context) => context.tools["get-device-status"]({ uuid: "sensor-1" })
    };
    const service = new AssistantService([agent], [tool]);

    await expect(service.run("device-helper", {}, { permissions: ["devices:read"] }))
      .resolves.toEqual({ status: "offline" });
    expect(getStatus).toHaveBeenCalledWith({ uuid: "sensor-1" });
  });

  test("rejects agent execution when required permissions are missing", async () => {
    const run = jest.fn();

    const service = new AssistantService([{
      id: "private-agent",
      requiredPermissions: ["reports:read"],
      run
    }], []);

    await expect(service.run("private-agent", {}))
      .rejects.toThrow("requires permission(s): reports:read");
    expect(run).not.toHaveBeenCalled();
  });

  test("does not expose tools that an agent has not declared", async () => {
    const service = new AssistantService([{
      id: "limited-agent",
      tools: ["allowed-tool"],
      run: async (_input, context) => context.tools["other-tool"]({})
    }], [
      { id: "allowed-tool", execute: jest.fn() },
      { id: "other-tool", execute: jest.fn() }
    ]);

    await expect(service.run("limited-agent", {})).rejects.toThrow("has no access to tool 'other-tool'");
  });

  test("checks tool permissions when a declared tool is called", async () => {
    const readAlert = jest.fn();

    const service = new AssistantService([{
      id: "alert-reader",
      tools: ["read-alert"],
      run: async (_input, context) => context.tools["read-alert"]({ alertID: 1 })
    }], [{
      id: "read-alert",
      requiredPermissions: ["alerts:read"],
      execute: readAlert
    }]);

    await expect(service.run("alert-reader", {})).rejects.toThrow("requires permission(s): alerts:read");
    expect(readAlert).not.toHaveBeenCalled();
  });

  test("rejects duplicate definitions and unknown tool references", () => {
    const agent = { id: "unique-agent", run: jest.fn() };
    const tool = { id: "unique-tool", execute: jest.fn() };

    expect(() => new AssistantService([agent, agent], [])).toThrow("already registered");
    expect(() => new AssistantService([], [tool, tool])).toThrow("already registered");
    expect(() => new AssistantService([{ id: "invalid-agent", tools: ["missing"], run: jest.fn() }], []))
      .toThrow("references an invalid tool");
    expect(() => new AssistantService([], [{ id: "invalid-tool" }])).toThrow("execute function");
    expect(() => new AssistantService([{ id: "invalid-agent", requiredPermissions: [""], run: jest.fn() }], []))
      .toThrow("Agent permissions");
    expect(() => new AssistantService([], [{ id: "invalid-tool", requiredPermissions: "alerts:read", execute: jest.fn() }]))
      .toThrow("Tool permissions");
  });

  test("throws for an unknown agent", async () => {
    const service = new AssistantService([], []);
    await expect(service.run("missing-agent", {})).rejects.toThrow("is not registered");
  });

  test("validates the trusted permission context", async () => {
    const service = new AssistantService([{ id: "simple-agent", run: jest.fn() }], []);

    await expect(service.run("simple-agent", {}, { permissions: "alerts:read" }))
      .rejects.toThrow("Granted permissions must be an array");
    await expect(service.run("simple-agent", {}, null))
      .rejects.toThrow("Assistant options must be an object");
    await expect(service.run("simple-agent", {}, { requestContext: null }))
      .rejects.toThrow("request context must be an object");
  });
});

describe("Assistant API agents", () => {
  beforeEach(() => {
    model.generateText.mockClear();
    global.reportService.resolveRange.mockClear();
    global.reportService.buildFactsForIndividual.mockClear();
  });

  test("explains an existing alert using its saved facts", async () => {
    const response = await postAssistant(
      "alert-explainer",
      { alertID, question: "Why did this happen?" }
    );

    expect(response.status).toBe(200);
    expect(response.body.result).toMatchObject({
      status: "ok",
      answer: "Eine belegte Zusammenfassung.",
      facts: {
        alertID,
        title: "Unusual activity",
        signals: [{ property: "motion", value: "1" }]
      }
    });
    expect(model.generateText).toHaveBeenCalledTimes(1);
    expect(model.generateText.mock.calls[0][0]).toContain("Why did this happen?");
  });

  test("builds a bounded daily summary from deterministic reporting facts", async () => {
    const response = await postAssistant("daily-summary", {
      individualID,
      startDateTime: "2026-01-01T00:00:00Z",
      endDateTime: "2026-01-02T00:00:00Z"
    });

    expect(response.status).toBe(200);
    expect(response.body.result.facts.totalReadings).toBe(1);
    expect(response.body.result.facts.numericPropertyStats.motion.max).toBe(1);
    expect(response.body.result.facts.alerts[0].title).toBe("Test alert");
    expect(global.reportService.resolveRange).toHaveBeenCalledWith(
      "2026-01-01T00:00:00Z",
      "2026-01-02T00:00:00Z"
    );
    expect(model.generateText).toHaveBeenCalledTimes(1);
    expect(model.generateText.mock.calls[0][0]).toContain("Test alert");
  });

  test("uses each registered API agent's validation without granting unapproved permissions", async () => {
    const restrictedRun = jest.fn();
    const agents = [{
      id: "custom-agent",
      requiredPermissions: ["reports:read"],
      normalizeInput: (input) => input.value === "valid" ? { input } : { error: "Invalid value." },
      run: async (input) => ({ status: "ok", value: input.value })
    }, {
      id: "restricted-agent",
      requiredPermissions: ["devices:write"],
      normalizeInput: (input) => ({ input }),
      run: restrictedRun
    }, {
      id: "underdeclared-agent",
      requiredPermissions: ["reports:read"],
      tools: ["alerts.get"],
      normalizeInput: (input) => ({ input }),
      run: async (_input, context) => context.tools["alerts.get"]({ alertID })
    }, { id: "internal-agent", run: jest.fn() }];
    const tools = [{ id: "alerts.get", requiredPermissions: ["alerts:read"], execute: alertGet }];
    const originalService = global.assistantService;
    global.assistantService = new AssistantService(agents, tools, null, ["alerts:read", "reports:read"]);

    try {
      expect((await postAssistant("custom-agent", { value: "invalid" })).status).toBe(400);
      expect((await postAssistant("custom-agent", { value: "valid" })).body.result.value).toBe("valid");
      expect((await postAssistant("restricted-agent", { permissions: ["devices:write"] })).status).toBe(400);
      expect(restrictedRun).not.toHaveBeenCalled();
      expect((await postAssistant("underdeclared-agent", {})).status).toBe(400);
      expect((await postAssistant("internal-agent", {})).status).toBe(400);
    }
    finally {
      global.assistantService = originalService;
    }
  });

  test("rejects empty model output through the API", async () => {
    const { engine, dispose } = createModelEngine(jest.fn().mockResolvedValue(""));
    const originalService = global.assistantService;
    global.assistantService = createAssistantService(engine);
    try {
      const response = await postAssistant("alert-explainer", { alertID });
      expect(response.status).toBe(400);
      expect(response.body.status).toBe("error");
      expect(dispose).toHaveBeenCalledTimes(1);
    }
    finally {
      global.assistantService = originalService;
    }
  });

  test("returns an actionable error when report facts exceed the model context", async () => {
    const prompt = jest.fn();
    const { engine, dispose } = createModelEngine(prompt, 87, 600);
    const originalService = global.assistantService;
    global.assistantService = createAssistantService(engine);
    try {
      const response = await postAssistant("daily-summary", { individualID });
      expect(response.status).toBe(400);
      expect(response.body.error).toContain("shorter period or question");
      expect(prompt).not.toHaveBeenCalled();
      expect(dispose).toHaveBeenCalledTimes(1);
    }
    finally {
      global.assistantService = originalService;
    }
  });

  test("requires API authentication and validates requests", async () => {
    const unauthorized = await request(app).post("/assistant/chat").send({});
    expect(unauthorized.status).toBe(401);

    const invalid = await postAssistant("unknown-agent", {});
    expect(invalid.status).toBe(400);
  });

  test.each([
    ["alert-explainer", { alertID: 0 }],
    ["daily-summary", { individualID: 0 }],
    ["alert-explainer", { alertID: true }],
    ["alert-explainer", { alertID: [1] }],
    ["alert-explainer", { alertID: null }],
    ["alert-explainer", { alertID: " " }],
    ["alert-explainer", { alertID: 1.5 }],
    ["alert-explainer", { alertID: "1e0" }],
    ["alert-explainer", { alertID: "9007199254740992" }],
    ["daily-summary", { individualID: true }],
    ["daily-summary", { individualID: [1] }],
    ["daily-summary", { individualID: {} }],
    ["daily-summary", { individualID: "1.5" }],
    ["daily-summary", { individualID: "0x1" }],
    ["daily-summary", { individualID: 1, startDateTime: "2026-01-01T00:00:00Z" }],
    ["daily-summary", { individualID: 1, startDateTime: "2026-01-02T00:00:00Z", endDateTime: "2026-01-01T00:00:00Z" }],
    ["daily-summary", { individualID: 1, startDateTime: "2026-01-01T00:00:00Z", endDateTime: "2026-02-02T00:00:00Z" }]
  ])("rejects invalid %s input", async (agentID, input) => {
    const response = await request(app).post("/assistant/chat").set("x-api-key", "assistant-test-key")
      .send({ agentID, input });
    expect(response.status).toBe(400);
    expect(model.generateText).not.toHaveBeenCalled();
  });

  test("rejects decimal string IDs in the API and tools", async () => {
    const alertResponse = await request(app).post("/assistant/chat").set("x-api-key", "assistant-test-key")
      .send({ agentID: "alert-explainer", input: { alertID: String(alertID) } });
    const summaryResponse = await request(app).post("/assistant/chat").set("x-api-key", "assistant-test-key")
      .send({ agentID: "daily-summary", input: { individualID: String(individualID) } });
    expect(alertResponse.status).toBe(400);
    expect(summaryResponse.status).toBe(400);
    expect(() => alertGet({ alertID: String(alertID) })).toThrow("positive integer");
    expect(() => individualFactsGet({ individualID: String(individualID) })).toThrow("positive integer");
    expect(() => alertGet({ alertID: true })).toThrow("positive integer");
    expect(() => individualFactsGet({ individualID: [individualID] })).toThrow("positive integer");
  });

  test("returns not found for an unknown alert without calling the model", async () => {
    const response = await request(app)
      .post("/assistant/chat")
      .set("x-api-key", "assistant-test-key")
      .send({ agentID: "alert-explainer", input: { alertID: 99999 } });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ status: "error", error: "Alert not found." });
    expect(model.generateText).not.toHaveBeenCalled();
  });

  test("returns a standardized error when the model is unavailable", async () => {
    model.generateText.mockRejectedValueOnce(new Error("Model not initialized"));

    const response = await postAssistant("alert-explainer", { alertID });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ status: "error", error: "Assistant model is unavailable." });
  });

  test("returns a standardized error when the assistant is disabled", async () => {
    appConfig.CONF_assistantEnabled = false;
    try {
      const response = await postAssistant("alert-explainer", { alertID });
      expect(response.status).toBe(400);
      expect(response.body).toEqual({ status: "error", error: "Assistant is not initialized." });
      expect(model.generateText).not.toHaveBeenCalled();
    }
    finally {
      appConfig.CONF_assistantEnabled = true;
    }
  });
});

describe("Daily summary reporting integration", () => {
  test("returns period-bound person and room alerts and real numeric facts", async () => {
    const originalReportService = global.reportService;
    const roomID = db.prepare("INSERT INTO rooms (name) VALUES (?)").run("Summary room").lastInsertRowid;
    const personID = db.prepare("INSERT INTO individuals (firstname, lastname, roomID) VALUES (?, ?, ?)")
      .run("Summary", "Person", roomID).lastInsertRowid;
    const device = insertTestDevice(db, {
      uuid: "assistant-summary-device",
      individualID: personID,
      roomID,
      properties: JSON.stringify([{ name: "motion", valueType: "Options", reportingInclude: true, reportingRole: "activity" }])
    });
    const start = new Date(2026, 0, 10, 0, 0, 0);
    const end = new Date(2026, 0, 11, 0, 0, 0);
    const addAlert = db.prepare("INSERT INTO alerts (type, title, summary, individualID, roomID, dateTimeAdded) VALUES (?, ?, ?, ?, ?, ?)");
    const startAlertID = addAlert.run("AnomalyDetection", "At start", "Test", personID, roomID, "2026-01-10 00:00:00").lastInsertRowid;
    addAlert.run("LowBattery", "Room alert", "Test", 0, roomID, "2026-01-10 12:00:00");
    addAlert.run("AnomalyDetection", "Before", "Test", personID, roomID, "2026-01-09 23:59:59");
    addAlert.run("AnomalyDetection", "At end", "Test", personID, roomID, "2026-01-11 00:00:00");
    addAlert.run("LowBattery", "Unassigned", "Test", 0, 0, "2026-01-10 12:00:00");
    addAlert.run("LowBattery", "Another person", "Test", individualID, roomID, "2026-01-10 12:00:00");
    const criticalID = addAlert.run("AnomalyDetection", "Critical alert", "Critical summary", personID, roomID, "2026-01-10 13:00:00").lastInsertRowid;
    db.prepare("UPDATE alerts SET status = ?, explanation = ?, recommendation = ? WHERE alertID = ?")
      .run("critical", "Critical explanation", "Check sensor", criticalID);
    db.prepare("UPDATE alerts SET status = ?, dateTimeResolved = ? WHERE alertID = ?")
      .run("resolved", "2026-01-11 08:00:00", startAlertID);
    addAlert.run("NoActivityForDuration", "Unassigned inactivity", "Test", 0, 0, "2026-01-10 12:00:00");
    addAlert.run("NoActivityForDuration", "Room inactivity", "Test", 0, roomID, "2026-01-10 12:00:00");
    db.prepare("INSERT INTO mqtt_devices_values (deviceID, property, value, valueAsNumeric, dateTimeAsNumeric) VALUES (?, ?, ?, ?, ?)")
      .run(device.deviceID, "motion", "2", 2, start.getTime() + 3600000);

    global.reportService = new ReportService(null);
    try {
      const response = await request(app).post("/assistant/chat").set("x-api-key", "assistant-test-key")
        .send({ agentID: "daily-summary", input: { individualID: personID, startDateTime: start.toISOString(), endDateTime: end.toISOString() } });
      expect(response.status).toBe(200);
      expect(response.body.result.facts.alerts.map((alert) => alert.title).sort()).toEqual(["At start", "Critical alert", "Room alert", "Room inactivity"]);
      expect(response.body.result.facts.alerts.find((alert) => alert.alertID === criticalID)).toMatchObject({
        individualID: personID, roomID, status: "critical", summary: "Critical summary", explanation: "Critical explanation", recommendation: "Check sensor", dateTimeResolved: null
      });
      expect(response.body.result.facts.alerts.find((alert) => alert.title === "Room alert")).toMatchObject({ individualID: 0, roomID });
      expect(response.body.result.facts.alerts.find((alert) => alert.alertID === startAlertID)).toMatchObject({
        status: "resolved", dateTimeResolved: "2026-01-11 08:00:00"
      });
      expect(response.body.result.facts.inactivityFindings.map((alert) => alert.title)).toEqual(["Room inactivity"]);
      expect(response.body.result.facts.numericPropertyStats.motion).toMatchObject({ min: 2, max: 2, count: 1 });
      expect(model.generateText.mock.calls[model.generateText.mock.calls.length - 1][0]).toContain("Room alert");
      expect(model.generateText.mock.calls[model.generateText.mock.calls.length - 1][0]).toContain('"status":"critical"');

      const legacyAlerts = reportData.alertsGet(personID);
      expect(legacyAlerts.map((alert) => alert.title).sort()).toEqual(["At end", "At start", "Before"]);

      const noDeviceID = db.prepare("INSERT INTO individuals (firstname, lastname) VALUES (?, ?)")
        .run("No", "Device").lastInsertRowid;
      addAlert.run("AnomalyDetection", "Without device", "Test", noDeviceID, 0, "2026-01-10 12:00:00");
      addAlert.run("NoActivityForDuration", "Person inactivity", "Test", noDeviceID, 0, "2026-01-10 12:00:00");
      const noDeviceResponse = await request(app).post("/assistant/chat").set("x-api-key", "assistant-test-key")
        .send({ agentID: "daily-summary", input: { individualID: noDeviceID, startDateTime: start.toISOString(), endDateTime: end.toISOString() } });
      expect(noDeviceResponse.status).toBe(200);
      expect(noDeviceResponse.body.result.facts.alerts.map((alert) => alert.title).sort()).toEqual(["Person inactivity", "Without device"]);
      expect(noDeviceResponse.body.result.facts.inactivityFindings.map((alert) => alert.title)).toEqual(["Person inactivity"]);
      expect(noDeviceResponse.body.result.facts.numericPropertyStats).toEqual({});
    }
    finally {
      global.reportService = originalReportService;
    }
  });
});
