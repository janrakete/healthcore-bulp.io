/**
 * =============================================================================================
 * MQTT Broker
 * ===========
 */
const appConfig = require("../config");
const common    = require("../common");

const BRIDGES   = ["zigbee", "matter", "bluetooth", "lora", "http", "integrations"];
const ROLES     = ["server", ...BRIDGES];

const BRIDGE_PUBLISH_TOPICS = new Set([ // Bridge publishes to server topics are explicitly listed to keep the broker policy auditable.
    "server/bridge/status",
    "server/devices/alert",
    "server/devices/connect",
    "server/devices/create",
    "server/devices/disconnect",
    "server/devices/discover",
    "server/devices/list",
    "server/devices/refresh",
    "server/devices/remove",
    "server/devices/scan/status",
    "server/devices/status",
    "server/devices/strength",
    "server/devices/update",
    "server/devices/values/get",
    "server/integrations/accounts/list",
    "server/integrations/accounts/tokens/set",
    "server/integrations/syncrun/finish",
    "server/integrations/syncrun/start",
]);

const BRIDGE_PASSWORD_CONFIG = { // Mapping of bridge roles to their corresponding configuration keys for passwords
    server:         "CONF_brokerPasswordServer",
    zigbee:         "CONF_brokerPasswordZigBee",
    matter:         "CONF_brokerPasswordMatter",
    bluetooth:      "CONF_brokerPasswordBluetooth",
    lora:           "CONF_brokerPasswordLoRa",
    http:           "CONF_brokerPasswordHTTP",
    integrations:   "CONF_brokerPasswordIntegrations",
};

/**
 * Determines if the broker is running in an insecure development mode.
 * @param {Object} config - Broker and security configuration.
 * @returns {boolean} Whether insecure development authentication is explicitly allowed.
 */
function isInsecureDevelopment(config) {
    return config.CONF_environment === "development" &&
        config.CONF_allowInsecureDevelopment === true &&
        config.CONF_runtimeProduction !== true &&
        process.env.NODE_ENV !== "production";
}

/**
 * Authenticates MQTT clients from their role and configured bridge password.
 * @param {Object} client - Aedes MQTT client instance.
 * @param {string} username - Configured process role.
 * @param {Buffer|string|undefined} password - MQTT password supplied by the client.
 * @param {Object} config - Broker and security configuration.
 * @param {Function} callback - Aedes authentication callback.
 * @returns {void}
 */
function mqttClientAuthenticate(client, username, password, config, callback) {
    if (isInsecureDevelopment(config)) {
        client.healthcoreRole = "development";
        return callback(null, true);
    }

    if (ROLES.includes(username) && password?.toString() === config[BRIDGE_PASSWORD_CONFIG[username]]) { // Check if the username is a valid role and the password matches the configured bridge password
        client.healthcoreRole = username;
        return callback(null, true);
    }

    const error = new Error("Authentication failed");
    error.returnCode = 4; // MQTT return code for "Bad username or password"
    return callback(error, false);
}

/**
 * Verifies that a server payload identifies the bridge allowed to publish it.
 * @param {string} role - Authenticated bridge role.
 * @param {string} topic - MQTT topic of the published message.
 * @param {Buffer|string} payload - MQTT message payload.
 * @returns {boolean} Whether the payload is valid for the bridge role.
 */
function bridgePayloadMatchesRole(role, topic, payload) {
    if (role === "server" || !topic.startsWith("server/")) {
        return true;
    }

    let data;
    try {
        data = JSON.parse(payload.toString());
    }
    catch {
        return false;
    }

    return (data && data.bridge === role); // Ensure the payload's bridge field matches the authenticated role
}

/**
 * Authorizes an MQTT publish based on the authenticated client role and topic.
 * @param {Object|null} client - Aedes MQTT client instance.
 * @param {Object} packet - MQTT publish packet.
 * @param {Function} callback - Aedes authorization callback.
 * @returns {void}
 */
