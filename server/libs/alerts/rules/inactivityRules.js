/**
 * =============================================================================================
 * Alert Inactivity Rules
 * ======================
 * Evaluates NoActivityForDuration rules. Unlike value-based rules, these are
 * evaluated by a scheduler because their trigger is missing activity.
 *
 * Example: a rule with inactivityMinutes 30 opens an alert for a device whose
 * newest active reading is older than 30 minutes, and resolves it on new activity.
 */

const appConfig = require("../../../../config");
const common    = require("../../../../common");

const { RULE_TYPE_NO_ACTIVITY_FOR_DURATION, INACTIVE_SENSOR_VALUES }      = require("../alertConstants");
const alertTexts                                                          = require("../alertTexts");
const { deviceIDsInGroupGet, deviceGroupNameGet, devicesWithPropertyGet } = require("../deviceLookup");
const { ruleNormalize, ruleContextIsValid }                               = require("./ruleLoader");
const { activeTimeWindowGet, timestampIsInActiveTimeWindow }              = require("./activeTimeWindow");

/**
 * Resolves device scope from alert rule configuration.
 * Unified model: scopeGroupID = 0 means all devices, >0 means a specific device group.
 * scopeIndividualID and scopeRoomID are optional context filters; they do not replace
 * the device group and do not change the independent meaning of a device's room.
 * @param {Object} rule - Alert rule from database
 * @returns {{devices:Array<Object>, label:string, individualID:number, roomID:number}}
 */
function inactivityRuleScopeResolve(rule) {
  const groupID       = rule.groupID;
  const individualID  = rule.individualID;
  const roomID        = rule.roomID;

  if (groupID === 0) { // All devices, no specific group
    return {
      devices:  devicesWithPropertyGet(rule.property),
      label:    "",
      individualID,
      roomID
    };
  }

  const deviceIDs = deviceIDsInGroupGet(groupID);
  if (deviceIDs.length === 0) { // No devices found in the specified group
    return { devices: [], label: "", individualID, roomID };
  }

  return {
    devices:        devicesWithPropertyGet(rule.property, deviceIDs),
    label:          deviceGroupNameGet(groupID),
    individualID,
    roomID
  };
}

/**
 * Calculates the severity score (0..1) for a triggered inactivity alert.
 * Note: this is only called once inactivityMilliseconds has already reached
 * durationMilliseconds, so today it always evaluates to exactly 1.
 * @param {number} inactivityMilliseconds
 * @param {number} durationMilliseconds
 * @returns {number}
 */
function inactivityScoreCalculate(inactivityMilliseconds, durationMilliseconds) {
  return Math.min(1, inactivityMilliseconds / durationMilliseconds);
}

/**
 * Converts common boolean and numeric sensor representations into activity.
 * @param {unknown} value
 * @param {number} numericValue
 * @returns {boolean}
 */
function truthySensorValueIs(value, numericValue) {
  if (Number.isFinite(numericValue) && numericValue !== 0) {
    return true;
  }

  return !INACTIVE_SENSOR_VALUES.has(String(value || "").trim().toLowerCase());
}

/**
 * Determines whether one sensor reading represents activity for an inactivity rule.
 * Supported operators are truthy, falsy, equals, and not_equals.
 * @param {Object} rule
 * @param {Object} reading
 * @returns {boolean}
 */
function ruleValueIsActive(rule, reading) {
  const operator              = rule.operator;
  const value                 = reading.value;
  const numericValue          = Number(reading.valueAsNumeric);
  const expectedValue         = rule.activityValue;
  const expectedNumericValue  = Number(expectedValue);
  const numericComparison     = Number.isFinite(numericValue) && Number.isFinite(expectedNumericValue);

  switch (operator) {
    case "truthy":
      return truthySensorValueIs(value, numericValue);
    case "falsy":
      return !truthySensorValueIs(value, numericValue);
    case "equals":
      return numericComparison ? numericValue === expectedNumericValue : String(value) === String(expectedValue);
    case "not_equals":
      return numericComparison ? numericValue !== expectedNumericValue : String(value) !== String(expectedValue);
    default:
      return false;
  }
}

/**
 * Loads the newest reading considered active by the rule. The comparison is
 * intentionally performed in JavaScript so it works equally for numbers,
 * booleans, and categorical sensor values.
 * @param {number} deviceID
 * @param {Object} rule
 * @returns {Object|null}
 */
