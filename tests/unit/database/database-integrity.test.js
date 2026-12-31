const { createTestDatabase, insertTestDevice } = require("../../setup");

test("device measurements enforce foreign keys and are deleted with their device", () => {
  const db = createTestDatabase();

  try {
    const device = insertTestDevice(db);
    const insertValue = db.prepare("INSERT INTO mqtt_devices_values (deviceID, property, value) VALUES (?, ?, ?)");

    expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
    expect(() => insertValue.run(-1, "temperature", "20")).toThrow("FOREIGN KEY constraint failed");

    insertValue.run(device.deviceID, "temperature", "20");
    expect(db.prepare("SELECT COUNT(*) AS count FROM mqtt_devices_values WHERE deviceID = ?").get(device.deviceID).count).toBe(1);
    db.prepare("DELETE FROM devices WHERE deviceID = ?").run(device.deviceID);
    expect(db.prepare("SELECT COUNT(*) AS count FROM mqtt_devices_values WHERE deviceID = ?").get(device.deviceID).count).toBe(0);
  }
  finally {
    db.close();
  }
});
