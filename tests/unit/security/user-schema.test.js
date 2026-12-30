/**
 * Unit Tests: User Database Schema
 * ================================
 * Verifies the user and session schema used for new installations.
 */

const { createTestDatabase } = require("../../setup");

test("the shipped schema supports user accounts and cascading sessions", () => {
  const db = createTestDatabase();

  try {
    const user = db.prepare("INSERT INTO users (username, password) VALUES (?, ?)").run("account", "hash");
    const userID = Number(user.lastInsertRowid);
    expect(db.prepare("SELECT active FROM users WHERE userID = ?").get(userID).active).toBe(1);
    expect(() => db.prepare("INSERT INTO users (username, password) VALUES (?, ?)").run("account", "hash")).toThrow();

    db.prepare("INSERT INTO users_sessions (sessionID, userID, expiresAt) VALUES (?, ?, ?)").run("session", userID, 2000000000);
    expect(() => db.prepare("INSERT INTO users_sessions (sessionID, userID, expiresAt) VALUES (?, ?, ?)").run("other", -1, 2000000000)).toThrow();
    db.prepare("DELETE FROM users WHERE userID = ?").run(userID);
    expect(db.prepare("SELECT sessionID FROM users_sessions WHERE sessionID = ?").get("session")).toBeUndefined();
  }
  finally {
    db.close();
  }
});
