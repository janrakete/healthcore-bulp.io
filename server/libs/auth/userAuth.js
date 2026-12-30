/**
 * =============================================================================================
 * User Authentication
 * ===================
 * Creates user accounts and manages bcrypt passwords, JWT sessions,
 * and session revocation.
 */

const bcrypt      = require("bcrypt");
const jwt         = require("jsonwebtoken");
const crypto      = require("crypto");
const config      = require("../../../config");

const DUMMY_HASH  = "$2b$12$LQv3c1yqBWVHxkd0LHAkCOYz6TtxgJmEsJWJkuAUbNxT/5.CPHMRW"; // A valid bcrypt hash prevents timing differences for unknown usernames. This dummy hash is used when the username does not exist.

/**
 * Returns the configured JWT signing secret.
 * @returns {string}
 */
function secretGet() {
  if (typeof config.CONF_apiAuthJwtSecret !== "string" || config.CONF_apiAuthJwtSecret.trim().length < 32 || config.CONF_apiAuthJwtSecret === config.CONF_apiKey) {
    throw new Error("CONF_apiAuthJwtSecret must contain at least 32 characters and differ from CONF_apiKey.");
  }

  return config.CONF_apiAuthJwtSecret;
}

/**
 * Validates users credentials.
 * @param {string} username - Account username
 * @param {string} password - Plain text password
 * @returns {void}
 */
function credentialsValidate(username, password) {
  if (typeof username !== "string" || username.trim().length < 1 || username.trim().length > 128) {
    throw new Error("Username must contain 1 to 128 characters.");
  }

  if (typeof password !== "string" || password.length < config.CONF_usersPasswordLengthMin || Buffer.byteLength(password, "utf8") > 72) {
    throw new Error("Password must contain at least " + config.CONF_usersPasswordLengthMin + " characters and at most 72 UTF-8 bytes.");
  }
}

/**
 * Creates a user account.
 * @param {string} username - Account username
 * @param {string} password - Plain text password
 * @returns {Promise<{ userID: number, username: string, active: boolean }>}
 */
async function userCreate(username, password) {
  credentialsValidate(username, password);
  const hash    = await bcrypt.hash(password, 12);
  const result  = database.prepare("INSERT INTO users (username, password) VALUES (?, ?)").run(username.trim(), hash);

  const data    = {};
  data.userID   = Number(result.lastInsertRowid);
  data.username = username.trim();
  data.active   = true;

  return data;
}

/**
 * Logs in a user account and creates a database-backed session.
 * @param {string} username - Account username
 * @param {string} password - Plain text password
 * @returns {Promise<{ token: string, user: Object, expiresAt: number } | null>}
 */
async function userLogin(username, password) {
  if (typeof username !== "string" || username.trim().length > 128 || typeof password !== "string" || Buffer.byteLength(password, "utf8") > 72) {
    return null;
  }

  const key     = username.trim();
  const user    = database.prepare("SELECT userID, username, password, active FROM users WHERE username = ?").get(key);
  const matches = await bcrypt.compare(password, user?.password || DUMMY_HASH);

  if (!user || !user.active || !matches) {
    return null;
  }

  return database.transaction(() => {
    const currentUser = database.prepare("SELECT userID FROM users WHERE userID = ? AND username = ? AND password = ? AND active = 1").get(user.userID, user.username, user.password);

    if (!currentUser) { // The password or account status may have changed while bcrypt was running
      return null;
    }

    const sessionID       = crypto.randomUUID();
    const sessionSeconds  = config.CONF_apiAuthJwtSessionHours * 60 * 60;
    const issuedAt        = Math.floor(Date.now() / 1000); // Current timestamp in seconds
    const expiresAt       = issuedAt + sessionSeconds; // Expiration timestamp in seconds (current time + session duration)

    const token = jwt.sign({ sub: String(user.userID), jti: sessionID, iat: issuedAt }, secretGet(), {
      algorithm: "HS256", expiresIn: sessionSeconds, issuer: "healthcore", audience: "healthcore-api"
    });

    database.prepare("DELETE FROM users_sessions WHERE expiresAt <= ?").run(issuedAt);
    database.prepare("INSERT INTO users_sessions (sessionID, userID, expiresAt) VALUES (?, ?, ?)").run(sessionID, user.userID, expiresAt);

    const data     = {};
    data.token     = token;
    data.user      = { userID: user.userID, username: user.username };
    data.expiresAt = expiresAt;

    return data;
  }).immediate();
}

/**
 * Validates a session token and returns the active user account.
 * @param {string} token - JWT session token
 * @returns {Object|null}
 */
function sessionGet(token) {
  let claims;

  try {
    claims = jwt.verify(token, secretGet(), { algorithms: ["HS256"], issuer: "healthcore", audience: "healthcore-api" });
  }
  catch (error) {
    if (error instanceof jwt.JsonWebTokenError || error instanceof jwt.TokenExpiredError || error instanceof jwt.NotBeforeError) {
      return null;
    }
    
    throw error;
  }

  if (typeof claims.sub !== "string" || typeof claims.jti !== "string") {
    return null;
  }

  return database.prepare(`
    SELECT users.userID, users.username, users_sessions.sessionID
    FROM users_sessions JOIN users ON users.userID = users_sessions.userID
    WHERE users_sessions.sessionID = ? AND users.userID = ? AND users.active = 1 AND users_sessions.expiresAt > ?
  `).get(claims.jti, claims.sub, Math.floor(Date.now() / 1000)) || null;
}

/**
 * Revokes a single database-backed session.
 * @param {string} sessionID - Session identifier
 * @returns {void}
 */
function sessionRevoke(sessionID) {
  database.prepare("DELETE FROM users_sessions WHERE sessionID = ?").run(sessionID);
}

/**
 * Changes a user password and revokes existing sessions.
 * @param {number} userID - User ID
 * @param {string} password - New plain text password
 * @returns {Promise<boolean>}
 */
async function passwordSet(userID, password) {
  credentialsValidate("user", password);
  const hash = await bcrypt.hash(password, 12);

  return database.transaction(() => {
    const result = database.prepare("UPDATE users SET password = ? WHERE userID = ?").run(hash, userID);
    if (result.changes) {
      database.prepare("DELETE FROM users_sessions WHERE userID = ?").run(userID);
    }

    return (result.changes > 0); // Returns true if the password was updated, false otherwise
  })();
}

/**
 * Changes an account's active state and revokes sessions when deactivated.
 * @param {number} userID - User ID
 * @param {boolean} active - Whether the user is active
 * @returns {boolean}
 */
function userActiveSet(userID, active) {
  return database.transaction(() => {
    const user = database.prepare("SELECT active FROM users WHERE userID = ?").get(userID);

    if (!user) {
       return false;
    }
    
    database.prepare("UPDATE users SET active = ? WHERE userID = ?").run(active ? 1 : 0, userID);
    
    if (!active) {
      database.prepare("DELETE FROM users_sessions WHERE userID = ?").run(userID);
    }

    return true;
  })();
}

module.exports = { userCreate, userLogin, sessionGet, sessionRevoke, passwordSet, userActiveSet };
