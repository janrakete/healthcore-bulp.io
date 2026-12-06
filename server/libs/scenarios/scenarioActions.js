/**
 * =============================================================================================
 * Scenario Actions - Schedules and executes scenario actions
 * ==========================================================
 * Runs the actions of a triggered scenario on a cumulative timeline: set_device_value
 * actions use their own delay, and pause actions delay all following actions.
 *
 * Example: [set_device_value, pause 1s, set_device_value with delay 1s] runs at
 * 0s, 0s and 2s.
 */

const common = require("../../../common");

const { convertValue } = require("./scenarioTriggers");

/**
 * Parse pause duration from action value.
 * @param {any} value
 * @returns {number}
 */
function parsePauseDurationSeconds(value) {
  const parsed = parseInt(value, 10);
  if (Number.isFinite(parsed) && parsed > 0) {
    return parsed;
  }

  return 0;
}

/**
 * Only set_device_value uses explicit per-action delay.
 * @param {Object} action
 * @returns {boolean}
 */
function actionUsesExplicitDelay(action) {
  return String(action?.type) === "set_device_value";
}

/**
 * Executes a single action based on its type
 * @param {Object} action - Action details from DB (includes type)
 * @param {Object} scenario - Parent scenario (for context in notifications)
 * @param {Object|null} pushService - Service used for push_notification actions
 */
async function executeAction(action, scenario, pushService) {
  try {
    switch (action.type) {

      case "set_device_value":
        const device = database.prepare("SELECT uuid, bridge FROM devices WHERE deviceID = ? LIMIT 1").get(action.deviceID);
        if (!device) {
          common.conLog("Scenario Engine: Action set_device_value - device " + action.deviceID + " not found", "red");
          break;
        }

        const message                   = {};
        message.uuid                    = device.uuid;
        message.bridge                  = device.bridge;
        message.values                  = {};
        message.values[action.property] = convertValue(action.value, action.valueType);

        const topic = device.bridge + "/devices/values/set";
        mqttClient.publish(topic, JSON.stringify(message));

        common.conLog("Scenario Engine: Action set_device_value - " + device.uuid + "/" + action.property + " = " + action.value, "yel");
        break;

      case "push_notification":
        if (pushService) {
          pushService.sendAll(action.value || scenario.name, action.property || scenario.description || "");
        }
        if (global.alertsEngine) {
          global.alertsEngine.scenarioAlertCreate(scenario, action);
        }
        common.conLog("Scenario Engine: Action push_notification - " + (action.value || scenario.name), "yel");
        break;

      case "notification":
        if (global.alertsEngine) {
          global.alertsEngine.scenarioAlertCreate(scenario, action);
        }
        common.conLog("Scenario Engine: Action notification - " + (action.value || scenario.name), "yel");
        break;

      case "pause":
        common.conLog("Scenario Engine: Action pause - " + parsePauseDurationSeconds(action.value) + " seconds", "yel");
        break;

      default:
        common.conLog("Scenario Engine: Unknown action type '" + action.type + "'", "red");
    }
  }
  catch (error) {
    common.conLog("Scenario Engine: Error executing action: " + error.message, "red");
  }
}

/**
 * Schedule actions using a cumulative pause timeline. Actions are executed sequentially with their specified delays, and "pause" actions add to the cumulative delay for subsequent actions.
 * @param {Object[]} actions
 * @param {Object} scenario
 * @param {Object|null} pushService - Service used for push_notification actions
 */
function scheduleScenarioActions(actions, scenario, pushService) {
  let accumulatedPauseSeconds = 0;

  for (const action of actions) {
    const usesExplicitDelay  = actionUsesExplicitDelay(action); // only set_device_value actions use the explicit "delay" field; for all other actions, "delay" is treated as 0 and they are only delayed by any accumulated pause time from preceding "pause" actions
    const hasValidDelay      = Number.isFinite(Number(action.delay)); // ensure the delay value is a valid number
    const actionDelaySeconds = (usesExplicitDelay && hasValidDelay) ? Number(action.delay) : 0; // if the action uses explicit delay and has a valid delay value, use it; otherwise, treat delay as 0
    const scheduledDelayMs   = Math.max(0, actionDelaySeconds + accumulatedPauseSeconds) * 1000; // total delay for this action is the sum of its own explicit delay (if applicable) and any accumulated pause time from preceding "pause" actions

    setTimeout(() => {
      try {
        executeAction(action, scenario, pushService);
      }
      catch (error) {
        common.conLog("Scenario Engine: Error executing delayed action for scenario " + scenario.scenarioID + ": " + error.message, "red");
      }
    }, scheduledDelayMs);

    if (String(action.type) === "pause") {
      accumulatedPauseSeconds += parsePauseDurationSeconds(action.value);
    }
  }
}

module.exports = { executeAction, scheduleScenarioActions };
