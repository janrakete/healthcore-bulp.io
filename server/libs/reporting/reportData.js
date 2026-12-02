/**
 * =============================================================================================
 * Report Data Access
 * ==================
 * Reads the individuals, devices, readings and alerts that report facts are built
 * from, and stores generated reports through the global `database`.
 *
 * Example: assignedDevicesGet(individual) returns the devices assigned directly
 * to the individual or via the individual's room.
 */

const appConfig = require("../../../config");

/**
 * Returns all individuals that reports are generated for
 * @returns {Array<Object>}
 */
function individualsGet() {
    return database.prepare("SELECT individualID, firstname, lastname, roomID FROM individuals ORDER BY individualID ASC").all();
}

/**
 * Returns all devices assigned to an individual, either directly or via room assignment
 * @param {Object} individual
 * @returns {Array<Object>}
 */
function assignedDevicesGet(individual) {
    return database.prepare(
        "SELECT deviceID, name, productName, roomID, properties FROM devices WHERE individualID = ? OR (roomID = ? AND COALESCE(individualID, 0) = 0) ORDER BY deviceID ASC"
    ).all(individual.individualID, individual.roomID || 0);
}

/**
 * Returns the device readings within a [start,end) range
 * @param {Array<number>} deviceIDs
 * @param {{startUnix:number,endUnix:number}} range
 * @returns {Array<Object>}
 */
function readingsGet(deviceIDs, range) {
    const placeholders = deviceIDs.map(() => "?").join(",");
    return database.prepare(`
        SELECT mdv.*, d.name AS deviceName, d.productName, d.roomID
        FROM mqtt_devices_values AS mdv
        JOIN devices AS d ON d.deviceID = mdv.deviceID
        WHERE mdv.deviceID IN (${placeholders})
            AND mdv.dateTimeAsNumeric >= ?
            AND mdv.dateTimeAsNumeric < ?
        ORDER BY mdv.dateTimeAsNumeric ASC
    `).all(...deviceIDs, range.startUnix, range.endUnix);
}

/**
 * Returns a map of roomID to room name for the given devices
 * @param {Array<Object>} devices
 * @returns {Map<number,string>}
 */
function roomNamesByIdGet(devices) {
    const roomNamesByID = new Map();
    const roomIDs = [...new Set(devices
        .map((device) => Number(device.roomID))
        .filter((roomID) => Number.isFinite(roomID) && roomID > 0))];

    if (roomIDs.length === 0) {
        return roomNamesByID;
    }

    const placeholders = roomIDs.map(() => "?").join(",");
    const rooms = database.prepare(`
        SELECT roomID, name
        FROM rooms
        WHERE roomID IN (${placeholders})
    `).all(...roomIDs);

    for (const room of rooms) {
        roomNamesByID.set(Number(room.roomID), room.name);
    }

    return roomNamesByID;
}

/**
 * Returns alerts for an individual, for LLM context.
 * @param {number} individualID
 * @param {{startUnix:number,endUnix:number}|null} [range]
 * @param {number} [roomID]
 * @returns {Array<Object>}
 */
function alertsGet(individualID, range = null, roomID = 0) {
    if (!range) {
        return database.prepare(
            `SELECT type, score, title, property, source, dateTimeAdded
            FROM alerts
            WHERE individualID = ?
                AND status IN ('open', 'acknowledged', 'resolved')
            ORDER BY score DESC, dateTimeAdded DESC`
        ).all(individualID);
    }

    return database.prepare(
        `SELECT alertID, individualID, roomID, type, status, score, title, summary, explanation,
            recommendation, property, source, dateTimeAdded, dateTimeUpdated, dateTimeResolved
        FROM alerts
        WHERE (individualID = ? OR (individualID = 0 AND roomID = ? AND roomID > 0))
            AND (CAST(strftime('%s', dateTimeAdded, 'utc') AS INTEGER) * 1000) >= ?
            AND (CAST(strftime('%s', dateTimeAdded, 'utc') AS INTEGER) * 1000) < ?
            AND status IN ('open', 'acknowledged', 'resolved', 'critical')
        ORDER BY score DESC, dateTimeAdded DESC`
    ).all(individualID, Number(roomID) || 0, range.startUnix, range.endUnix);
}

/**
 * Resolves an explicit sensor group's current display names for report facts.
 * Individual and room scopes intentionally return an empty list because their
 * device membership is dynamic and already represented by the scope type.
 * @param {number} scopeGroupID
 * @returns {Array<{deviceID:number,name:string}>}
 */