function mqttClientAuthorizePublish(client, packet, callback) {
    if (!client) {
        return callback(null, true);
    }

    const role          = client.healthcoreRole;
    const topic         = packet.topic.toString();
    const isDevelopment = role === "development";
    const isServer      = role === "server";
    const isBridge      = BRIDGES.includes(role); // Check if the client role is one of the defined bridges

    const serverCanPublish = isServer && (topic.startsWith("server/") || BRIDGES.some(bridge => topic.startsWith(bridge + "/")));

    const bridgeCanPublishOwnTopic      = isBridge && topic.startsWith(role + "/"); // Check if topic belongs to the bridge's own namespace
    const topicIsBridgePublishAllowed   = BRIDGE_PUBLISH_TOPICS.has(topic); // Check if topic is named in the allowed bridge publish topics
    const integrationsTopicIsAllowed    = !topic.startsWith("server/integrations/") || role === "integrations"; // Check if the topic is allowed for the integrations role
    const payloadMatchesBridgeRole      = bridgePayloadMatchesRole(role, topic, packet.payload); // Check if the payload matches the bridge role

    const bridgeCanPublishServerTopic   = isBridge && topicIsBridgePublishAllowed && integrationsTopicIsAllowed && payloadMatchesBridgeRole;
    const allowed                       = isDevelopment || serverCanPublish || bridgeCanPublishOwnTopic || bridgeCanPublishServerTopic;

    if (!allowed) {
        return callback(new Error("Publish not authorized"));
    }

    return callback(null, true);
}

/**
 * Authorizes an MQTT subscription based on the authenticated client role.
 * @param {Object} client - Aedes MQTT client instance.
 * @param {Object} subscription - MQTT subscription containing the requested topic.
 * @param {Function} callback - Aedes authorization callback.
 * @returns {void}
 */
function mqttClientAuthorizeSubscribe(client, subscription, callback) {
    const role  = client.healthcoreRole;
    const topic = subscription.topic;

    const isDevelopment     = role === "development";
    const isServer          = role === "server";
    const isBridge          = BRIDGES.includes(role);

    const serverCanSubscribe = isServer && (topic === "server/#" || topic.startsWith("server/"));

    const bridgeCanSubscribe = isBridge && (topic === role + "/#" || topic.startsWith(role + "/"));

    const allowed = isDevelopment || serverCanSubscribe || bridgeCanSubscribe;

    return callback(null, allowed ? subscription : null);
}

/**
 * Starts and initializes the MQTT broker server.
 * Configures TLS or TCP transport, authentication, authorization, persistence,
 * broker event handlers, and graceful SIGINT shutdown.
 * @returns {void}
 */
