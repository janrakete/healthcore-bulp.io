const mqttBroker = require("../../../broker/app");

const config = {
  CONF_environment: "production",
  CONF_allowInsecureDevelopment: false,
  CONF_brokerPasswordServer: "server-password",
  CONF_brokerPasswordZigBee: "zigbee-password",
  CONF_brokerPasswordMatter: "matter-password",
  CONF_brokerPasswordBluetooth: "bluetooth-password",
  CONF_brokerPasswordLoRa: "lora-password",
  CONF_brokerPasswordHTTP: "http-password",
  CONF_brokerPasswordIntegrations: "integrations-password",
};

function authenticate(username, password, overrides = {}) {
  const client = {};
  let result;
  mqttBroker.mqttClientAuthenticate(client, username, password, { ...config, ...overrides }, (error, accepted) => {
    result = { client, error, accepted };
  });
  return result;
}

function authorizePublish(role, topic, payload = {}) {
  let error;
  mqttBroker.mqttClientAuthorizePublish({ healthcoreRole: role }, {
    topic,
    payload: Buffer.from(JSON.stringify(payload)),
  }, result => {
    error = result;
  });
  return error;
}

function authorizeSubscribe(role, topic) {
  let authorized;
  mqttBroker.mqttClientAuthorizeSubscribe({ healthcoreRole: role }, { topic }, (error, subscription) => {
    expect(error).toBeNull();
    authorized = subscription !== null;
  });
  return authorized;
}

describe("MQTT process authentication and ACLs", () => {
  test("authenticates each process by its own password and binds the role", () => {
    const result = authenticate("zigbee", "zigbee-password");
    expect(result.accepted).toBe(true);
    expect(result.client.healthcoreRole).toBe("zigbee");
    expect(authenticate("zigbee", "wrong").accepted).toBe(false);
    expect(authenticate("unknown", "server-password").accepted).toBe(false);
  });

  test("allows each bridge's existing server topics only when its payload bridge matches", () => {
    expect(authorizePublish("zigbee", "server/devices/values/get", { bridge: "zigbee" })).toBeNull();
    expect(authorizePublish("zigbee", "server/bridge/status", { bridge: "zigbee" })).toBeNull();
    expect(authorizePublish("integrations", "server/integrations/accounts/list", { bridge: "integrations" })).toBeNull();
    expect(authorizePublish("zigbee", "server/devices/values/get", { bridge: "matter" })).toBeInstanceOf(Error);
    expect(authorizePublish("zigbee", "server/devices/values/get", {})).toBeInstanceOf(Error);
    expect(authorizePublish("zigbee", "server/integrations/accounts/list", { bridge: "zigbee" })).toBeInstanceOf(Error);
  });

  test("keeps bridge command and subscription namespaces isolated", () => {
    expect(authorizePublish("server", "server/status")).toBeNull();
    expect(authorizePublish("server", "zigbee/devices/values/set")).toBeNull();
    expect(authorizePublish("zigbee", "zigbee/devices/announced")).toBeNull();
    expect(authorizePublish("zigbee", "matter/devices/values/set")).toBeInstanceOf(Error);
    expect(authorizePublish("zigbee", "server/devices/values/get", "not-json")).toBeInstanceOf(Error);
    expect(authorizeSubscribe("server", "server/#")).toBe(true);
    expect(authorizeSubscribe("zigbee", "zigbee/#")).toBe(true);
    expect(authorizeSubscribe("zigbee", "server/#")).toBe(false);
    expect(authorizeSubscribe("matter", "zigbee/#")).toBe(false);
  });

  test("explicit insecure development mode bypasses authentication and ACLs", () => {
    const development = {
      CONF_environment: "development",
      CONF_allowInsecureDevelopment: true,
    };
    expect(authenticate(undefined, undefined, development).accepted).toBe(true);
    expect(authorizePublish("development", "other/topic")).toBeNull();
    expect(authorizeSubscribe("development", "#")).toBe(true);
  });
});
