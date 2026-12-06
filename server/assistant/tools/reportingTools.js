/**
 * =============================================================================================
 * Assistant Reporting Tools
 * =========================
 * Builds a bounded, deterministic fact set for an individual and a requested period.
 *
 * Example: individualFactsGet({ individualID: 7, startDateTime, endDateTime })
 * returns report facts for that person, or null if the person does not exist.
 */

const { isWithinMaximumRange } = require("./periodRange");

/**
 * Retrieves deterministic report facts for an individual within a specified date range.
 * @param {Object} params
 * @param {number} params.individualID - The ID of the individual.
 * @param {string} params.startDateTime - The start of the date range.
 * @param {string} params.endDateTime - The end of the date range.
 * @returns {Object|null} The report facts, or null if the individual does not exist.
 */
function individualFactsGet({ individualID, startDateTime, endDateTime }) {
  if (!Number.isInteger(individualID) || individualID <= 0) {
    throw new Error("individualID must be a positive integer.");
  }

  if (!global.reportService || typeof global.reportService.resolveRange !== "function" ||
      typeof global.reportService.buildFactsForIndividual !== "function") {
    throw new Error("Report Service is not initialized.");
  }

  const individual = database.prepare("SELECT individualID, firstname, lastname, roomID FROM individuals WHERE individualID = ? LIMIT 1").get(individualID); // Fetch the individual with the specified individualID

  if (!individual) { // Return null if the individual with the specified individualID does not exist
    return null;
  }

  const range = global.reportService.resolveRange(startDateTime, endDateTime); // Resolve the requested date range into a bounded range with start and end Unix timestamps
  if (!isWithinMaximumRange(range.startUnix, range.endUnix)) {
    throw new Error("The requested period cannot exceed 31 days.");
  }

  const facts = global.reportService.buildFactsForIndividual(
    individual,
    global.reportService.toDateString(range.startUnix),
    range,
    { alertsInRange: true }
  );

  return {
    reportDate:             facts.reportDate,
    windowStart:            facts.windowStart,
    windowEnd:              facts.windowEnd,
    totalReadings:          facts.totalReadings,
    firstActivity:          facts.firstActivity,
    lastActivity:           facts.lastActivity,
    numericPropertyStats:   facts.numericPropertyStats,
    propertyDailySummaries: facts.propertyDailySummaries,
    propertySpikeFindings:  facts.propertySpikeFindings,
    inactivityFindings:     facts.inactivityFindings,
    alerts:                 facts.alerts
  };
}

module.exports = { individualFactsGet };
