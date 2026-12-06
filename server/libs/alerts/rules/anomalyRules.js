/**
 * =============================================================================================
 * Alert Anomaly Rules
 * ===================
 * Evaluates AnomalyDetection rules by comparing the newest numeric reading with
 * the recent history of the same device property.
 *
 * Example: a heart rate reading far above the median of the last readings
 * produces a deviation score near 1 and opens an anomaly alert.
 */

const appConfig = require("../../../../config");

const { RULE_TYPE_ANOMALY_DETECTION, MAD_TO_STDDEV_SCALE_FACTOR, MAX_NORMALIZED_DEVIATION } = require("../alertConstants");
const alertTexts = require("../alertTexts");

/**
 * Checks whether a device value payload contains a valid numeric value.
 * @param {Object} valueData
 * @returns {boolean}
 */
function numericReadingIsValid(valueData) {
  if (!valueData) {
    return false;
  }

  const numericValue = Number(valueData.valueAsNumeric);

  if (!Number.isFinite(numericValue)) {
    return false;
  }

  return true;
}

/**
 * Calculates the median (middle value) for a list of numeric values.
 * @param {number[]} values
 * @returns {number}
 */
function valuesMedian(values) {
  if (!values || values.length === 0) {
    return 0;
  }

  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);

  if (sorted.length % 2 === 0) {
    return (sorted[middle - 1] + sorted[middle]) / 2;
  }

  return sorted[middle];
}

/**
 * Calculates a normalized deviation score for a numeric property.
 * @param {number} deviceID - Numeric FK to devices table
 * @param {string} property
 * @returns {Object|null}
 */
function deviationScoreGet(deviceID, property) {
  const history = database.prepare( // Load recent history in descending order; newest reading is at index 0
    "SELECT valueAsNumeric FROM mqtt_devices_values WHERE deviceID = ? AND property = ? ORDER BY dateTimeAsNumeric DESC LIMIT ?"
  ).all(deviceID, property, appConfig.CONF_alertsHistorySize);

  if (!history || history.length < appConfig.CONF_alertsMinHistoryEntries) {
    return null;
  }

  const values = history.map((entry) => Number(entry.valueAsNumeric)).filter((entry) => Number.isFinite(entry));

  if (values.length < appConfig.CONF_alertsMinHistoryEntries) {
    return null;
  }

  const latest      = values[0];
  const baseline    = values.slice(1);
  const median      = valuesMedian(baseline);
  const deviations  = baseline.map((entry) => Math.abs(entry - median));
  const mad         = valuesMedian(deviations);

  let normalizedDeviation;

  if (mad > 0) { // Robust variant: median absolute deviation scaled to approximately standard deviation
    normalizedDeviation = Math.abs(latest - median) / (mad * MAD_TO_STDDEV_SCALE_FACTOR);
  }
  else { // Fallback for perfectly flat baseline where MAD is zero
    const mean      = baseline.reduce((sum, entry) => sum + entry, 0) / baseline.length;
    const variance  = baseline.reduce((sum, entry) => sum + Math.pow(entry - mean, 2), 0) / baseline.length;
    const stdDev    = Math.sqrt(variance);

    if (stdDev === 0) {
      normalizedDeviation = (latest !== median) ? MAX_NORMALIZED_DEVIATION : 0;
    }
    else {
      normalizedDeviation = Math.abs(latest - mean) / stdDev;
    }
  }

  return {
    score:                Math.max(0, Math.min(1, normalizedDeviation / MAX_NORMALIZED_DEVIATION)),
    latest:               latest,
    median:               median,
    normalizedDeviation:  normalizedDeviation
  };
}

/**
 * Evaluates an anomaly detection rule for one incoming value.
 * @param {AlertStore} alertStore
 * @param {Object} rule
 * @param {string} property
 * @param {Object} valueData
 * @param {Object} context
 */
function anomalyRuleEvaluate(alertStore, rule, property, valueData, context) {
  if (!numericReadingIsValid(valueData)) {
    return;
  }

  const deviation = deviationScoreGet(context.deviceID, property);
  if (!deviation) {
    return;
  }

  const threshold = rule.anomalyScoreThreshold || appConfig.CONF_alertsAnomalyThreshold;

  if (deviation.score < threshold) {
    alertStore.alertsOpenResolve({ ruleID: rule.ruleID, type: RULE_TYPE_ANOMALY_DETECTION, deviceID: context.deviceID, property: property });
    return;
  }

  const alert = alertStore.alertOpenUpdate({
    ruleID:           rule.ruleID,
    type:             RULE_TYPE_ANOMALY_DETECTION,
    score:            deviation.score,
    title:            alertTexts.ruleTitleBuild(rule, context.device),
    summary:          alertTexts.numericSummaryBuild(context.device, property, valueData.value),
    explanation:      alertTexts.numericExplanationBuild(property, valueData.value, deviation),
    recommendation:   rule.recommendation || alertTexts.translate("alertRecommendationAnomaly"),
    deviceID:         context.deviceID,
    property:         property,
    individualID:     context.individualID,
    roomID:           context.roomID,
    source:           "alerts_rule"
  });

  alertStore.signalInsert(alert.alertID, {
    deviceID:       context.deviceID,
    property:       property,
    value:          String(valueData.value),
    valueAsNumeric: valueData.valueAsNumeric,
    weight:         deviation.score
  });
}

module.exports = { anomalyRuleEvaluate };
