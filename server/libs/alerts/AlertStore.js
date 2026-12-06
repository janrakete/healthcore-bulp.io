/**
 * Persists alerts and their supporting signals, resolves alerts by filter, and
 * forwards changes to the scenario engine.
 *
 * Example: alertOpenUpdate(payload) creates a new open alert and emits
 * "alert_opened", or updates a matching open alert and emits "alert_updated"
 * when its displayed details change.
 */

const appConfig = require("../../../config");

class AlertStore {
  constructor(triggerScenarioEvent) {
    this.triggerScenarioEvent = triggerScenarioEvent;
}

  /**
   * Resolves all currently open alerts matching the provided filters.
   * @param {Object} filters
   * @returns {void}
   */
  alertsOpenResolve(filters) {
    const conditions = ["status IN ('open', 'acknowledged')"]; // Start with open/acknowledged entries and narrow down via provided filters
    const params = [];

    if (filters.ruleID !== undefined) {
      conditions.push("ruleID = ?");
      params.push(filters.ruleID);
    }

    if (filters.type !== undefined) {
      conditions.push("type = ?");
      params.push(filters.type);
    }

    if (filters.deviceID !== undefined) {
      conditions.push("deviceID = ?");
      params.push(filters.deviceID);
    }

    if (filters.property !== undefined) {
      conditions.push("property = ?");
      params.push(filters.property);
    }

    const where = conditions.join(" AND ");

    const alerts = database.prepare("SELECT * FROM alerts WHERE " + where + " ORDER BY alertID DESC").all(...params);

    if (alerts.length === 0) {
      return;
    }

    database.prepare("UPDATE alerts SET status = 'resolved', dateTimeResolved = datetime('now', 'localtime'), dateTimeUpdated = datetime('now', 'localtime') WHERE " + where).run(...params);

    alerts.forEach((alert) => {
      const resolvedAlert = database.prepare("SELECT * FROM alerts WHERE alertID = ?").get(alert.alertID);
      this.triggerScenarioEvent("alert_resolved", resolvedAlert);
    });
  }

  /**
   * Creates or updates an open alert. Returns the persisted alert row.
   * @param {Object} payload
   * @returns {Object}
   */
  alertOpenUpdate(payload) {
    const existing = database.prepare(
      "SELECT * FROM alerts WHERE ifnull(ruleID, 0) = ifnull(?, 0) AND type = ? AND ifnull(deviceID, 0) = ifnull(?, 0) AND ifnull(property, '') = ifnull(?, '') AND ifnull(scenarioID, 0) = ifnull(?, 0) AND status IN ('open', 'acknowledged') ORDER BY alertID DESC LIMIT 1"
    ).get(payload.ruleID || 0, payload.type, payload.deviceID || 0, payload.property || "", payload.scenarioID || 0);

    let alertID;
    let eventType = "";

    if (existing) {
      const hasScoreChanged           = Number(existing.score) !== Number(payload.score);
      const hasTitleChanged           = existing.title !== payload.title;
      const hasSummaryChanged         = existing.summary !== payload.summary;
      const hasExplanationChanged     = existing.explanation !== payload.explanation;
      const hasRecommendationChanged  = existing.recommendation !== payload.recommendation;
      const hasIndividualChanged      = Number(existing.individualID) !== Number(payload.individualID || 0);
      const hasRoomChanged            = Number(existing.roomID) !== Number(payload.roomID || 0);

      const hasChanged = hasScoreChanged || hasTitleChanged || hasSummaryChanged || hasExplanationChanged || hasRecommendationChanged || hasIndividualChanged || hasRoomChanged;

      database.prepare(
        "UPDATE alerts SET ruleID = ?, score = ?, title = ?, summary = ?, explanation = ?, recommendation = ?, individualID = ?, roomID = ?, source = ?, dateTimeUpdated = datetime('now', 'localtime') WHERE alertID = ?"
      ).run(
        payload.ruleID || 0,
        payload.score,
        payload.title,
        payload.summary,
        payload.explanation,
        payload.recommendation,
        payload.individualID || 0,
        payload.roomID || 0,
        payload.source,
        existing.alertID
      );

      alertID   = existing.alertID;
      eventType = hasChanged ? "alert_updated" : "";
    }
    else {
      const result = database.prepare(
        "INSERT INTO alerts (ruleID, scenarioID, type, status, score, title, summary, explanation, recommendation, icon, deviceID, property, individualID, roomID, source, dateTimeAdded, dateTimeUpdated) VALUES (?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'), datetime('now', 'localtime'))"
      ).run(
        payload.ruleID || 0,
        payload.scenarioID || 0,
        payload.type,
        payload.score,
        payload.title,
        payload.summary,
        payload.explanation || null,
        payload.recommendation || null,
        payload.icon || null,
        payload.deviceID || null,
        payload.property || null,
        payload.individualID || 0,
        payload.roomID || 0,
        payload.source || "alerts"
      );

      alertID   = result.lastInsertRowid;
      eventType = "alert_opened";
    }

    const alert = database.prepare("SELECT * FROM alerts WHERE alertID = ?").get(alertID);

    if (eventType !== "") {
      this.triggerScenarioEvent(eventType, alert);
    }

    return alert;
  }

  /**
   * Creates an alert from a scenario notification/push_notification action.
   * Does NOT insert a signal and does NOT fire a scenario event (to prevent loops).
   * @param {Object} scenario
   * @param {Object} action
   * @returns {Object}
   */
  scenarioAlertCreate(scenario, action) {
    return this.alertOpenUpdate({
      ruleID:         0,
      scenarioID:     scenario.scenarioID,
      type:           "ScenarioEvent",
      source:         "scenario",
      score:          0,
      title:          action.value || scenario.name,
      summary:        action.property || scenario.description || "",
      explanation:    null,
      recommendation: null,
      icon:           scenario.icon || null,
      deviceID:       null,
      property:       null,
      individualID:   scenario.individualID || 0, // pass scenario's person/room context so the
      roomID:         scenario.roomID       || 0  // alert detail page can show "Assigned person/room"
    });
  }

  /**
   * Stores a signal row for an alert.
   * @param {number} alertID
   * @param {Object} signal
   */
  signalInsert(alertID, signal) {
    const signalDeviceID        = signal.deviceID || null;
    const signalProperty        = signal.property || null;
    const signalValue           = signal.value || null;
    const signalValueAsNumeric  = signal.valueAsNumeric ?? null;
    const signalWeight          = signal.weight ?? 1;

    database.prepare(
      "INSERT INTO alert_signals (alertID, deviceID, property, value, valueAsNumeric, weight, dateTimeObserved) VALUES (?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))"
    ).run(alertID, signalDeviceID, signalProperty, signalValue, signalValueAsNumeric, signalWeight);

    const maxSignals = appConfig.CONF_alertsMaxSignalsPerAlert; // Keep only the newest N signals per alert to prevent unbounded growth
    database.prepare(
      "DELETE FROM alert_signals WHERE alertID = ? AND signalID NOT IN (SELECT signalID FROM alert_signals WHERE alertID = ? ORDER BY signalID DESC LIMIT ?)"
    ).run(alertID, alertID, maxSignals);
  }

 }

module.exports = AlertStore;
