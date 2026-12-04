/**
 * =============================================================================================
 * Scenario Triggers - Evaluates scenario trigger conditions
 * =========================================================
 * Checks whether a stored trigger is satisfied by an incoming device or alert
 * event, including value comparisons against the event or the latest stored reading.
 *
 * Example: a device_value trigger { operator: "greater", value: "100", valueType: "Numeric" }
 * is satisfied by an event value of 101.
 */

const common = require("../../../common");

/**
 * Converts value to the specified type
 * @param {any} value - Value to convert
 * @param {string} valueType - Target type (String, Numeric, Boolean)
 * @returns {any} - Converted value
 */
function convertValue(value, valueType) {
  switch (valueType) {
    case "Numeric":
      return parseFloat(value);
    case "Boolean":
      return Boolean(value === true || value === "true" || value === "1");
    case "String":
    default:
      return String(value);
  }
}

/**
 * Compares values based on operator
 * @param {any} actualValue - Current device value
 * @param {string} operator - Comparison operator (equals, greater, less, between, contains)
 * @param {any} expectedValue - Value to compare against
 * @param {string} valueType - Type of the values (String, Numeric, Boolean)
 * @returns {boolean} - Result of the comparison
 */
function compareValues(actualValue, operator, expectedValue, valueType) {
  try {
    let actual = convertValue(actualValue, valueType);

    if (operator === "between" && valueType === "Numeric") {  // handle "between" separately: expectedValue is an array (or JSON string of an array) and must not be passed through convertValue() which would destroy it via parseFloat()
      let range = expectedValue;
      if (typeof range === "string") {
        try {
          range = JSON.parse(range);
        }
        catch (error) {
          return false;
        }
      }

      if (Array.isArray(range) && range.length === 2) { // ensure it's an array of two values
        const low  = parseFloat(range[0]);
        const high = parseFloat(range[1]);
        return actual >= low && actual <= high;
      }
      return false;
    }

    let expected = convertValue(expectedValue, valueType);

    switch (operator) {
      case "equals":
        return actual === expected;
      case "greater":
        return valueType === "Numeric" ? actual > expected : false;
      case "less":
        return valueType === "Numeric" ? actual < expected : false;
      case "contains":
        return String(actual).toLowerCase().includes(String(expected).toLowerCase());
      default:
        return false;
    }
  }
  catch (error) {
    common.conLog("Scenario Engine: Error comparing values: " + error.message, "red");
    return false;
  }
}

/**
 * Gets current device value from database
 * @param {string} deviceID - Device ID
 * @param {string} property - Property name
 * @returns {any|null} - Current value or null if not found
 */
async function getCurrentDeviceValue(deviceID, property) {
  try {
    const result = database.prepare("SELECT valueAsNumeric, value FROM mqtt_devices_values WHERE deviceID = ? AND property = ? ORDER BY dateTimeAsNumeric DESC LIMIT 1").get(deviceID, property);

    if (!result) { // no row found for this device/property
      return null;
    }

    if (result.valueAsNumeric !== null && result.valueAsNumeric !== undefined) {
      return result.valueAsNumeric;
    }
    else { // fallback to string value
      return result.value ?? null;
    }
  }
  catch (error) {
    return null;
  }
}

/**
 * Checks scenario-level person and room context.
 * @param {Object} scenario
 * @param {Object} eventData
 * @returns {boolean}
 */
function matchesScenarioContext(scenario, eventData) {
  if ((Number(scenario.individualID) > 0) && (Number(eventData.individualID) !== Number(scenario.individualID))) {
    return false;
  }

  if ((Number(scenario.roomID) > 0) && (Number(eventData.roomID) !== Number(scenario.roomID))) {
    return false;
  }

  return true;
}

/**
 * Evaluates an alert trigger.
 * @param {Object} trigger
 * @param {string} eventType
 * @param {Object} eventData
 * @returns {boolean}
 */
function evaluateAlertTrigger(trigger, eventType, eventData) {
  if (trigger.type !== eventType) {
    return false;
  }

  if (trigger.property && String(trigger.property) !== String(eventData.ruleID)) {
    return false;
  }

  if (trigger.deviceID && trigger.deviceID !== eventData.deviceID) {
    return false;
  }

  return true;
}

/**
 * Evaluates a device_value trigger
 * @param {Object} trigger - Trigger row from DB
 * @param {Object} eventData - { deviceID, bridge, property, value, valueType }
 * @returns {boolean} - Whether the trigger condition is satisfied
 */
async function evaluateDeviceValueTrigger(trigger, eventData) {
  const isSameDevice   = trigger.deviceID === eventData.deviceID;
  const isSameProperty = trigger.property === eventData.property; // check if property matches

  if (isSameDevice && isSameProperty) { // the trigger matches the event directly – use the value from the event payload without querying the database
    return compareValues(eventData.value, trigger.operator, trigger.value, trigger.valueType);
  }
  else {
    const currentValue = await getCurrentDeviceValue(trigger.deviceID, trigger.property); // the trigger refers to a different device or property - load current value from the database
    if (currentValue === null) { // no stored value available – the trigger cannot be satisfied
      return false;
    }
    else {
      return compareValues(currentValue, trigger.operator, trigger.value, trigger.valueType);
    }
  }
}

/**
 * Evaluates a single trigger condition
 * @param {Object} trigger - Trigger row from DB
 * @param {string} eventType - The event type that triggered evaluation
 * @param {Object} eventData - { deviceID, bridge, property?, value?, valueType? }
 * @returns {boolean}
 */
async function evaluateTrigger(trigger, eventType, eventData) {
  switch (trigger.type) {

    case "device_value":
      return evaluateDeviceValueTrigger(trigger, eventData);

    case "device_disconnected":
    case "device_connected":
      return trigger.type === eventType && trigger.deviceID === eventData.deviceID;

    case "battery_low":
      return trigger.type === eventType && trigger.deviceID === eventData.deviceID && parseFloat(eventData.value) < parseFloat(trigger.value);

    case "alert_opened":
    case "alert_updated":
    case "alert_resolved":
      return evaluateAlertTrigger(trigger, eventType, eventData);

    case "time":
      return eventType === "time" && trigger.value === eventData.time;

    default:
      return false;
  }
}

module.exports = { evaluateTrigger, matchesScenarioContext, compareValues, convertValue, getCurrentDeviceValue };