function lastActiveReadingGet(deviceID, rule) {
  const readings = database.prepare(
    "SELECT value, valueAsNumeric, dateTimeAsNumeric FROM mqtt_devices_values WHERE deviceID = ? AND property = ? ORDER BY dateTimeAsNumeric DESC"
  ).all(deviceID, rule.property);

  return readings.find((reading) => ruleValueIsActive(rule, reading)) || null;
}

/**
 * Evaluates a single inactivity rule for one device.
 * @param {AlertStore} alertStore
 * @param {Object} rule
 * @param {Object} device
 * @param {number} currentTimestamp
 * @returns {void}
 */
function inactivityRuleForDeviceEvaluate(alertStore, rule, device, currentTimestamp) {
  const context = {
    deviceID:     device.deviceID,
    uuid:         device.uuid,
    bridge:       device.bridge,
    individualID: Number(device.individualID) || 0,
    roomID:       Number(device.roomID) || 0,
    device:       device
  };

  if (!ruleContextIsValid(rule, context)) {
    return;
  }

  const activeTimeWindow = activeTimeWindowGet(rule); // Get the active time window for this rule, i.e. the period during which the rule should be evaluated
  if (activeTimeWindow && !timestampIsInActiveTimeWindow(currentTimestamp, activeTimeWindow)) {
    alertStore.alertsOpenResolve({ ruleID: rule.ruleID, deviceID: context.deviceID, property: rule.property }); // Resolve any open alerts for this device and rule since it is outside the active time window
    return;
  }

  const lastActiveReading = lastActiveReadingGet(context.deviceID, rule); // Get the last active reading for this device and rule
  if (!lastActiveReading) {
    alertStore.alertsOpenResolve({ ruleID: rule.ruleID, deviceID: context.deviceID, property: rule.property }); // Resolve any open alerts for this device and rule since there is no last active reading
    return;
  }

  const durationMilliseconds = rule.inactivityMinutes * 60 * 1000;
  const inactivityMilliseconds = Math.max(0, currentTimestamp - Number(lastActiveReading.dateTimeAsNumeric));

  if (inactivityMilliseconds < durationMilliseconds) {
    alertStore.alertsOpenResolve({ ruleID: rule.ruleID, deviceID: context.deviceID, property: rule.property }); // Resolve any open alerts for this device and rule since the inactivity duration has not been reached
    return;
  }

  const alert = alertStore.alertOpenUpdate({ // Create or update an alert for this device and rule based on the inactivity duration
    ruleID:           rule.ruleID,
    type:             rule.type,
    score:            inactivityScoreCalculate(inactivityMilliseconds, durationMilliseconds),
    title:            alertTexts.ruleTitleBuild(rule, context.device),
    summary:          alertTexts.inactivitySummaryBuild(rule, context, lastActiveReading, inactivityMilliseconds),
    explanation:      alertTexts.inactivityExplanationBuild(rule, lastActiveReading, inactivityMilliseconds),
    recommendation:   rule.recommendation || alertTexts.translate("alertRecommendationDefault"),
    deviceID:         context.deviceID,
    property:         rule.property,
    individualID:     context.individualID,
    roomID:           context.roomID,
    source:           "alerts_rule"
  });

  alertStore.signalInsert(alert.alertID, { // Insert a signal associated with this alert, representing the last active reading and its weight
    deviceID:       context.deviceID,
    property:       rule.property,
    value:          String(lastActiveReading.value),
    valueAsNumeric: lastActiveReading.valueAsNumeric,
    weight:         inactivityScoreCalculate(inactivityMilliseconds, durationMilliseconds)
  });
}

/**
 * Evaluates one shared inactivity period across all devices in a scope. Any
 * matching active value resets the group clock to the newest such value.
 * @param {AlertStore} alertStore
 * @param {Object} rule
 * @param {Object} scope
 * @param {number} currentTimestamp
 * @returns {void}
 */
