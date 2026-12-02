/**
 * =============================================================================================
 * Alert Rule Loader
 * =================
 * Loads alert rules from the global `database`, normalizes their column values,
 * and builds the device context a rule is evaluated against.
 *
 * Example: matchingRulesGet("heartRate") returns all normalized rules that watch
 * the "heartRate" property.
 */

const { deviceGet } = require("../deviceLookup");

/**
 * Normalizes values read from SQLite before rule evaluation.
 * @param {Object} rule
 * @returns {Object}
 */
function ruleNormalize(rule) {
  return {
    ...rule,
    type:                   String(rule.aggregationType || ""),
    property:               String(rule.sourceProperty || "").trim(),
    minimumSum:             Number(rule.thresholdMin) || 0,
    maximumSum:             Number(rule.thresholdMax) || 0,
    anomalyScoreThreshold:  Number(rule.anomalyThreshold) || 0,
    minimumReadings:        Math.max(1, Number(rule.minReadings) || 1),
    inactivityMinutes:      Number(rule.inactivityDurationMinutes) || 0,
    groupID:                Number(rule.scopeGroupID) || 0,
    individualID:           Number(rule.scopeIndividualID) || 0,
    roomID:                 Number(rule.scopeRoomID) || 0,
    operator:               String(rule.activityOperator || "truthy").trim().toLowerCase(),
    windowHours:            Math.max(1, Number(rule.aggregationWindowHours) || 24),
    activeFrom:             String(rule.activeTimeStart || "").trim(),
    activeUntil:            String(rule.activeTimeEnd || "").trim()
  };
}

/**
 * Returns all active rules matching a property.
 * @param {string} property
 * @returns {Array}
 */
function matchingRulesGet(property) {
  return database.prepare("SELECT * FROM alert_rules WHERE sourceProperty = ? ORDER BY ruleID ASC")
    .all(property)
    .map((rule) => ruleNormalize(rule));
}

/**
 * Validates whether a rule context contains all required values.
 * @param {Object} rule
 * @param {Object} context
 * @returns {boolean}
 */
function ruleContextIsValid(rule, context) {
  if (!rule || rule.property === "") {
    return false;
  }

  if (context.deviceID === null || context.deviceID === undefined) {
    return false;
  }

  if (context.bridge === undefined || String(context.bridge).trim() === "") {
    return false;
  }

  return true;
}

/**
 * Builds the context that an alert rule operates on.
 * @param {Object} rule
 * @param {string} uuid
 * @param {string} bridge
 * @returns {Object|null}
 */
function ruleContextBuild(rule, uuid, bridge) {
  const device = deviceGet(uuid, bridge);

  const context = {
    deviceID:     device?.deviceID || null,
    uuid:         uuid,
    bridge:       bridge,
    individualID: Number(device?.individualID) || 0,
    roomID:       Number(device?.roomID) || 0,
    device:       device,
  };

  if (!ruleContextIsValid(rule, context)) {
    return null;
  }

  return context;
}

module.exports = { ruleNormalize, matchingRulesGet, ruleContextIsValid, ruleContextBuild };
