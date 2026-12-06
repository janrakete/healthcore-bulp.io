/**
 * =============================================================================================
 * Alert Rule Active Time Window
 * =============================
 * Validates and applies the optional daily time window of an inactivity rule.
 *
 * Example: a window { start: "22:00", end: "06:00" } spans midnight, so 23:30
 * and 05:00 are inside the window while 12:00 is not.
 */

const { RULE_TYPE_NO_ACTIVITY_FOR_DURATION } = require("../alertConstants");

/**
 * Returns a validated optional daily time window configured on a rule.
 * @param {Object} rule
 * @returns {{start:string,end:string}|null}
 */
function activeTimeWindowGet(rule) {
  if (rule.type !== RULE_TYPE_NO_ACTIVITY_FOR_DURATION) {
    return null;
  }

  const start       = rule.activeFrom;
  const end         = rule.activeUntil;
  const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;

  return timePattern.test(start) && timePattern.test(end) ? { start, end } : null;
}

/**
 * Checks whether a timestamp falls in a configured daily time window.
 * @param {number} timestamp
 * @param {{start:string,end:string}} activeTimeWindow
 * @returns {boolean}
 */
function timestampIsInActiveTimeWindow(timestamp, activeTimeWindow) {
  const date = new Date(timestamp);
  const time = String(date.getHours()).padStart(2, "0") + ":" + String(date.getMinutes()).padStart(2, "0");

  if (activeTimeWindow.start <= activeTimeWindow.end) {
    return time >= activeTimeWindow.start && time <= activeTimeWindow.end;
  }

  return time >= activeTimeWindow.start || time <= activeTimeWindow.end;
}

/**
 * Builds a SQLite predicate for a daily time window, including windows across midnight.
 * @param {{start:string,end:string}} activeTimeWindow
 * @returns {string}
 */
function activeTimeWindowSqlBuild(activeTimeWindow) {
  const timeColumn = "strftime('%H:%M', dateTimeAsNumeric / 1000, 'unixepoch', 'localtime')";

  if (activeTimeWindow.start <= activeTimeWindow.end) {
    return timeColumn + " >= ? AND " + timeColumn + " <= ?";
  }

  return "(" + timeColumn + " >= ? OR " + timeColumn + " <= ?)";
}

module.exports = { activeTimeWindowGet, timestampIsInActiveTimeWindow, activeTimeWindowSqlBuild };
