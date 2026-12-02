/**
 * =============================================================================================
 * Alerts Engine
 * =============
 *
 * The engine follows one simple flow:
 * 1. Read a device value or status update.
 * 2. Find the matching alert rules and normalize their database values.
 * 3. Evaluate the rule type: sum below, sum above, anomaly, or inactivity.
 * 4. Open, update, or resolve the corresponding alert and store its signal.
 *
 * Rules describe when an alert should occur. Alerts are the user-facing events;
 * signals are the concrete device readings that support an alert. Inactivity
 * rules are evaluated by the scheduler because their trigger is missing activity.
 *
 * The engine only receives events and dispatches them. Rule evaluation lives in
 * rules/, texts in alertTexts.js, persistence in AlertStore.js.
 *
 * Example: a configured temperature rule can open an alert when readings cross
 * its threshold; a later reading can update the alert and add another signal.
 */

const appConfig  = require("../../../config");
const common     = require("../../../common");

const AlertStore            = require("./AlertStore");
const alertTexts            = require("./alertTexts");
const deviceLookup          = require("./deviceLookup");
const alertScenarioEvents   = require("./alertScenarioEvents");
const ruleLoader            = require("./rules/ruleLoader");
const sumRules              = require("./rules/sumRules");
const anomalyRules          = require("./rules/anomalyRules");
const inactivityRules       = require("./rules/inactivityRules");

const {
  RULE_TYPE_ANOMALY_DETECTION,
  RULE_TYPE_SUM_BELOW_THRESHOLD,
  RULE_TYPE_SUM_ABOVE_THRESHOLD,
  RULE_TYPE_NO_ACTIVITY_FOR_DURATION,
  DEVICE_ALERT_SEVERITY_SCORE
} = require("./alertConstants");

class AlertsEngine {
  /**
   * Creates a new Alerts engine instance
   */
  constructor() {
    this.alertStore = new AlertStore(alertScenarioEvents.triggerScenarioEvent);
  }

  /**
   * Handles device values and evaluates configured alert rules.
   * @param {Object} data
   */
  deviceValuesHandle(data) {
    try {
      if (appConfig.CONF_alertsActive !== true || !data || !data.values) { // Skip all processing when Alerts are disabled or payload is incomplete
        return;
      }

      Object.entries(data.values).forEach(([property, valueData]) => { // Iterate over each device property and its corresponding value data
        this.configuredRulesEvaluate(data, property, valueData); // Evaluate the alert rules configured for this device property and its value data
      });
    }
    catch (error) {
      common.conLog("Alerts: Error while processing device values: " + error.message, "red");
    }
  }

  /**
   * Handles device online and offline status updates.
   * @param {Object} data
   */
  deviceStatusHandle(data) {
    try {
      if (appConfig.CONF_alertsActive !== true || !data || !data.uuid || !data.bridge || !data.status) { // Device status alerts require device identity and a status value
        return;
      }

      const device    = deviceLookup.deviceGet(data.uuid, data.bridge);
      const deviceID  = device?.deviceID || null;

      if (data.status === "offline") { // "offline" opens or updates a connectivity risk alert
        const alert = this.alertStore.alertOpenUpdate({
          ruleID:         0,
          type:           "device_connectivity_risk",
          score:          DEVICE_ALERT_SEVERITY_SCORE,
          title:          alertTexts.translate("alertTitleDeviceOffline"),
          summary:        alertTexts.connectivitySummaryBuild(device),
          explanation:    alertTexts.translate("alertExplanationDeviceOffline"),
          recommendation: alertTexts.translate("alertRecommendationDeviceOffline"),
          deviceID:       deviceID,
          property:       "status",
          individualID:   Number(device?.individualID) || 0,
          roomID:         Number(device?.roomID) || 0,
          source:         "alerts"
        });

        this.alertStore.signalInsert(alert.alertID, {
          deviceID:       deviceID,
          property:       "status",
          value:          "offline",
          valueAsNumeric: 0,
          weight:         DEVICE_ALERT_SEVERITY_SCORE
        });
        return;
      }

      if (data.status === "online") { // "online" resolves open connectivity risks for the same device
        this.alertStore.alertsOpenResolve({ type: "device_connectivity_risk", deviceID: deviceID });
      }
    }
    catch (error) {
      common.conLog("Alerts: Error while processing device status: " + error.message, "red");
    }
  }