function startServer() {
    appConfig.securityConfigAssert(appConfig);

    const database = require("better-sqlite3")("../healthcore_database.db");

    database.pragma("foreign_keys = ON");

    const statementInsertHistory    = database.prepare("INSERT INTO mqtt_history (topic, message, callID, dateTime) VALUES (?, ?, ?, datetime('now', 'localtime'))");
    const statementInsertValue      = database.prepare("INSERT INTO mqtt_devices_values (deviceID, dateTime, dateTimeAsNumeric, property, value, valueAsNumeric, weekday, weekdaySin, weekdayCos, hour, hourSin, hourCos, month) VALUES (?, datetime('now', 'localtime'), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");

    /**
     * Initialize the MQTT broker and the server
     */
    const aedes     = require("aedes")();
    const net       = require("net");
    let server;

    if (appConfig.CONF_tlsPath) {
        const tls = require("tls");
        const fs  = require("fs");

        try {
            const options = {
              key:  fs.readFileSync(appConfig.CONF_tlsPath + "key.pem"),
              cert: fs.readFileSync(appConfig.CONF_tlsPath + "cert.pem")
            };

            server = tls.createServer(options, aedes.handle);
            common.conLog("Broker: TLS enabled", "gre");
        }
        catch (error) {
             if (!appConfig.CONF_allowInsecureDevelopment || process.env.NODE_ENV === "production") {
                 throw error;
             }

             common.conLog("Broker: Error loading TLS certs (" + error.message + "). Check CONF_tlsPath.", "red");
             common.conLog("Broker: Falling back to non-TLS (TCP)", "yel");
             server = net.createServer(aedes.handle);
        }
    }
    else {
        server = net.createServer(aedes.handle);
    }

    server.listen(appConfig.CONF_portBroker, function() {
        common.logoShow("MQTT Broker", appConfig.CONF_portBroker); // show logo
    });

    /**
     * Authenticates clients and logs the authentication result.
     * @param {Object} client - Aedes MQTT client instance.
     * @param {string} username - MQTT username.
     * @param {Buffer|string|undefined} password - MQTT password.
     * @param {Function} callback - Aedes authentication callback.
     * @returns {void}
     */
    aedes.authenticate = (client, username, password, callback) => {
        mqttClientAuthenticate(client, username, password, appConfig, (error, authenticated) => {
             if (authenticated) {
                 common.conLog("Broker: Client '" + client.id + "' authenticated successfully", "gre");
             }
             else {
                 common.conLog("Broker: Client '" + client.id + "' authentication failed", "red");
             }
            callback(error, authenticated);
        });
    };

    /**
     * Authorizes subscriptions and logs rejected topic subscriptions.
     * @param {Object} client - Aedes MQTT client instance.
     * @param {Object} subscription - Requested MQTT subscription.
     * @param {Function} callback - Aedes subscription callback.
     * @returns {void}
     */
    aedes.authorizeSubscribe = (client, subscription, callback) => {
        mqttClientAuthorizeSubscribe(client, subscription, (error, authorizedSubscription) => {
            if (!authorizedSubscription) {
                common.conLog("Broker: Client '" + client.id + "' is not allowed to subscribe to '" + subscription.topic + "'", "red");
            }
            callback(error, authorizedSubscription);
        });
    };

    /**
     * =============================================================================================
     * Helper functions
     * ================
     */

    /**
     * Extracts time-based features from a date for use in machine learning algorithms.
     * Returns both raw and sine/cosine-encoded versions of time values.
     * Raw values (weekday, hour) are included for human readability.
     * Sine/cosine encoding is used for cyclical features so that ML algorithms understand
     * that the values "wrap around" - e.g. Sunday (6) and Monday (0) are adjacent,
     * and 23:00 and 00:00 are adjacent. Without this encoding, a model would treat them
     * as far apart on a linear scale.
     * @param {Date|number} date - A Date object or a numeric timestamp (milliseconds since epoch).
     * @returns {Object} An object containing the extracted time features.
     */
    function timeFeaturesExtract(date) {
        if (!(date instanceof Date)) {
            date = new Date(date);
        }

        const dateTimeAsNumeric = date.getTime(); // Raw timestamp in milliseconds - used as a unique time identifier

        // Weekday: 0 (Sunday) to 6 (Saturday)
        // Sine/cosine encoding maps this onto a circle of 7 steps
        const weekday    = date.getDay();
        const weekdaySin = Math.sin((2 * Math.PI * weekday) / 7);
        const weekdayCos = Math.cos((2 * Math.PI * weekday) / 7);

        // Hour: 0 to 23
        // Sine/cosine encoding maps this onto a circle of 24 steps
        const hour    = date.getHours();
        const hourSin = Math.sin((2 * Math.PI * hour) / 24);
        const hourCos = Math.cos((2 * Math.PI * hour) / 24);

        // Month: 1 (January) to 12 (December) - getMonth() returns 0–11, so +1
        const month = date.getMonth() + 1;

        return {
            dateTimeAsNumeric,
            weekday,
            weekdaySin,
            weekdayCos,
            hour,
            hourSin,
            hourCos,
            month
        };
    }

    /**
     * Logs each newly connected MQTT client.
     */
    aedes.on("client", function (client) {
        common.conLog("Broker: Client '" + client.id + "' connected", "gre"); 
    });     

    /**
     * Logs each MQTT client that disconnects.
     */
    aedes.on("clientDisconnect", function (client) {
        common.conLog("Broker: Client '" + client.id + "' disconnected", "red");
    });    

    /**
     * Logs all topics included in a successful subscription request.
     */
    aedes.on("subscribe", function (subscriptions, client) {
        common.conLog("Broker: Client '" + client.id + "' subscribed to topics: " + subscriptions.map(sub => sub.topic).join(", "), "yel"); 
    });

    /**
     * Logs MQTT publishes received from authenticated clients.
     */
    aedes.on("publish", function (packet, client) { 
        if (client) {        
            const topic     = packet.topic.toString();
            const message   = packet.payload.toString();            

            common.conLog("Broker: MQTT message from client '" + client.id + "':", "yel"); 
            common.conLog("Topic: " + topic, "std", false);
            common.conLog("Message: " + message, "std", false);
        }
    });

    /**
     * Authorizes publishes, persists valid JSON messages, and stores device values.
     * @param {Object} client - Aedes MQTT client instance.
     * @param {Object} packet - MQTT publish packet.
     * @param {Function} callback - Aedes authorization callback.
     * @returns {void}
     */
    aedes.authorizePublish = function (client, packet, callback) {
        mqttClientAuthorizePublish(client, packet, function (authorizationError, authorized) {
            if (authorizationError || !authorized) {
                if (client) {
                    common.conLog("Broker: Client '" + client.id + "' is not allowed to publish to '" + packet.topic + "'", "red");
                }
                return callback(authorizationError || new Error("Publish not authorized"));
            }

            if (client) {
                const topic   = packet.topic.toString();
                const message = packet.payload.toString();

                let data;
                try {
                    data = JSON.parse(message);
                }
                catch { // non-JSON message - allow it to pass through without DB insertion
                    return callback(null, true);
                }

                const callID = data.callID ?? null;

                try {
                    statementInsertHistory.run(topic, message, callID);

                    if (topic === "server/devices/values/get") { // if topic is for device values, then insert values also into mqtt_devices_values to use for alerts and related analytics
                        const timeFeatures = timeFeaturesExtract(Date.now()); // extract time features from the current date and time

                        if (!data.values || typeof data.values !== "object" || Array.isArray(data.values)) { // validate that data.values exists and is an object (not an array)
                            common.conLog("Broker: data.values is missing or not an object, skipping value insertion", "red");
                            return callback(null, true);
                        }

                        const deviceID = common.deviceGetIDByUUID(data.uuid, data.bridge, database); // translate uuid and bridge to numeric deviceID once for this message
                        if (deviceID === null) {
                            common.conLog("Broker: Device uuid '" + data.uuid + "' not found in database, skipping value insertion", "red");
                            return callback(null, true);
                        }

                        for (const [property, value] of Object.entries(data.values)) { // iterate over each property
                            statementInsertValue.run(
                                deviceID, timeFeatures.dateTimeAsNumeric, property, value.value, value.valueAsNumeric, timeFeatures.weekday, timeFeatures.weekdaySin, timeFeatures.weekdayCos, timeFeatures.hour, timeFeatures.hourSin, timeFeatures.hourCos, timeFeatures.month);
                        }
                        common.conLog("Broker: MQTT device values inserted into database", "gre");
                    }
                }
                catch (error) {
                    common.conLog("Broker: Error while inserting topic and message into history or values:", "red");
                    common.conLog(error, "std", false);
                }
            }
            callback(null, true);
        });
    };

    /**
     * Graceful shutdown: close aedes broker, server, and database on SIGINT.
     */
    process.on("SIGINT", function () {
        common.conLog("Broker: Shutting down ...", "mag", true);
        aedes.close(function () {
            server.close(function () {
                database.close();
                common.conLog("Server closed.", "mag", true);
                process.exit(0);
            });
        });
    });
}

module.exports = { mqttClientAuthenticate, mqttClientAuthorizePublish, mqttClientAuthorizeSubscribe };

if (require.main === module) { // If this file is run directly, start the server
    process.on("unhandledRejection", function (reason) {
        common.conLog("Broker: Unhandled promise rejection: " + reason, "red");
    });

    process.on("uncaughtException", function (error) {
        common.conLog("Broker: Uncaught exception: " + error.message, "red");
        common.conLog(error.stack, "std", false);
    });

    try {
        startServer();
    }
    catch (error) {
        common.conLog("Broker: Startup failed: " + error.message, "red");
        process.exit(1);
    }
}