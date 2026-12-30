/**
 * =============================================================================================
 * Server - Main file
 * ==================
 */
const appConfig   = require("../config");
const common      = require("../common");
appConfig.securityConfigAssert(appConfig);

const fs          = require("fs");
const path        = require("path");

global.common     = common; // make Common functions global

/**
 * Database
 */
const databasePathCurrent   = path.resolve(__dirname, "../healthcore_database.db");
const databasePathSchema    = path.resolve(__dirname, "../healthcore_database.db-schema");
if (!fs.existsSync(databasePathCurrent)) { // if database file does not exist, copy schema file to create it
  fs.copyFileSync(databasePathSchema, databasePathCurrent);
  common.conLog("Server: Database not found, file created from schema", "yel");
}
else {
  common.conLog("Server: Database file found", "gre");
}

const database  = require("better-sqlite3")(databasePathCurrent);
global.database = database; // make SQLite database global
database.pragma("foreign_keys = ON");

/**
 * Database migration, if needed
 */
const databaseMigrations = require("./libs/database/databaseMigrations");
database.pragma("foreign_keys = OFF"); // migrations may rebuild tables referenced by existing foreign keys
databaseMigrations.runMigrations();
database.pragma("foreign_keys = ON");

/**
 * Start server
 * @async
 * @function startServer
 */
