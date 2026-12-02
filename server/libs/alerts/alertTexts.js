/**
 * =============================================================================================
 * Alert Texts
 * ===========
 * Builds translated titles, summaries, and explanations for alerts using i18n.json
 * and the configured language.
 *
 * Example: translate("alertSummaryDeviceOffline", "Kitchen sensor") returns the
 * offline summary in the configured language.
 */

const appConfig    = require("../../../config");
const translations = require("../../../i18n.json");

const { RULE_TYPE_SUM_BELOW_THRESHOLD, RULE_TYPE_SUM_ABOVE_THRESHOLD } = require("./alertConstants");

/**
 * Returns a translated string from i18n.json for the configured language.
 * Supports placeholder replacement: {0}, {1}, {2}, etc.
 * @param {string} key
 * @param  {...any} args
 * @returns {string}
 */
function translate(key, ...args) {
  const lang  = appConfig.CONF_language;
  const entry = translations[key];
  let text    = key;

  if (entry && entry[lang]) {
    text = entry[lang];
  }
  else if (entry && entry.en) {
    text = entry.en;
  }

  args.forEach((arg, index) => { // Replace placeholders with corresponding arguments
    text = text.replace("{" + index + "}", arg);
  });

  return text;
}

/**
 * Returns a translated label for a property name using i18n.json.
 * @param {string} property
 * @returns {string}
 */
function propertyTranslate(property) {
  const lang = appConfig.CONF_language;
  const key  = translations[property];

  if (key && key[lang]) {
    return key[lang];
  }
  else {
    return property;
  }
}

/**
 * Returns a readable device name.
 * @param {Object|null} device
 * @returns {string}
 */
function deviceNameGet(device) {
  if ((device !== null) && (device !== undefined)) {
    if ((device.name !== undefined) && (device.name !== "")) {
      return device.name;
    }

    if ((device.productName !== undefined) && (device.productName !== "")) {
      return device.productName;
    }
  }

  return translate("alertDeviceFallback");
}

/**
 * Builds the display title for a rule-based alert.
 * @param {Object} rule
 * @param {Object|null} device
 * @returns {string}
 */
function ruleTitleBuild(rule, device) {
  if ((rule.title !== undefined) && (String(rule.title).trim() !== "")) {
    return String(rule.title).trim();
  }
  else {
    return translate("alertTitleFallback", deviceNameGet(device));
  }
}

/**
 * Builds a context label for summaries (individual full name or device name).
 * @param {Object} context
 * @returns {string}
 */
function ruleContextLabelBuild(context) {
  if (context.scopeLabel) {
    return context.scopeLabel;
  }

  if (Number(context.individualID) > 0) {
    const individual = database.prepare("SELECT firstname, lastname FROM individuals WHERE individualID = ? LIMIT 1").get(context.individualID);

    if (individual) {
      return individual.firstname + " " + individual.lastname;
    }
  }
  return deviceNameGet(context.device);
}

/**
 * Builds a short summary for a rule-based alert.
 * @param {Object} rule
 * @param {Object} aggregation
 * @param {Object} context
 * @returns {string}
 */
function ruleSummaryBuild(rule, aggregation, context) {
  const label = ruleContextLabelBuild(context);

  if (rule.type === RULE_TYPE_SUM_BELOW_THRESHOLD) {
    return translate("alertSummarySumBelow", label, propertyTranslate(rule.property), aggregation.aggregationWindowHours, aggregation.total, rule.minimumSum);
  }
  else if (rule.type === RULE_TYPE_SUM_ABOVE_THRESHOLD) {
    return translate("alertSummarySumAbove", label, propertyTranslate(rule.property), aggregation.aggregationWindowHours, aggregation.total, rule.maximumSum);
  }
  else {
    return translate("alertSummaryRuleMatched", label);
  }
}

/**
 * Builds the technical explanation for a rule-based alert.
 * @param {Object} rule
 * @param {Object} aggregation
 * @returns {string}
 */
function ruleExplanationBuild(rule, aggregation) {
  if (rule.type === RULE_TYPE_SUM_BELOW_THRESHOLD) {
    return translate("alertExplanationSumBelow", propertyTranslate(rule.property), aggregation.readings, aggregation.total, aggregation.aggregationWindowHours);
  }
  else if (rule.type === RULE_TYPE_SUM_ABOVE_THRESHOLD) {
    return translate("alertExplanationSumAbove", propertyTranslate(rule.property), aggregation.readings, aggregation.total, aggregation.aggregationWindowHours);
  }
  else {
    return translate("alertExplanationRuleActive");
  }
}

/**
 * Builds a user-facing summary for an inactivity alert.
 * @param {Object} rule
 * @param {Object} context
 * @param {Object} lastActiveReading
 * @param {number} inactivityMilliseconds
 * @returns {string}
 */
function inactivitySummaryBuild(rule, context, lastActiveReading, inactivityMilliseconds) {
  const inactiveMinutes   = Math.floor(inactivityMilliseconds / 60000);
  const lastActiveAt      = new Date(lastActiveReading.dateTimeAsNumeric).toLocaleString(appConfig.CONF_language || "en");
  return translate("alertSummaryNoActivity", ruleContextLabelBuild(context), propertyTranslate(rule.property), inactiveMinutes, lastActiveAt);
}

/**
 * Builds a technical explanation for an inactivity alert.
 * @param {Object} rule
 * @param {Object} lastActiveReading
 * @param {number} inactivityMilliseconds
 * @returns {string}
 */
function inactivityExplanationBuild(rule, lastActiveReading, inactivityMilliseconds) {
  const configuredMinutes = rule.inactivityMinutes;
  const inactiveMinutes   = Math.floor(inactivityMilliseconds / 60000);
  return translate("alertExplanationNoActivity", propertyTranslate(rule.property), rule.operator, inactiveMinutes, configuredMinutes);
}

/**
 * Builds summary text for numeric anomaly alerts.
 * @param {Object|null} device
 * @param {string} property
 * @param {string|number} value
 * @returns {string}
 */
function numericSummaryBuild(device, property, value) {
  const deviceName = deviceNameGet(device);
  return translate("alertSummaryAnomaly", deviceName, propertyTranslate(property), value);
}

/**
 * Builds explanation text for numeric anomaly alerts.
 * @param {string} property
 * @param {string|number} value
 * @param {Object} deviation
 * @returns {string}
 */
function numericExplanationBuild(property, value, deviation) {
  return translate("alertExplanationAnomaly", propertyTranslate(property), value, deviation.median, deviation.normalizedDeviation.toFixed(2));
}

/**
 * Builds summary text for connectivity alerts.
 * @param {Object|null} device
 * @returns {string}
 */
function connectivitySummaryBuild(device) {
  const deviceName = deviceNameGet(device);
  return translate("alertSummaryDeviceOffline", deviceName);
}

module.exports = {
  translate,
  propertyTranslate,
  deviceNameGet,
  ruleTitleBuild,
  ruleContextLabelBuild,
  ruleSummaryBuild,
  ruleExplanationBuild,
  inactivitySummaryBuild,
  inactivityExplanationBuild,
  numericSummaryBuild,
  numericExplanationBuild,
  connectivitySummaryBuild
};