function scopeDevicesGet(scopeGroupID = 0) {
    if (Number(scopeGroupID) <= 0) {
        return [];
    }

    const rows = database.prepare(
        "SELECT deviceID FROM devices_group_members WHERE groupID = ? ORDER BY deviceID"
    ).all(Number(scopeGroupID));
    const deviceIDs = rows
        .map((row) => Number(row.deviceID))
        .filter((deviceID) => Number.isInteger(deviceID) && deviceID > 0);

    if (deviceIDs.length === 0) {
        return [];
    }

    const placeholders = deviceIDs.map(() => "?").join(",");
    const devices = database.prepare(`
        SELECT deviceID, name, productName, uuid
        FROM devices
        WHERE deviceID IN (${placeholders})
    `).all(...deviceIDs);
    const namesByID = new Map();
    for (const device of devices) {
        const name = device.name || device.productName || device.uuid;
        namesByID.set(Number(device.deviceID), name);
    }

    return deviceIDs.map((deviceID) => ({ deviceID, name: namesByID.get(deviceID) || "Unknown device" }));
}

/**
 * Returns inactivity alerts that overlap the report range. This keeps the
 * report grounded in the same evaluated condition that triggered care action.
 * @param {number} individualID
 * @param {{startUnix:number,endUnix:number}} range
 * @param {number} [roomID=0]
 * @returns {Array<Object>}
 */
function inactivityFindingsGet(individualID, range, roomID = 0) {
    return database.prepare(`
        SELECT a.alertID, a.title, a.status, a.score, a.property, a.summary, a.explanation,
            a.recommendation, a.dateTimeAdded, a.dateTimeResolved, d.name AS deviceName,
            d.productName, r.name AS roomName, ar.inactivityDurationMinutes,
            ar.activityOperator, ar.activityValue, ar.scopeGroupID
        FROM alerts AS a
        LEFT JOIN devices AS d ON d.deviceID = a.deviceID
        LEFT JOIN rooms AS r ON r.roomID = a.roomID
        LEFT JOIN alert_rules AS ar ON ar.ruleID = a.ruleID
        WHERE (a.individualID = ? OR (a.individualID = 0 AND a.roomID = ? AND a.roomID > 0))
            AND a.type = 'NoActivityForDuration'
            AND (CAST(strftime('%s', a.dateTimeAdded, 'utc') AS INTEGER) * 1000) < ?
            AND (a.dateTimeResolved IS NULL OR
                (CAST(strftime('%s', a.dateTimeResolved, 'utc') AS INTEGER) * 1000) >= ?)
        ORDER BY a.dateTimeAdded ASC
    `).all(individualID, Number(roomID) || 0, range.endUnix, range.startUnix).map((alert) => ({
        alertID:                alert.alertID,
        title:                  alert.title,
        status:                 alert.status,
        score:                  Number(alert.score) || 0,
        property:               alert.property,
        summary:                alert.summary,
        explanation:            alert.explanation,
        recommendation:         alert.recommendation,
        alertOpenedAt:          alert.dateTimeAdded,
        alertResolvedAt:        alert.dateTimeResolved,
        deviceName:             alert.deviceName || alert.productName || null,
        roomName:               alert.roomName || null,
        inactivityDurationMinutes: alert.inactivityDurationMinutes === null
            ? null
            : Number(alert.inactivityDurationMinutes),
        activityOperator:       alert.activityOperator || "truthy",
        activityValue:          alert.activityValue,
        scopeGroupID:           Number(alert.scopeGroupID) || 0,
        scopeDevices:           scopeDevicesGet(Number(alert.scopeGroupID) || 0)
    }));
}

/**
 * Inserts or updates a report for an individual and date
 * @param {number} individualID
 * @param {string} reportDate
 * @param {Object} facts
 * @param {string} summaryText
 * @param {string} modelName
 * @param {string} reportLanguage
 */
function reportUpsert(individualID, reportDate, facts, summaryText, modelName, reportLanguage) {
    const factsJson                 = JSON.stringify(facts);
    const resolvedModelName         = modelName || null;
    const resolvedReportLanguage    = reportLanguage || appConfig.CONF_language;

    const existing = database.prepare(`
        SELECT reportID
        FROM reporting_reports
        WHERE individualID = ? AND reportDate = ?
        LIMIT 1
    `).get(individualID, reportDate);

    if (existing) {
        database.prepare(`
            UPDATE reporting_reports
            SET factsJson = ?, summaryText = ?, modelName = ?, reportLanguage = ?,
                status = 'generated', dateTimeAdded = datetime('now', 'localtime')
            WHERE individualID = ? AND reportDate = ?
        `).run(factsJson, summaryText, resolvedModelName, resolvedReportLanguage, individualID, reportDate);
    }
    else {
        database.prepare(`
            INSERT INTO reporting_reports (
                individualID, reportDate, factsJson, summaryText, modelName,
                reportLanguage, status, dateTimeAdded
            )
            VALUES (?, ?, ?, ?, ?, ?, 'generated', datetime('now', 'localtime'))
        `).run(individualID, reportDate, factsJson, summaryText, resolvedModelName, resolvedReportLanguage);
    }
}

module.exports = {
    individualsGet,
    assignedDevicesGet,
    readingsGet,
    roomNamesByIdGet,
    alertsGet,
    scopeDevicesGet,
    inactivityFindingsGet,
    reportUpsert
};
