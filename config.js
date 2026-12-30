/**
 * =============================================================================================
 * Config wrappers and security checks
 * ===================================
 */

const dotenv = require("dotenv");
const path   = require("path");
const fs     = require("fs");
const tls    = require("tls");

const runtimeProduction = process.env.NODE_ENV === "production"; // Determine if the runtime environment is production
dotenv.config({ path: path.resolve(__dirname, ".env") });
dotenv.config({ path: path.resolve(__dirname, ".env.local"), override: true });

/**
 * Functions to parse and convert configuration values from environment variables
 */
function toInt(value) {
  const parsed = Number.parseInt(value, 10);
  return Number.isNaN(parsed) ? undefined : parsed;
}

function toFloat(value) {
  const parsed = Number.parseFloat(value);
  return Number.isNaN(parsed) ? undefined : parsed;
}

function toHexInt(value) {
  if (typeof value !== "string" || !/^[0-9a-fA-F]{1,4}$/.test(value.trim())) {
    return undefined;
  }

  return Number.parseInt(value.trim(), 16);
}

function toIntArray(value) {
  if (typeof value !== "string") {
    return undefined;
  }

  const values = value.split(",").map(entry => Number.parseInt(entry.trim(), 10));
  return values.some(Number.isNaN) ? undefined : values;
}

function toByteArray(value) {
  if (typeof value !== "string" || !/^[0-9a-fA-F]{32}$/.test(value.trim())) {
    return undefined;
  }

  return Array.from(Buffer.from(value.trim(), "hex"));
}

function toBool(value, defaultValue = false) {
  if (typeof value === "boolean") {
    return value;
  }

  if (typeof value !== "string") {
    return defaultValue;
  }

  const normalized = value.trim().toLowerCase();
  
  if (["true", "1", "yes", "on"].includes(normalized)) { // Accept common truthy values
    return true;
  }
  
  if (["false", "0", "no", "off"].includes(normalized)) { // Accept common falsy values
    return false;
  }
  
  return defaultValue;
}

/**
 * Application configuration object
 */
