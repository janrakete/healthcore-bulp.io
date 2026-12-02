/**
 * =============================================================================================
 * Assistant Alert Tools
 * =====================
 * Provides narrowly scoped, read-only alert data to assistant agents.
 *
 * Example: alertGet({ alertID: 42 }) returns alert 42 with its device, room,
 * and supporting signal details, or null when the alert does not exist.
 */

function alertGet({ alertID }) {
  if (!Number.isInteger(alertID) || alertID <= 0) {
    throw new Error("alertID must be a positive integer.");
  }

  const alert = database.prepare(`
    SELECT a.alertID, a.type, a.status, a.score, a.title, a.summary, a.explanation,
      a.recommendation, a.property, a.dateTimeAdded, a.dateTimeUpdated, a.dateTimeResolved,
      d.name AS deviceName, d.productName, r.name AS roomName
    FROM alerts AS a
    LEFT JOIN devices AS d ON d.deviceID = a.deviceID
    LEFT JOIN rooms AS r ON r.roomID = a.roomID
    WHERE a.alertID = ?
    LIMIT 1
  `).get(alertID); // Fetch the alert with the specified alertID. 

  if (!alert) {
    return null;
  }

  const signals = database.prepare(`
    SELECT s.property, s.value, s.valueAsNumeric, s.weight, s.dateTimeObserved,
      d.name AS deviceName, d.productName
    FROM alert_signals AS s
    LEFT JOIN devices AS d ON d.deviceID = s.deviceID
    WHERE s.alertID = ?
    ORDER BY s.dateTimeObserved ASC, s.signalID ASC
  `).all(alertID); // Fetch all signals associated with the specified alertID

  return { ...alert, signals };
}

module.exports = { alertGet };
