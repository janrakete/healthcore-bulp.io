/**
 * =============================================================================================
 * Authentication Routes
 * =====================
 * Routes for account login and session logout.
 */

const appConfig = require("../../config");
const router    = require("express").Router();
const userAuth  = require("../libs/auth/userAuth");
const apiAuth   = require("../middleware/auth");

const attempts  = new Map(); // Process-local login limiter for REST authentication attempts.

/**
 * @swagger
 * /auth/login:
 *   post:
 *     summary: Log in as a user
 *     description: Authenticates a user and creates a database-backed session.
 *     security: []
 *     tags: [Authentication]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - username
 *               - password
 *             properties:
 *               username:
 *                 type: string
 *               password:
 *                 type: string
 *                 format: password
 *     responses:
 *       200:
 *         description: Login successful.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required:
 *                 - status
 *                 - token
 *                 - user
 *                 - expiresAt
 *               properties:
 *                 status:
 *                   type: string
 *                   enum: [ok]
 *                 token:
 *                   type: string
 *                   description: JWT session token.
 *                 user:
 *                   type: object
 *                   required:
 *                     - userID
 *                     - username
 *                   properties:
 *                     userID:
 *                       type: integer
 *                     username:
 *                       type: string
 *                 expiresAt:
 *                   type: integer
 *                   format: int64
 *                   description: Session expiration time as a Unix timestamp in seconds.
 *       400:
 *         description: Invalid credentials, too many login attempts, or authentication unavailable.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [status, error]
 *               properties:
 *                 status:
 *                   type: string
 *                   enum: [error]
 *                 error:
 *                   type: string
 */

router.post("/login", async (request, response) => {
  let data       = {};

  const now      = Date.now();

  for (const [key, value] of attempts) { // Clean up expired login attempts
    if (value.until <= now) {
      attempts.delete(key);
    }
  }

  const key = request.ip; // Use the client's IP address as the key for rate limiting login attempts

  let entry = attempts.get(key); // Retrieve the current login attempt entry for this IP, if any

  if (entry && entry.count >= appConfig.CONF_usersAuthLoginAttemptsMax) {
    data.status = "error";
    data.error  = "Too many login attempts. Try again later.";
    return common.sendResponse(response, data, "Server route 'Auth'", "POST Request");
  }

  if (!entry && attempts.size >= 10000) {
    data.status = "error";
    data.error  = "Too many login attempts. Try again later.";
    return common.sendResponse(response, data, "Server route 'Auth'", "POST Request");
  }

  if (!entry) { // Initialize a new login attempt entry for this IP address
    entry = {
      count: 0,
      until: now + appConfig.CONF_usersAuthLoginTimeWindowMinutes * 60 * 1000 // Expiration time for this login attempt entry
    };
    attempts.set(key, entry);
  }

  entry.count++; // Increment the login attempt count for this IP address

  try {
    const result = await userAuth.userLogin(request.body?.username, request.body?.password); // Attempt to authenticate the user with the provided credentials

    if (!result) {
      data.status = "error";
      data.error  = "Invalid username or password.";
      return common.sendResponse(response, data, "Server route 'Auth'", "POST Request");
    }

    attempts.delete(key); // Clear the login attempt entry for this IP address upon successful authentication
    Object.assign(data, {
      status: "ok",
      ...result
    });

    common.conLog("Authentication: Login successful.", "gre");
    return response.status(200).json(data);
  }
  catch (error) {
    common.conLog("Authentication: " + error.message, "red");
    data.status = "error";
    data.error  = "Authentication unavailable.";

    return common.sendResponse(response, data, "Server route 'Auth'", "POST Request");
  }
});

/**
 * @swagger
 * /auth/logout:
 *   post:
 *     summary: Revoke the current session
 *     description: Revokes the session identified by the Bearer token.
 *     security:
 *       - BearerAuth: []
 *     tags: [Authentication]
 *     responses:
 *       200:
 *         description: Session revoked successfully.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [status]
 *               properties:
 *                 status:
 *                   type: string
 *                   enum: [ok]
 *       400:
 *         description: A valid user session is required or authentication is unavailable.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [status, error]
 *               properties:
 *                 status:
 *                   type: string
 *                   enum: [error]
 *                 error:
 *                   type: string
 */
router.post("/logout", apiAuth, (request, response) => {
  let data       = {};

  if (!request.authSession) {
    data.status = "error";
    data.error  = "A user session is required.";

    return common.sendResponse(response, data, "Server route 'Auth'", "POST Request");
  }

  userAuth.sessionRevoke(request.authSession.sessionID);

  data.status = "ok";

  return common.sendResponse(response, data, "Server route 'Auth'", "POST Request");
});

module.exports = router;
