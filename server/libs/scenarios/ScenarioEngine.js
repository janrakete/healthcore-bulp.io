/**
 * =============================================================================================
 * Scenario Engine - Evaluates and executes scenarios based on events
 * ==================================================================
 * 
 * Supported trigger types:
 *   - device_value:          A device property matches a condition (operator + value)
 *   - device_disconnected:   A device loses its connection
 *   - device_connected:      A device reconnects
 *   - battery_low:           A device's battery drops below a threshold (value = threshold %)
 *   - alert_opened:   An Alert is newly created
 *   - alert_updated:  An Alert is updated
 *   - alert_resolved: An Alert is resolved or dismissed
 *   - time:           A specific time of day is reached (value = "HH:mm")
 *
 * Supported action types:
 *   - set_device_value:    Set a property on a device via MQTT
 *   - push_notification:   Send a push notification and also create an alert (value = title, property = body)
 *   - notification:        Create an alert without push (value = title)
 *   - pause:               Adds a relative delay for the following actions (value = duration in seconds)
 *
 * Trigger evaluation lives in scenarioTriggers.js, action execution in scenarioActions.js.
 *
 * Example: a device_value trigger can run a set_device_value action when a
 * sensor reports a matching value.
 */

const appConfig = require("../../../config");
const common    = require("../../../common");

const scenarioTriggers = require("./scenarioTriggers");
const scenarioActions  = require("./scenarioActions");

class ScenarioEngine {
  constructor() {
    this.executionCooldowns = new Map(); // last-executed timestamp per "scenario+device+property" key; never pruned, so it grows for the process lifetime (bounded by the combinations actually triggered)
    this.pushService        = null; // push notification service
  }

  /**
   * Central entry point for all events
    * @param {string} eventType - Device event (device_value, device_connected, device_disconnected, battery_low) or alert event (alert_opened, alert_updated, alert_resolved).
    * @param {Object} eventData - Device fields (deviceID, uuid, bridge, property, value, valueType) or alert fields (ruleID, deviceID, property, individualID, roomID).
   */
  async handleEvent(eventType, eventData) {
    try {
      let scenarios;

      if (["alert_opened", "alert_updated", "alert_resolved"].includes(eventType)) {
        scenarios = database.prepare(
          "SELECT DISTINCT s.* FROM scenarios s JOIN scenarios_triggers st ON s.scenarioID = st.scenarioID WHERE s.enabled = 1 AND st.type = ? ORDER BY s.priority DESC"
        ).all(eventType);
      }
      else {
        if (eventData.uuid && eventData.bridge) { // look up device ID and assignment context for device-based events
          const device = common.deviceGetByUUID(eventData.uuid, eventData.bridge);
          if (device) {
            eventData.deviceID     = eventData.deviceID || device.deviceID;
            eventData.individualID = eventData.individualID ?? device.individualID;
            eventData.roomID       = eventData.roomID ?? device.roomID;
          }
        }

        if (!eventData.deviceID) { // cannot evaluate device-based triggers without deviceID
          return; 
        }

        scenarios = database.prepare(
          "SELECT DISTINCT s.* FROM scenarios s JOIN scenarios_triggers st ON s.scenarioID = st.scenarioID WHERE s.enabled = 1 AND st.type = ? AND st.deviceID = ? ORDER BY s.priority DESC"
        ).all(eventType, eventData.deviceID);
      }

      for (const scenario of scenarios) {
        await this.evaluateScenario(scenario, eventType, eventData);
      }
    }
    catch (error) {
      common.conLog("Scenario Engine: Error handling event '" + eventType + "': " + error.message, "red");
    }
  }

  /**
   * Entry point for time-based triggers (called by scheduler every minute)
   * @param {string} currentTime - Current time as "HH:mm"
   */
  async handleTimeEvent(currentTime) {
    try {
      const scenarios = database.prepare(
        "SELECT DISTINCT s.* FROM scenarios s JOIN scenarios_triggers st ON s.scenarioID = st.scenarioID WHERE s.enabled = 1 AND st.type = 'time' ORDER BY s.priority DESC"
      ).all();

      for (const scenario of scenarios) {
        await this.evaluateScenario(scenario, "time", { time: currentTime });
      }
    }
    catch (error) {
      common.conLog("Scenario Engine: Error handling time event: " + error.message, "red");
    }
  }

