/**
 * =============================================================================================
 * CORS Middleware
 * ===============
 */

const cors = require("cors");

function corsMiddleware(config) { // CORS middleware configuration based on allowed origins
  return cors({
    origin(origin, callback) {
      if (!origin || config.CONF_corsURL.includes(origin)) {
        return callback(null, true);
      }
      return callback(null, false);
    }
  });
}

module.exports = corsMiddleware;