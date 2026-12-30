/**
 * =============================================================================================
 * API authentication Middleware
 * =================================
 */

const appConfig   = require("../../config");
const userAuth    = require("../libs/auth/userAuth");

/**
 * Middleware to check for a valid authentication token or API key in the request headers.
 * @param {Object} request - Express request object
 * @param {Object} response - Express response object
 * @param {Function} next - Express next function
 * @returns {void}
 */
function apiAuth(request, response, next) {
  const data = {};

  const authorization = request.headers.authorization; // Bearer token from the Authorization header, if provided

  if (authorization) {
    const match = /^Bearer ([^\s]+)$/i.exec(authorization); // Extract the token from the Bearer authorization header

    if (!match) {
      data.status   = "error";
      data.error    = "Invalid authorization header.";
      return response.status(401).json(data);
    }

    try {
      const session = userAuth.sessionGet(match[1]); // Retrieve the session associated with the provided token

      if (!session) {
        data.status   = "error";
        data.error    = "Invalid or expired session.";
        return response.status(401).json(data);
      }

      request.authSession = session; // Attach the authenticated session to the request object for downstream middleware/routes
      return next();
    }
    catch (error) {
      common.conLog("Authentication: " + error.message, "red");
      data.status   = "error";
      data.error    = "Authentication unavailable.";
      return response.status(500).json(data);
    }
  }

  if (!appConfig.CONF_apiKey) { // if no key configured, allow (development mode)
    return next();
  }

  const providedKey = request.headers["x-api-key"];

  if (!providedKey) { // If no API key is provided in the request headers
    data.status   = "error";
    data.error    = "Authentication required. Provide 'x-api-key' header.";
    return response.status(401).json(data); 
  }

  if (providedKey !== appConfig.CONF_apiKey) { // Check if the provided API key matches the configured key
    data.status   = "error";
    data.error    = "Invalid API key.";
    return response.status(403).json(data);
  }

  next();
}

module.exports = apiAuth;