  /**
   * Evaluates a single scenario against an event
   * @param {Object} scenario - Scenario details from DB
   * @param {string} eventType - The event type that triggered evaluation
   * @param {Object} eventData - { deviceID, bridge, property?, value?, valueType? }
   */
  async evaluateScenario(scenario, eventType, eventData) {
    try {
      const cooldownKey   = scenario.scenarioID + "-" + (eventData.uuid || eventData.deviceID || "time") + "-" + (eventData.property || eventType); // scoped per scenario+device+property, so unrelated scenarios/devices never block each other
      const lastExecution = this.executionCooldowns.get(cooldownKey);
      const now           = Date.now();

      // Without this, a scenario action like set_device_value can raise a new device_value event that
      // matches this very same scenario's trigger again, causing it to re-execute in a tight loop.
      if (lastExecution && (now - lastExecution) < appConfig.CONF_scenarioCooldownMilliseconds) {
        return;
      }

      if (scenarioTriggers.matchesScenarioContext(scenario, eventData) !== true) { // check person and room context
        return;
      }

      const triggers = database.prepare("SELECT * FROM scenarios_triggers WHERE scenarioID = ?").all(scenario.scenarioID); // get all triggers for this scenario

      let triggersAllSatisfied = true; // check if ALL triggers are satisfied
      for (const trigger of triggers) {
        const triggerSatisfied = await scenarioTriggers.evaluateTrigger(trigger, eventType, eventData);
        if (!triggerSatisfied) {
          triggersAllSatisfied = false;
          break;
        }
      }

      if (triggersAllSatisfied) {
        common.conLog("Scenario Engine: Executing scenario " + scenario.name, "gre");
        await this.executeScenario(scenario, eventData);
        this.executionCooldowns.set(cooldownKey, now);
      }
    }
    catch (error) {
      common.conLog("Scenario Engine: Error evaluating scenario " + scenario.scenarioID + ": " + error.message, "red");
    }
  }

  /**
   * Executes all actions for a scenario
   * @param {Object} scenario - Scenario details from DB
   * @param {Object} triggerData - Data about the event that caused execution
   */
  async executeScenario(scenario, triggerData) {
    try {
      const actions = database.prepare("SELECT * FROM scenarios_actions WHERE scenarioID = ? ORDER BY delay ASC, actionID ASC").all(scenario.scenarioID);  // get all actions for this scenario

      database.prepare("INSERT INTO scenarios_executions (scenarioID, triggerDeviceID, triggerProperty, triggerValue, dateTimeExecutedAt, success) VALUES (?, ?, ?, ?, datetime('now', 'localtime'), ?)").run(
        scenario.scenarioID, triggerData.deviceID || null, triggerData.property || "", String(triggerData.value || ""), 1
      );

      scenarioActions.scheduleScenarioActions(actions, scenario, this.pushService);
    }
    catch (error) {
      common.conLog("Scenario Engine: Error executing scenario " + scenario.scenarioID + ": " + error.message, "red");

      database.prepare("INSERT INTO scenarios_executions (scenarioID, triggerDeviceID, triggerProperty, triggerValue, success, dateTimeExecutedAt, error) VALUES (?, ?, ?, ?, ?, datetime('now', 'localtime'), ?)").run(
        scenario.scenarioID, triggerData.deviceID || null, triggerData.property || "", String(triggerData.value || ""), 0, error.message
      );
    }
  }

  /**
   * Execute all actions for a scenario manually (for testing)
   * @param {number} scenarioID - Scenario ID
   */
  async executeScenarioActionsManually(scenarioID) {
    try {
      const scenario = database.prepare("SELECT * FROM scenarios WHERE scenarioID = ?").get(scenarioID);
      if (scenario) {
        database.prepare("INSERT INTO scenarios_executions (scenarioID, triggerDeviceID, triggerProperty, triggerValue, dateTimeExecutedAt, success) VALUES (?, ?, ?, ?, datetime('now', 'localtime'), ?)").run(  // log execution; triggerDeviceID is NULL for manual execution, triggerProperty is "manually", triggerValue is "manually"
          scenario.scenarioID, null, "manually", "manually", 1
        );

        const actions = database.prepare("SELECT * FROM scenarios_actions WHERE scenarioID = ? ORDER BY delay ASC, actionID ASC").all(scenarioID);  // get all actions for this scenario
        scenarioActions.scheduleScenarioActions(actions, scenario, this.pushService);

        common.conLog("Scenario Engine: Manually executed actions for scenario " + scenario.name, "gre");
      }
      else {
        common.conLog("Scenario Engine: Scenario ID " + scenarioID + " not found for manual execution.", "red");
      }
    }
    catch (error) {
      common.conLog("Scenario Engine: Error manually executing scenario " + scenarioID + ": " + error.message, "red");
    }
  }
}

module.exports = ScenarioEngine;