  /**
   * Handles device alerts emitted by hardware bridges.
   * @param {Object} data - Bridge alert payload with uuid, bridge, type, and type-specific values.
   */
  deviceBridgeAlertHandle(data) {
    try {
      if (appConfig.CONF_alertsActive !== true || !data || !data.uuid || !data.bridge) {
        return;
      }

      const device = deviceLookup.deviceGet(data.uuid, data.bridge);
      if (!device) {
        common.conLog("Alerts: Bridge alert received for an unregistered device " + data.uuid, "yel");
        return;
      }

      if (data.type === "unresponsive") {
        this.deviceStatusHandle({ uuid: data.uuid, bridge: data.bridge, status: "offline" });
        return;
      }

      if (data.type !== "low_battery") {
        common.conLog("Alerts: Unsupported bridge alert type " + data.type, "yel");
        return;
      }

      const batteryLevel = Number(data.value);
      const threshold    = Number(data.threshold);
      if (!Number.isFinite(batteryLevel) || !Number.isFinite(threshold)) {
        common.conLog("Alerts: Invalid low-battery alert payload for device " + data.uuid, "yel");
        return;
      }

      const alert = this.alertStore.alertOpenUpdate({
        ruleID:         0,
        type:           "device_low_battery",
        score:          DEVICE_ALERT_SEVERITY_SCORE,
        title:          alertTexts.translate("alertTitleLowBattery"),
        summary:        alertTexts.translate("alertSummaryLowBattery", alertTexts.deviceNameGet(device), batteryLevel, threshold),
        explanation:    null,
        recommendation: alertTexts.translate("alertRecommendationLowBattery"),
        deviceID:       device.deviceID,
        property:       "battery",
        individualID:   Number(device.individualID) || 0,
        roomID:         Number(device.roomID) || 0,
        source:         "bridge"
      });

      this.alertStore.signalInsert(alert.alertID, {
        deviceID:       device.deviceID,
        property:       "battery",
        value:          String(data.value),
        valueAsNumeric: batteryLevel,
        weight:         DEVICE_ALERT_SEVERITY_SCORE
      });
    }
    catch (error) {
      common.conLog("Alerts: Error while processing bridge alert: " + error.message, "red");
    }
  }

  /**
   * Evaluates all inactivity rules. This method is intended to be called by a
   * scheduler because no new event is received while a device remains inactive.
   * @param {number} [currentTimestamp=Date.now()]
   * @returns {void}
   */
  inactivityRulesEvaluate(currentTimestamp = Date.now()) {
    inactivityRules.inactivityRulesEvaluate(this.alertStore, currentTimestamp);
  }

  /**
   * Evaluates configured alert rules for one incoming value.
   * @param {Object} data
   * @param {string} property
   * @param {Object} valueData
   */
  configuredRulesEvaluate(data, property, valueData) {
    const rules = ruleLoader.matchingRulesGet(property);

    rules.forEach((rule) => {
      const context = ruleLoader.ruleContextBuild(rule, data.uuid, data.bridge);

      if (!context) {
        return;
      }

      switch (rule.type) {
        case RULE_TYPE_ANOMALY_DETECTION:
          anomalyRules.anomalyRuleEvaluate(this.alertStore, rule, property, valueData, context);
          break;

        case RULE_TYPE_SUM_BELOW_THRESHOLD:
          sumRules.sumRuleEvaluate(this.alertStore, rule, property, valueData, context, "below");
          break;

        case RULE_TYPE_SUM_ABOVE_THRESHOLD:
          sumRules.sumRuleEvaluate(this.alertStore, rule, property, valueData, context, "above");
          break;

        case RULE_TYPE_NO_ACTIVITY_FOR_DURATION:
          // Absence needs the clock-driven evaluation below, not the incoming value event.
          break;
      }
    });
  }

  /**
   * Creates an alert for a scenario notification action.
   * @param {Object} scenario
   * @param {Object} action
   */
  scenarioAlertCreate(scenario, action) {
    return this.alertStore.scenarioAlertCreate(scenario, action);
  }
}

module.exports = AlertsEngine;