function inactivityRuleForScopeEvaluate(alertStore, rule, scope, currentTimestamp) {
  const activeTimeWindow = activeTimeWindowGet(rule);
  if (activeTimeWindow && !timestampIsInActiveTimeWindow(currentTimestamp, activeTimeWindow)) { // Outside the active time window, resolve any open alerts and exit.
    alertStore.alertsOpenResolve({ ruleID: rule.ruleID, property: rule.property });
    return;
  }

  const readingsByDevice = scope.devices.map((device) => { // Get the last active reading for each device in the scope.
    return {
      device:  device,
      reading: lastActiveReadingGet(device.deviceID, rule)
    };
  });

  const readingsWithActivity = readingsByDevice.filter((entry) => { // Keep only devices that have an active reading.
    return entry.reading !== null;
  });

  const readings = readingsWithActivity.sort((left, right) => { // Sort the readings by recency, newest first.
    return Number(right.reading.dateTimeAsNumeric) - Number(left.reading.dateTimeAsNumeric);
  });

  if (readings.length === 0) { // No active readings found, resolve any open alerts and exit.
    alertStore.alertsOpenResolve({ ruleID: rule.ruleID, property: rule.property });
    return;
  }

  const latest                  = readings[0];
  const durationMilliseconds    = rule.inactivityMinutes * 60 * 1000;
  const inactivityMilliseconds  = Math.max(0, currentTimestamp - Number(latest.reading.dateTimeAsNumeric));

  if (inactivityMilliseconds < durationMilliseconds) {
    alertStore.alertsOpenResolve({ ruleID: rule.ruleID, property: rule.property });
    return;
  }

  const context = {
    // A shared scope must have one stable alert, regardless of which member was active last.
    deviceID:       null,
    individualID:   scope.individualID,
    roomID:         scope.roomID,
    device:         latest.device,
    scopeLabel:     scope.label
  };
  const alert = alertStore.alertOpenUpdate({
    ruleID:           rule.ruleID,
    type:             rule.type,
    score:            inactivityScoreCalculate(inactivityMilliseconds, durationMilliseconds),
    title:            alertTexts.ruleTitleBuild(rule, latest.device),
    summary:          alertTexts.inactivitySummaryBuild(rule, context, latest.reading, inactivityMilliseconds),
    explanation:      alertTexts.inactivityExplanationBuild(rule, latest.reading, inactivityMilliseconds),
    recommendation:   rule.recommendation || alertTexts.translate("alertRecommendationDefault"),
    deviceID:         context.deviceID,
    property:         rule.property,
    individualID:     context.individualID,
    roomID:           context.roomID,
    source:           "alerts_rule"
  });

  readings.forEach((entry) => {
    alertStore.signalInsert(alert.alertID, {
      deviceID:       entry.device.deviceID,
      property:       rule.property,
      value:          String(entry.reading.value),
      valueAsNumeric: entry.reading.valueAsNumeric,
      weight:         entry.device.deviceID === latest.device.deviceID ? 1 : 0
    });
  });
}

/**
 * Evaluates all inactivity rules against the latest qualifying reading for every
 * device that has supplied the configured property. This is intended to be called
 * by a scheduler because no new event is received while a device remains inactive.
 *
 * @param {AlertStore} alertStore
 * @param {number} [currentTimestamp=Date.now()]
 * @returns {void}
 */
function inactivityRulesEvaluate(alertStore, currentTimestamp = Date.now()) {
  try {
    if (appConfig.CONF_alertsActive !== true) {
      return;
    }

    const rules = database.prepare("SELECT * FROM alert_rules WHERE aggregationType = ? ORDER BY ruleID ASC").all(RULE_TYPE_NO_ACTIVITY_FOR_DURATION).map((rule) => ruleNormalize(rule));

    rules.forEach((rule) => { // Evaluate each inactivity rule individually
      if (rule.inactivityMinutes <= 0) {
        common.conLog("Alerts: Inactivity rule " + rule.ruleID + " has no valid inactivityDurationMinutes", "yel");
        return;
      }

      const scope = inactivityRuleScopeResolve(rule); // Determine the scope of devices affected by this inactivity rule
      if (scope.devices.length === 0) {
        return;
      }

      // groupID=0 means all devices (evaluate per-device), else evaluate as shared group scope
      if (rule.groupID === 0) {
        scope.devices.forEach((device) => {
          inactivityRuleForDeviceEvaluate(alertStore, rule, device, currentTimestamp);
        });
      }
      else {
        inactivityRuleForScopeEvaluate(alertStore, rule, scope, currentTimestamp);
      }
    });
  }
  catch (error) {
    common.conLog("Alerts: Error while evaluating inactivity rules: " + error.message, "red");
  }
}

module.exports = { inactivityRulesEvaluate };