const appConfig = {
  CONF_runtimeProduction                              : runtimeProduction,
  CONF_environment                                    : process.env.CONF_environment || "development",
  CONF_allowInsecureDevelopment                       : toBool(process.env.CONF_allowInsecureDevelopment),
  CONF_bridges                                        : (process.env.CONF_bridges || "").split(",").filter(Boolean),
  CONF_portBroker                                     : toInt(process.env.CONF_portBroker),
  CONF_portServer                                     : toInt(process.env.CONF_portServer),
  CONF_portBridgeZigBee                               : toInt(process.env.CONF_portBridgeZigBee),
  CONF_portBridgeHTTP                                 : toInt(process.env.CONF_portBridgeHTTP),
  CONF_portBridgeBluetooth                            : toInt(process.env.CONF_portBridgeBluetooth),
  CONF_portBridgeLoRa                                 : toInt(process.env.CONF_portBridgeLoRa),
  CONF_portBridgeMatter                               : toInt(process.env.CONF_portBridgeMatter),
  CONF_brokerAddress                                  : process.env.CONF_brokerAddress,
  CONF_brokerPasswordServer                           : process.env.CONF_brokerPasswordServer,
  CONF_brokerPasswordZigBee                           : process.env.CONF_brokerPasswordZigBee,
  CONF_brokerPasswordMatter                           : process.env.CONF_brokerPasswordMatter,
  CONF_brokerPasswordBluetooth                        : process.env.CONF_brokerPasswordBluetooth,
  CONF_brokerPasswordLoRa                             : process.env.CONF_brokerPasswordLoRa,
  CONF_brokerPasswordHTTP                             : process.env.CONF_brokerPasswordHTTP,
  CONF_brokerPasswordIntegrations                     : process.env.CONF_brokerPasswordIntegrations,
  CONF_dbPort                                         : toInt(process.env.CONF_dbPort),
  CONF_corsURL                                        : (process.env.CONF_corsURL || "").split(",").map(url => url.trim()).filter(Boolean),
  CONF_serverID                                       : process.env.CONF_serverID,
  CONF_serverVersion                                  : process.env.CONF_serverVersion,
  CONF_zigBeeAdapterPort                              : process.env.CONF_zigBeeAdapterPort,
  CONF_zigBeeAdapterName                              : process.env.CONF_zigBeeAdapterName,
  CONF_loRaAdapterPath                                : process.env.CONF_loRaAdapterPath,
  CONF_loRaAdapterBaudRate                            : toInt(process.env.CONF_loRaAdapterBaudRate),
  CONF_loRaAdapterFRE                                 : process.env.CONF_loRaAdapterFRE,
  CONF_loRaAdapterSF                                  : process.env.CONF_loRaAdapterSF,
  CONF_loRaAdapterBW                                  : process.env.CONF_loRaAdapterBW,
  CONF_loRaAdapterPOWER                               : process.env.CONF_loRaAdapterPOWER,
  CONF_loRaAdapterCRC                                 : process.env.CONF_loRaAdapterCRC,
  CONF_loRaAdapterRXMOD                               : process.env.CONF_loRaAdapterRXMOD,
  CONF_baseURL                                        : process.env.CONF_baseURL,
  CONF_scanTimeDefaultSeconds                         : toInt(process.env.CONF_scanTimeDefaultSeconds),
  CONF_devicesMatterCommissionTimeoutSeconds          : toInt(process.env.CONF_devicesMatterCommissionTimeoutSeconds),
  CONF_alertsActive                                   : toBool(process.env.CONF_alertsActive, true),
  CONF_alertsAnomalyThreshold                         : toFloat(process.env.CONF_alertsAnomalyThreshold),
  CONF_alertsHistorySize                              : toInt(process.env.CONF_alertsHistorySize),
  CONF_alertsMinHistoryEntries                        : toInt(process.env.CONF_alertsMinHistoryEntries),
  CONF_alertsMaxSignalsPerAlert                       : toInt(process.env.CONF_alertsMaxSignalsPerAlert),
  CONF_integrationsServiceSyncIntervalMs              : toInt(process.env.CONF_integrationsServiceSyncIntervalMs),
  CONF_integrationsServiceRpcTimeoutMs                : toInt(process.env.CONF_integrationsServiceRpcTimeoutMs),
  CONF_tablesAllowedForAPI                            : (process.env.CONF_tablesAllowedForAPI || "").split(",").map(table => table.trim()).filter(Boolean),
  CONF_tablesMaxEntriesReturned                       : toInt(process.env.CONF_tablesMaxEntriesReturned),
  CONF_apiCallTimeoutMilliseconds                     : toInt(process.env.CONF_apiCallTimeoutMilliseconds),
  CONF_scenarioCooldownMilliseconds                   : toInt(process.env.CONF_scenarioCooldownMilliseconds),
  CONF_zigBeeReportingTimeout                         : toInt(process.env.CONF_zigBeeReportingTimeout),
  CONF_serverIDBonjour                                : process.env.CONF_serverIDBonjour,
  CONF_apiKey                                         : process.env.CONF_apiKey,
  CONF_apiAuthJwtSecret                               : process.env.CONF_apiAuthJwtSecret,
  CONF_apiAuthJwtSessionHours                         : toInt(process.env.CONF_apiAuthJwtSessionHours),
  CONF_usersAuthLoginAttemptsMax                      : toInt(process.env.CONF_usersAuthLoginAttemptsMax),
  CONF_usersAuthLoginTimeWindowMinutes                : toInt(process.env.CONF_usersAuthLoginTimeWindowMinutes),
  CONF_usersPasswordLengthMin                         : Number(process.env.CONF_usersPasswordLengthMin),
  CONF_tlsPath                                        : process.env.CONF_tlsPath ? path.join(process.env.CONF_tlsPath, path.sep) : "",
  CONF_pushFirebaseKeyPath                            : process.env.CONF_pushFirebaseKeyPath,
  CONF_devicesBluetoothMaintenanceIntervalSeconds     : toInt(process.env.CONF_devicesBluetoothMaintenanceIntervalSeconds),
  CONF_devicesBluetoothMaintenanceScanDurationSeconds : toInt(process.env.CONF_devicesBluetoothMaintenanceScanDurationSeconds),
  CONF_devicesBluetoothWatchdogTimeoutSeconds         : toInt(process.env.CONF_devicesBluetoothWatchdogTimeoutSeconds),
  CONF_devicesBluetoothBatteryThresholdPercent        : toInt(process.env.CONF_devicesBluetoothBatteryThresholdPercent),
  CONF_devicesBluetoothBatteryAlertCooldownHours      : toInt(process.env.CONF_devicesBluetoothBatteryAlertCooldownHours),
  CONF_bridgesWaitShutdownSeconds                     : toInt(process.env.CONF_bridgesWaitShutdownSeconds),
  CONF_loRaAdapterReconnectIntervalSeconds            : toInt(process.env.CONF_loRaAdapterReconnectIntervalSeconds),
  CONF_devicesZigBeeAdapterReconnectBaseDelaySeconds  : toInt(process.env.CONF_devicesZigBeeAdapterReconnectBaseDelaySeconds),
  CONF_devicesZigBeeAdapterReconnectMaxDelaySeconds   : toInt(process.env.CONF_devicesZigBeeAdapterReconnectMaxDelaySeconds),
  CONF_devicesZigBeeWatchdogTimeoutSeconds            : toInt(process.env.CONF_devicesZigBeeWatchdogTimeoutSeconds),
  CONF_devicesZigBeeMaintenanceIntervalSeconds        : toInt(process.env.CONF_devicesZigBeeMaintenanceIntervalSeconds),
  CONF_devicesZigBeeReportingSetupCooldownSeconds     : toInt(process.env.CONF_devicesZigBeeReportingSetupCooldownSeconds),
  CONF_devicesZigBeeBatteryThresholdPercent           : toInt(process.env.CONF_devicesZigBeeBatteryThresholdPercent),
  CONF_devicesZigBeeBatteryAlertCooldownHours         : toInt(process.env.CONF_devicesZigBeeBatteryAlertCooldownHours),
  CONF_logMaxLength                                   : toInt(process.env.CONF_logMaxLength),
  CONF_repositoryURL                                  : process.env.CONF_repositoryURL,
  CONF_osRootUser                                     : process.env.CONF_osRootUser,
  CONF_zigBeeNetworkKey                               : toByteArray(process.env.CONF_zigBeeNetworkKey),
  CONF_zigBeeNetworkPanID                             : toHexInt(process.env.CONF_zigBeeNetworkPanID),
  CONF_zigBeeNetworkChannelList                       : toIntArray(process.env.CONF_zigBeeNetworkChannelList),
  CONF_llmEngineModel                                 : process.env.CONF_llmEngineModel,
  CONF_reportingEnabled                               : toBool(process.env.CONF_reportingEnabled),
  CONF_assistantEnabled                               : toBool(process.env.CONF_assistantEnabled),
  CONF_assistantRouteRequestMaxLength                 : toInt(process.env.CONF_assistantRouteRequestMaxLength),
  CONF_reportingCron                                  : process.env.CONF_reportingCron,
  CONF_reportingLanguageSupported                     : (process.env.CONF_reportingLanguageSupported || "").split(",").map(lang => lang.trim()).filter(Boolean),  
  CONF_llmEngineTemperature                           : toFloat(process.env.CONF_llmEngineTemperature),
  CONF_llmEngineMaxTokens                             : toInt(process.env.CONF_llmEngineMaxTokens),
  CONF_reportingTopPropertiesCount                    : toInt(process.env.CONF_reportingTopPropertiesCount),
  CONF_plexusURL                                      : process.env.CONF_plexusURL,
  CONF_plexusPort                                     : toInt(process.env.CONF_plexusPort),
  CONF_plexusIdentifier                               : process.env.CONF_plexusIdentifier,
  CONF_plexusApiKey                                   : process.env.CONF_plexusApiKey,
  CONF_plexusReconnectDelaySecondsBase                : toInt(process.env.CONF_plexusReconnectDelaySecondsBase),
  CONF_plexusReconnectDelaySecondsMax                 : toInt(process.env.CONF_plexusReconnectDelaySecondsMax),
  CONF_apiCallLogsMaxEntries                          : toInt(process.env.CONF_apiCallLogsMaxEntries),
  CONF_plexusHeartbeatIntervalSeconds                 : toInt(process.env.CONF_plexusHeartbeatIntervalSeconds),
  CONF_plexusHeartbeatTimeoutSeconds                  : toInt(process.env.CONF_plexusHeartbeatTimeoutSeconds),
  CONF_language                                       : process.env.CONF_language,
  CONF_alertsSeverityScore                            : toFloat(process.env.CONF_alertsSeverityScore),
  CONF_alertsMadToStdDevScaleFactor                   : toFloat(process.env.CONF_alertsMadToStdDevScaleFactor),
  CONF_alertsMaxNormalizedDeviation                   : toFloat(process.env.CONF_alertsMaxNormalizedDeviation)
};

