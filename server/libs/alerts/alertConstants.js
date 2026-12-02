/**
 * =============================================================================================
 * Alert Constants
 * ===============
 * Rule types and tuning values shared by the alert engine and its rule modules.
 *
 * Example: RULE_TYPE_SUM_ABOVE_THRESHOLD is the aggregationType stored for rules
 * that alert when the sum of recent values exceeds a threshold.
 */

const appConfig = require("../../../config");

module.exports = {
  RULE_TYPE_ANOMALY_DETECTION:        "AnomalyDetection", // Rule type for detecting anomalies based on statistical deviations
  RULE_TYPE_SUM_BELOW_THRESHOLD:      "SumBelowThreshold", // Rule type for triggering alerts when the sum of values falls below a specified threshold
  RULE_TYPE_SUM_ABOVE_THRESHOLD:      "SumAboveThreshold", // Rule type for triggering alerts when the sum of values exceeds a specified threshold
  RULE_TYPE_NO_ACTIVITY_FOR_DURATION: "NoActivityForDuration", // Rule type for triggering alerts when no activity is detected for a specified duration
  INACTIVE_SENSOR_VALUES:             new Set(["", "0", "false", "off", "no", "inactive", "undetected", "closed", "idle"]), // values treated as "no activity" by truthy/falsy inactivity rules
  DEVICE_ALERT_SEVERITY_SCORE:        appConfig.CONF_alertsSeverityScore, // fixed severity for device-reported alerts (offline/low battery), which have no rule threshold to derive a score from
  MAD_TO_STDDEV_SCALE_FACTOR:         appConfig.CONF_alertsMadToStdDevScaleFactor, // scales median absolute deviation to be comparable to a standard deviation, assuming a normal distribution
  MAX_NORMALIZED_DEVIATION:           appConfig.CONF_alertsMaxNormalizedDeviation // deviation (in "standard deviations") considered maximally severe; caps/normalizes the anomaly score
};
