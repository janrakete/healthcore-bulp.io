/**
 * =============================================================================================
 * Alert Device Lookup
 * ===================
 * Reads the devices and device groups that alert rules refer to from the global `database`.
 *
 * Example: devicesWithPropertyGet("motion", [3, 4]) returns the devices 3 and 4
 * that have supplied a "motion" reading.
 */

const common = require("../../../common");

/**
 * Loads a device from the database.
 * @param {string} uuid
 * @param {string} bridge
 * @returns {Object|null}
 */
function deviceGet(uuid, bridge) {
  return common.deviceGetByUUID(uuid, bridge);
}

/**
 * Returns the device IDs assigned to a group.
 * @param {number} groupID
 * @returns {Array<number>}
 */
function deviceIDsInGroupGet(groupID) {
  return database.prepare("SELECT deviceID FROM devices_group_members WHERE groupID = ? ORDER BY deviceID")
    .all(groupID)
    .map((row) => Number(row.deviceID))
    .filter((deviceID) => Number.isInteger(deviceID) && deviceID > 0);
}

/**
 * Returns a group's display name.
 * @param {number} groupID
 * @returns {string}
 */
function deviceGroupNameGet(groupID) {
  const group = database.prepare("SELECT name FROM devices_groups WHERE groupID = ? LIMIT 1").get(groupID);
  return group?.name || "";
}

/**
 * Returns devices that have supplied the selected property, optionally limited
 * to an explicit device list.
 * @param {string} property
 * @param {Array<number>} [deviceIDs]
 * @returns {Array<Object>}
 */
function devicesWithPropertyGet(property, deviceIDs = []) {
  const conditions = ["mdv.property = ?"];
  const parameters = [property];

  if (deviceIDs.length > 0) {
    conditions.push("d.deviceID IN (" + deviceIDs.map(() => "?").join(",") + ")");
    parameters.push(...deviceIDs);
  }

  return database.prepare("SELECT DISTINCT d.* FROM devices AS d INNER JOIN mqtt_devices_values AS mdv ON mdv.deviceID = d.deviceID WHERE " + conditions.join(" AND ")).all(...parameters);
}

module.exports = { deviceGet, deviceIDsInGroupGet, deviceGroupNameGet, devicesWithPropertyGet };