/**
 * Security configuration checks
 */
const rootPath = fs.realpathSync(__dirname); // Absolute path to the root of the repository

/**
 * Validate the security configuration and return an array of error messages.
 * @param {object} config - The configuration object to validate.
 * @param {string} nodeEnv - The current Node.js environment.
 * @returns {string[]} An array of error messages, empty if no errors.
 */
function securityConfigErrors(config, nodeEnv = process.env.NODE_ENV) {
  const errors      = [];
  const environment = config.CONF_environment;
  const production  = environment === "production" || nodeEnv === "production" || config.CONF_runtimeProduction === true; // Determine if the current environment is production

  if (!["development", "production"].includes(environment)) {
    errors.push("CONF_environment must be development or production.");
  }

  if (production && config.CONF_allowInsecureDevelopment) {
    errors.push("CONF_allowInsecureDevelopment cannot be enabled in production.");
  }

  if (!Number.isSafeInteger(config.CONF_apiAuthJwtSessionHours) || config.CONF_apiAuthJwtSessionHours < 1 ||
      !Number.isSafeInteger(config.CONF_apiAuthJwtSessionHours * 3600 + Math.floor(Date.now() / 1000))) {
    errors.push("CONF_apiAuthJwtSessionHours must be a positive whole number of hours.");
  }

  if (!Number.isInteger(config.CONF_usersPasswordLengthMin) || config.CONF_usersPasswordLengthMin < 1 || config.CONF_usersPasswordLengthMin > 72) {
    errors.push("CONF_usersPasswordLengthMin must be a whole number between 1 and 72.");
  }

  if (!Number.isSafeInteger(config.CONF_usersAuthLoginAttemptsMax) || config.CONF_usersAuthLoginAttemptsMax < 1) {
    errors.push("CONF_usersAuthLoginAttemptsMax must be a positive whole number.");
  }

  if (!Number.isSafeInteger(config.CONF_usersAuthLoginTimeWindowMinutes) || config.CONF_usersAuthLoginTimeWindowMinutes < 1 ||
      !Number.isSafeInteger(config.CONF_usersAuthLoginTimeWindowMinutes * 60 * 1000 + Date.now())) {
    errors.push("CONF_usersAuthLoginTimeWindowMinutes must be a positive whole number of minutes.");
  }

  if (!production && environment === "development" && config.CONF_allowInsecureDevelopment) {
    return errors;
  }

  if (typeof config.CONF_apiKey !== "string" || config.CONF_apiKey.trim().length < 32) {
    errors.push("CONF_apiKey must contain at least 32 characters excluding surrounding whitespace.");
  }

  if (typeof config.CONF_apiAuthJwtSecret !== "string" || config.CONF_apiAuthJwtSecret.trim().length < 32 || config.CONF_apiAuthJwtSecret === config.CONF_apiKey) {
    errors.push("CONF_apiAuthJwtSecret must contain at least 32 characters and differ from CONF_apiKey.");
  }

  const brokerPasswords = [
    ["server", config.CONF_brokerPasswordServer],
    ["zigbee", config.CONF_brokerPasswordZigBee],
    ["matter", config.CONF_brokerPasswordMatter],
    ["bluetooth", config.CONF_brokerPasswordBluetooth],
    ["lora", config.CONF_brokerPasswordLoRa],
    ["http", config.CONF_brokerPasswordHTTP],
    ["integrations", config.CONF_brokerPasswordIntegrations],
  ];

  if (brokerPasswords.some(([username, password]) => typeof password !== "string" || !password.trim() || username === password)) {
    errors.push("Each MQTT process password must be non-empty and differ from its username.");
  }
  else if (new Set(brokerPasswords.map(([, password]) => password)).size !== brokerPasswords.length) {
    errors.push("MQTT process passwords must all be different.");
  }

  if (!Array.isArray(config.CONF_corsURL) || config.CONF_corsURL.includes("*")) {
    errors.push("CONF_corsURL must be a list of explicit origins without wildcards.");
  }

  try { 
    const brokerURL = new URL(config.CONF_brokerAddress);
    if (brokerURL.protocol !== "mqtts:" || !brokerURL.hostname) {
      errors.push("CONF_brokerAddress must use mqtts://.");
    }
  }
  catch {
    errors.push("CONF_brokerAddress must be a valid mqtts:// URL.");
  }

  if (!config.CONF_tlsPath || !path.isAbsolute(config.CONF_tlsPath)) {
    errors.push("CONF_tlsPath must be an absolute path outside the repository.");
  }
  else {
    try {
      const certPath  = fs.realpathSync(path.join(config.CONF_tlsPath, "cert.pem"));
      const keyPath   = fs.realpathSync(path.join(config.CONF_tlsPath, "key.pem"));

      for (const file of [certPath, keyPath]) {
        const relative = path.relative(rootPath, file);
        if (relative === "" || (!relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative))) {
          throw new Error("TLS files must be outside the repository.");
        }
      }
      tls.createSecureContext({ cert: fs.readFileSync(certPath), key: fs.readFileSync(keyPath) });
    }
    catch {
      errors.push("CONF_tlsPath must contain a readable matching cert.pem and key.pem outside the repository.");
    }
  }
  return errors;
}

/**
 * Assert that the security configuration is valid. Throws an error if invalid.
 * @param {object} config 
 * @param {string} nodeEnv 
 */
function securityConfigAssert(config, nodeEnv = process.env.NODE_ENV) { // Assert that the security configuration is valid
  const errors = securityConfigErrors(config, nodeEnv);
  if (errors.length) {
    throw new Error("Security configuration invalid:\n- " + errors.join("\n- "));
  }

  if (config.CONF_environment === "development" && nodeEnv !== "production" && !config.CONF_runtimeProduction && config.CONF_allowInsecureDevelopment) {
    console.warn("Security: insecure development mode is enabled. Do not expose this installation to untrusted networks.");
  }
}

appConfig.securityConfigErrors = securityConfigErrors;
appConfig.securityConfigAssert = securityConfigAssert;

module.exports = appConfig;