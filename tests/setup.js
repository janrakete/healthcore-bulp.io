/**
 * Integration Test Setup
 * ======================
 * Shared utilities for creating test database, globals, and Express app.
 */

const fs       = require("fs");
const path     = require("path");
const Database = require("better-sqlite3");

/**
 * Creates an in-memory copy of the shipped database schema and applies all migrations, like a fresh installation.
 */
function createTestDatabase() {
  const schema = fs.readFileSync(path.resolve(__dirname, "../healthcore_database.db-schema"));
  schema[18] = schema[19] = 1; // switch the file header from WAL to rollback journal, in-memory databases cannot use WAL

  const db = new Database(schema);
  db.exec("DELETE FROM sqlite_sequence"); // IDs start at 1

  global.database = db;
  global.common   = { conLog: () => {} };
  require("../server/libs/database/databaseMigrations").runMigrations();

  db.pragma("foreign_keys = ON");

  return db;
}

/**
 * Sets up global variables needed by server routes.
 */
function setupGlobals(db) {
  global.database = db;

  // Minimal common mock - conLog suppressed, sendResponse functional
  global.common = {
    conLog: jest.fn(),
    randomHash: (length = 16) => {
      const crypto = require("crypto");
      return crypto.randomBytes(length).toString("hex").slice(0, length);
    },
    sendResponse: (response, data, routeName, errorLabel = "Request") => {
      const statusCode = data.status === "ok" ? 200 : 400;
      return response.status(statusCode).json(data);
    },
    deviceGetIDByUUID: (uuid, bridge, database = null) => {
      const db = database || global.database;
      if (!db) {
        return null;
      }

      const row = db.prepare("SELECT deviceID FROM devices WHERE uuid = ? AND bridge = ? LIMIT 1").get(uuid, bridge);
      return row ? row.deviceID : null;
    },
    deviceGetByUUID: (uuid, bridge, database = null) => {
      const db = database || global.database;
      if (!db) {
        return null;
      }

      return db.prepare("SELECT * FROM devices WHERE uuid = ? AND bridge = ? LIMIT 1").get(uuid, bridge) || null;
    },
    devicePropertiesToArray: jest.fn((properties) => properties),
  };

  global.dayjs = require("dayjs");

  global.mqttClient = {
    publish: jest.fn(),
    subscribe: jest.fn(),
  };

  global.mqttPendingResponses = {};
}

/**
 * Creates an Express app with the server routes mounted.
 * Routes require "../../config" which must be mocked via jest.mock before calling this.
 */
function createTestApp() {
  const express    = require("express");
  const bodyParser = require("body-parser");

  const app = express();
  app.use(bodyParser.json());
  app.use(bodyParser.urlencoded({ extended: true }));

  // JSON error handler (same as server/app.js)
  app.use(function (error, request, response, next) {
    if (error instanceof SyntaxError && error.status === 400 && "body" in error) {
      return response.status(400).json({ status: "error", error: "JSON in request is invalid." });
    }
    next(error);
  });

  const apiAuth     = require("../server/middleware/auth");
  const routesData     = require("../server/routes/data");
  const routesScenarios = require("../server/routes/scenarios");
  const routesDevices  = require("../server/routes/devices");
  const routesDevicesGroups = require("../server/routes/devices-groups");
  const routesAlerts = require("../server/routes/alerts");
  const routesReports = require("../server/routes/reports");
  const routesAssistant = require("../server/routes/assistant");

  app.use("/data",      apiAuth, routesData);
  app.use("/auth", require("../server/routes/auth"));
  app.use("/users", apiAuth, require("../server/routes/users"));
  app.use("/scenarios", apiAuth, routesScenarios);
  app.use("/devices",   apiAuth, routesDevices);
  app.use("/devices-groups", apiAuth, routesDevicesGroups);
  app.use("/alerts",    apiAuth, routesAlerts);
  app.use("/reports",   apiAuth, routesReports);
  app.use("/assistant", apiAuth, routesAssistant);

  return app;
}

/**
 * Inserts a test device into the database.
 * Returns the device object with the numeric deviceID assigned by AUTOINCREMENT.
 */
function insertTestDevice(db, overrides = {}) {
  const device = {
    uuid:         "test_device_001",
    bridge:       "http",
    powerType:    "MAINS",
    vendorName:   "TestVendor",
    productName:  "TestProduct",
    properties:   JSON.stringify([{ name: "temperature", dataType: "Numeric", access: "r" }]),
    name:         "Test Device",
    description:  "A test device",
    individualID: null,
    roomID:       null,
    ...overrides,
  };

  const result = db.prepare(
    "INSERT INTO devices (uuid, bridge, powerType, vendorName, productName, properties, name, description, individualID, roomID) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(device.uuid, device.bridge, device.powerType, device.vendorName, device.productName, device.properties, device.name, device.description, device.individualID, device.roomID);

  device.deviceID = result.lastInsertRowid;

  return device;
}

module.exports = { createTestDatabase, setupGlobals, createTestApp, insertTestDevice };
