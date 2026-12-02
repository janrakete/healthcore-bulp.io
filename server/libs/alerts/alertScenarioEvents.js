/**
 * =============================================================================================
 * Alert Scenario Events
 * =====================
 * Forwards alert changes to the Scenario Engine as normalized events.
 *
 * Example: triggerScenarioEvent("alert_opened", alert) lets scenarios with an
 * alert_opened trigger react, unless the alert was created by a scenario itself.
 */

/**
 * Builds normalized event payload data for Scenario Engine evaluation.
 * @param {Object} alert
 * @returns {Object}
 */
function buildScenarioEventData(alert) {
  const ruleID        = Number(alert.ruleID) || 0;
  const score         = Number(alert.score) || 0;
  const individualID  = Number(alert.individualID) || 0;
  const roomID        = Number(alert.roomID) || 0;

  let uuid   = "";
  let bridge = "";
  if (alert.deviceID) {
    const device = database.prepare("SELECT uuid, bridge FROM devices WHERE deviceID = ? LIMIT 1").get(alert.deviceID);
    if (device) {
      uuid   = device.uuid;
      bridge = device.bridge;
    }
  }

  return {
    alertID:     alert.alertID,
    ruleID:      ruleID,
    alertType:   alert.type,
    score:       score,
    status:      alert.status,
    deviceID:    alert.deviceID || null,
    uuid:        uuid,
    bridge:      bridge,
    property:    alert.property || "",
    individualID: individualID,
    roomID:      roomID
  };
}

/**
 * Forwards an alert event to the Scenario Engine.
 * Guards against infinite loops: scenario-sourced alerts do not re-trigger scenario events.
 * @param {string} eventType
 * @param {Object} alert
 * @returns {void}
 */
function triggerScenarioEvent(eventType, alert) {
  if ((global.scenarioEngine === undefined) || (alert === undefined) || (alert === null)) {
    return;
  }

  if (alert.source === "scenario") { // Prevent infinite loop: scenario action → alert → alert_opened → same scenario action
    return;
  }

  global.scenarioEngine.handleEvent(eventType, buildScenarioEventData(alert));
}

module.exports = { triggerScenarioEvent, buildScenarioEventData };