async function startServer() {
  /**
   * Date and time
   */
  const dayjs   = require("dayjs");
  global.dayjs  = dayjs;   

  /**
   * Middleware
   */
  const express         = require("express");
  const corsMiddleware  = require("./middleware/cors");
  const bodyParser      = require("body-parser");

  const app = express();

  app.use(bodyParser.json());

  app.use(
    corsMiddleware(appConfig),
    bodyParser.urlencoded({
      extended: true,
    })
  );

  app.use(function (error, request, response, next) { // if request contains JSON and the JSON is invalid
    if (error instanceof SyntaxError && error.status === 400 && "body" in error) {
      let data    = {};
      data.status = "error";
      data.error  = "JSON in request is invalid.";
      return response.status(400).json(data);
    }

    next(error);
  });

  /**
   * API Authentication (API key or JWT)
   */
  const apiAuth = require("./middleware/auth");

  app.use("/auth", require("./routes/auth")); // authentication routes

  const routesUsers = require("./routes/users"); // import routes for user info
  app.use("/users", apiAuth, routesUsers);

  const routesInfo = require("./routes/info"); // import routes for server info
  app.use("/info", apiAuth, routesInfo);

  const routesData = require("./routes/data"); // import routes for data manipulation
  app.use("/data", apiAuth, routesData);

  const routesDevices = require("./routes/devices"); // import routes for devices manipulation
  app.use("/devices", apiAuth, routesDevices);

  const routesDevicesGroups = require("./routes/devices-groups"); // import routes for device groups
  app.use("/devices-groups", apiAuth, routesDevicesGroups);

  const routesScenarios = require("./routes/scenarios"); // import routes for scenarios manipulation
  app.use("/scenarios", apiAuth, routesScenarios);

  const routesAlerts = require("./routes/alerts"); // import routes for alerts
  app.use("/alerts", apiAuth, routesAlerts);

  const routesReports = require("./routes/reports"); // import routes for reporting
  app.use("/reports", apiAuth, routesReports);

  const routesAssistant = require("./routes/assistant"); // assistant route
  app.use("/assistant", apiAuth, routesAssistant);

  const routesUpdate = require("./routes/update"); // import routes for updates
  app.use("/update", apiAuth, routesUpdate);

  /**
   * Swagger
   */
  const swaggerDocs = require("./routes/_swagger");
  swaggerDocs(app);

  /**
   * Server (HTTPS if TLS is configured, otherwise HTTP)
   */
  let server;
  if (appConfig.CONF_tlsPath) {
    const https = require("https");
    try {
      const tlsOptions = {
        cert: fs.readFileSync(appConfig.CONF_tlsPath + "cert.pem"),
        key:  fs.readFileSync(appConfig.CONF_tlsPath + "key.pem"),
      };
      server = https.createServer(tlsOptions, app);
      common.conLog("Server: TLS enabled (HTTPS)", "gre");
    }
    catch (error) {
      if (!appConfig.CONF_allowInsecureDevelopment || process.env.NODE_ENV === "production") {
        throw error;
      }
      common.conLog("Server: TLS files not found, falling back to HTTP", "red");
      server = require("http").createServer(app);
    }
  }
  else {
    server = require("http").createServer(app);
  }

  await new Promise((resolve) => {
    server.listen(appConfig.CONF_portServer, function () {
      common.logoShow("Server",             appConfig.CONF_portServer); // show logo
      common.conLog("  Server ID: " +       appConfig.CONF_serverID, "mag", false);
      common.conLog("  Server version: " +  appConfig.CONF_serverVersion, "mag", false);
      resolve();
    });
  });

  /**
   * Security hints (CORS, API, MQTT, HTTPS)
   */
  if (!appConfig.CONF_corsURL || appConfig.CONF_corsURL.length === 0) {
   common.conLog("Security: No browser origins configured. Requests with an Origin header are not granted CORS access.", "yel");
  }
  else {
    common.conLog("Security: CORS allowed for: " + appConfig.CONF_corsURL, "gre");
  }

  if (!appConfig.CONF_apiKey) { // if no key configured, log warning and allow (development mode)
    common.conLog("Security: No API key configured. All requests are allowed. Set CONF_apiKey in .env.local", "red");
  }
  else {
    common.conLog("Security: API key authentication enabled", "gre");
  }

  if (!appConfig.CONF_brokerUsername && !appConfig.CONF_brokerPassword) { // if no MQTT credentials configured, log warning and allow (development mode)
    common.conLog("Security: No MQTT broker credentials configured. All clients are allowed. Set CONF_brokerUsername and CONF_brokerPassword in .env.local", "red");
  }
  
  if (!appConfig.CONF_tlsPath) { // if TLS not configured, log warning and use HTTP (development mode)
    common.conLog("Security: TLS certificate or key path not configured. Using HTTP. Set CONF_tlsPath in .env.local", "red");
  }

  /**
   * Bonjour service
   */
  try {
    const bonjourService = require("bonjour-service");
    const bonjourCtor = bonjourService.Bonjour || bonjourService.default || bonjourService; // support different import styles of bonjour-service (depending on version)
    const bonjour = new bonjourCtor();

    bonjour.publish({
      name: appConfig.CONF_serverIDBonjour,
      type: "http",
      port: appConfig.CONF_portServer,
      txt: {
        server: appConfig.CONF_serverID,
        version: appConfig.CONF_serverVersion
      },
    });
  }
  catch (error) {
    common.conLog("Server: Bonjour init failed, continuing without Bonjour advertisement", "yel");
    common.conLog(error, "std", false);
  }

  /**
   * Scenario Engine
   */
  const ScenarioEngine   = require("./libs/scenarios/ScenarioEngine");
  global.scenarioEngine  = new ScenarioEngine();

  /**
   * Time-based scenario scheduler (fires once per minute via node-cron)
   */
  const cron = require("node-cron");
  cron.schedule("* * * * *", async function () { // runs every minute to handle time-based scenarios
    const now     = new Date();
    const hours   = String(now.getHours()).padStart(2, "0");
    const minutes = String(now.getMinutes()).padStart(2, "0");
    try {
      await scenarioEngine.handleTimeEvent(hours + ":" + minutes);
    }
    catch (error) {
      common.conLog("Scenarios: Error in time-based scheduler: " + error.message, "red");
    }
  });

  /**
   * Inactivity alerts need a clock-driven evaluation because a missing sensor
  * event cannot invoke AlertsEngine.deviceValuesHandle().
   */
  cron.schedule("* * * * *", function () { // runs every minute to evaluate inactivity rules
    try {
      global.alertsEngine.inactivityRulesEvaluate();
    }
    catch (error) {
      common.conLog("Alerts: Error in inactivity scheduler: " + error.message, "red");
    }
  });

  /**
   * LLM engine and report service
   */
  const LlmEngine       = require("./libs/llm/LlmEngine");
  const ReportService   = require("./libs/reporting/ReportService");
  const llmEngine       = new LlmEngine();
  global.reportService  = new ReportService(llmEngine);

  if (appConfig.CONF_reportingEnabled === true || appConfig.CONF_assistantEnabled === true) { // Initialize LLM engine if either reporting or assistant is enabled
    try {
      await llmEngine.initialize(appConfig.CONF_llmEngineModel);
      common.conLog("LLM Engine: Ready", "gre");
    }
    catch (error) {
      common.conLog("LLM Engine: Initialization failed: " + error.message, "red");
    }
  }

  if (appConfig.CONF_reportingEnabled === true) {
    cron.schedule(appConfig.CONF_reportingCron, async () => { // runs according to the reporting cron schedule
      try {
        await global.reportService.generateAndStoreReports();
      }
      catch (error) {
        common.conLog("Reporting: Generation failed: " + error.message, "red");
      }
    });
    common.conLog("Reporting: Cron scheduled with '" + appConfig.CONF_reportingCron + "'", "yel");
  }  

  /**
   * Assistant service initialization
   */  
  global.assistantService = null;
  if (appConfig.CONF_assistantEnabled === true && llmEngine.model != null) { // Initialize assistant if enabled and LLM engine is ready
    const assistantServiceCreate  = require("./assistant/assistantServiceCreate");
    global.assistantService       = assistantServiceCreate(llmEngine);
    common.conLog("Assistant: Agents ready", "gre");
  }

  /**
   * Alerts Engine
   */
  const AlertsEngine  = require("./libs/alerts/AlertsEngine");
  global.alertsEngine = new AlertsEngine();

  /*
   * Integration accounts
   */
  const integrationAccounts  = require("./libs/integrations/integrationAccounts");
  global.integrationAccounts = integrationAccounts;

  /**
   * Push notifications
   */
  const PushService     = require("./libs/push/PushService");
  const pushService     = new PushService();
  scenarioEngine.pushService = pushService; // make push service available in scenarios
  
  /**
   * Loading settings from database
   */
  try {
    const result = await database.prepare("SELECT * FROM settings LIMIT 1").get();
    if (result) {
      appConfig.CONF_settings = result;
      common.conLog("Server: Settings loaded from database", "gre");
    }
    else {
      common.conLog("Server: No settings found in database", "red");
    } 
  }
  catch (error) {
    common.conLog("Server: Error loading settings from database: " + error, "red");
  }

  /**
   * Plexus client (WebSocket connection to Plexus)
   */
  const PlexusClient  = require("./libs/plexus/PlexusClient");
  global.plexusClient = new PlexusClient(server instanceof require("https").Server);
  if (global.plexusClient.active === true) {
    global.plexusClient.connect();
  }

  /**
   * MQTT client
   */
  const mqtt       = require("mqtt");
  let mqttOptions  = { clientId: "server", username: appConfig.CONF_brokerUsername, password: appConfig.CONF_brokerPassword };
  if (appConfig.CONF_tlsPath) { // if TLS path is configured, try to load CA cert for secure connection (if cert not found, will log warning and continue without CA cert)
    try {
      mqttOptions.ca                 = [ fs.readFileSync(appConfig.CONF_tlsPath + "cert.pem") ];
      mqttOptions.rejectUnauthorized = true;
      common.conLog("MQTT: TLS certificate loaded, using secure connection to broker", "gre");  
    }
    catch (error) {
      if (!appConfig.CONF_allowInsecureDevelopment || process.env.NODE_ENV === "production") {
        throw error;
      }
      common.conLog("MQTT: TLS certificate not found, ignoring ...", "yel");
    }
  }
  const mqttClient = mqtt.connect(appConfig.CONF_brokerAddress, mqttOptions); // connect to broker ...

  /**
  * Connects the MQTT client and subscribes to all topics.
  * @function
  */
  function mqttConnect() {
    mqttClient.subscribe("server/#", function (error, granted) { // ... and subscribe to all topics
      common.conLog("MQTT: Subscribed to all topics from broker", "yel"); 

      const message   = {};
      message.status  = "online";
      mqttClient.publish("server/status", JSON.stringify(message)); // publish online status to MQTT broker

      if (error) {
        common.conLog("MQTT: Error while subscribing:", "red");
        common.conLog(error, "std", false);
      }
    });
  }
  mqttClient.on("connect", mqttConnect);
  global.mqttClient           = mqttClient; // make MQTT client global
  global.mqttPendingResponses = {}; // store pending MQTT responses (used for API calls, that wait for an MQTT response)
  global.mqttBridgeStatus     = {}; // in-memory bridge status map (keyed by bridge name); populated via MQTT LWT / online messages

  const mqttDeviceHandlers = require("./appMQTTDeviceHandlers");

  /**
   * Process incoming MQTT messages
   * @function
   * @param {string} topic - The topic of the incoming MQTT message
   * @param {string} message - The message payload of the incoming MQTT message
   */
  mqttClient.on("message", async function (topic, message) { // getting a message from MQTT broker
    common.conLog("MQTT: Getting incoming message from broker", "yel");
    common.conLog("Topic: " + topic.toString(), "std", false);
    common.conLog("Message: " + message.toString(), "std", false);

    try {
      const data = JSON.parse(message); // parse message to JSON

      if (data.callID && mqttPendingResponses[data.callID]) { // check if callID is present and if there's a matching pending response through an API call
        mqttPendingResponses[data.callID](data);
        delete mqttPendingResponses[data.callID];
      }

      await mqttDeviceHandlers.handleMessage(topic, data);
    }
    catch (error) { // if error while parsing message, log error
      common.conLog("MQTT: Error while parsing message:", "red");
      common.conLog(error, "std", false);
    }
  });

  /**
   * Handles the SIGINT signal (Ctrl+C) to gracefully shut down the server.
   * Logs a message indicating that the server is closed and exits the process.
   */    
  process.on("SIGINT", function () {
    common.conLog("Server: Graceful shutdown initiated ...", "yel");

    const message   = {};
    message.status  = "offline";
    mqttClient.publish("server/status", JSON.stringify(message)); // publish offline status to MQTT broker

    mqttClient.end(false, {}, function () {
      database.close();
      common.conLog("Server: MQTT and database connection closed, shutdown complete", "mag");
      process.exit(0);
    });

    setTimeout(function () {  // fallback exit in case MQTT end callback never fires
      common.conLog("Server: Shutdown timeout - forcing exit", "red");
      process.exit(1);
    }, appConfig.CONF_bridgesWaitShutdownSeconds * 1000);
  });
}

/** 
 * Unhandled errors
 */
process.on("unhandledRejection", function (reason) {
  common.conLog("Server: Unhandled promise rejection: " + reason, "red");
});

/** 
 * Uncaught exceptions
 */
process.on("uncaughtException", function (error) {
  common.conLog("Server: Uncaught exception: " + error.message, "red");
  common.conLog(error.stack, "std", false);
});

startServer().catch(function (error) {
  common.conLog("Server: Startup failed: " + error.message, "red");
  process.exit(1);
});