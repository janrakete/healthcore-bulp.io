/**
 * =============================================================================================
 * Alert Sum Rules
 * ===============
 * Evaluates SumBelowThreshold and SumAboveThreshold rules over the readings of
 * a recent time window and opens, updates, or resolves the matching alert.
 *
 * Example: a SumAboveThreshold rule with maximumSum 100 opens an alert once the
 * readings of its window add up to more than 100.
 */

const { activeTimeWindowGet, activeTimeWindowSqlBuild }   = require("./activeTimeWindow");
const alertTexts                                          = require("../alertTexts");

/**
 * Aggregates history for a configured rule.
 * @param {Object} rule
 * @param {Object} context
 * @param {string} property
 * @returns {Object|null}
 */
function recentValuesSum(rule, context, property) {
  const aggregationWindowHours  = rule.windowHours;
  const thresholdTimestamp      = Date.now() - (aggregationWindowHours * 60 * 60 * 1000);
  const activeTimeWindow        = activeTimeWindowGet(rule);
  const conditions              = ["deviceID = ?", "property = ?", "dateTimeAsNumeric >= ?"];
  const parameters              = [context.deviceID, property, thresholdTimestamp];

  if (activeTimeWindow) {
    conditions.push("valueAsNumeric > 0");
    conditions.push(activeTimeWindowSqlBuild(activeTimeWindow));
    parameters.push(activeTimeWindow.start, activeTimeWindow.end);
  }

  const result = database.prepare(
    "SELECT COUNT(*) AS readings, COALESCE(SUM(valueAsNumeric), 0) AS total FROM mqtt_devices_values WHERE " + conditions.join(" AND ")
  ).get(...parameters);

  if (!result) {
    return null;
  }

  return {
    readings:               Number(result.readings) || 0,
    total:                  Number(result.total) || 0,
    aggregationWindowHours: aggregationWindowHours,
    activeTimeWindow:       activeTimeWindow
  };
}

/**
 * Evaluates whether a rule threshold is currently reached.
 * @param {Object} rule
 * @param {Object} aggregation
 * @param {string} comparison
 * @returns {boolean}
 */
function sumThresholdIsReached(rule, aggregation, comparison) {
  if (comparison === "below") {
    return aggregation.total < rule.minimumSum;
  }

  if (comparison === "above") {
    return aggregation.total > rule.maximumSum;
  }

  return false;
}

/**
 * Calculates a normalized score (0..1) for a triggered sum rule.
 * @param {Object} rule
 * @param {Object} aggregation
 * @param {string} comparison
 * @returns {number}
 */
function sumSeverityCalculate(rule, aggregation, comparison) {
  const threshold = comparison === "below" ? rule.minimumSum : rule.maximumSum;

  if (threshold <= 0) {
    return 0;
  }

  const difference = comparison === "below"
    ? threshold - aggregation.total
    : aggregation.total - threshold;

  return Math.max(0, Math.min(1, difference / threshold));
}

/**
 * Evaluates either threshold-based sum rule.
 * @param {AlertStore} alertStore
 * @param {Object} rule
 * @param {string} property
 * @param {Object} valueData
 * @param {Object} context
 * @param {string} comparison
 */
function sumRuleEvaluate(alertStore, rule, property, valueData, context, comparison) {
  const aggregation     = recentValuesSum(rule, context, property);
  const minimumReadings = rule.minimumReadings;

  if (!aggregation || aggregation.readings < minimumReadings) {
    return;
  }

  if (!sumThresholdIsReached(rule, aggregation, comparison)) {
    alertStore.alertsOpenResolve({ ruleID: rule.ruleID, deviceID: context.deviceID, property });
    return;
  }

  const alert = alertStore.alertOpenUpdate({
    ruleID:         rule.ruleID,
    type:           rule.type,
    score:          sumSeverityCalculate(rule, aggregation, comparison),
    title:          alertTexts.ruleTitleBuild(rule, context.device),
    summary:        alertTexts.ruleSummaryBuild(rule, aggregation, context),
    explanation:    alertTexts.ruleExplanationBuild(rule, aggregation),
    recommendation: rule.recommendation || alertTexts.translate("alertRecommendationDefault"),
    deviceID:       context.deviceID,
    property,
    individualID:   context.individualID,
    roomID:         context.roomID,
    source:         "alerts_rule"
  });

  alertStore.signalInsert(alert.alertID, {
    deviceID:       context.deviceID,
    property,
    value:          String(valueData.value ?? valueData.valueAsNumeric ?? ""),
    valueAsNumeric: valueData.valueAsNumeric ?? null,
    weight:         aggregation.total
  });
}

module.exports = { sumRuleEvaluate };
