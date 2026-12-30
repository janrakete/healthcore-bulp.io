const fs = require("fs");
const path = require("path");
const tls = require("tls");
const { securityConfigErrors } = require("../../../config");

const secureConfig = {
  CONF_environment: "production",
  CONF_allowInsecureDevelopment: false,
  CONF_apiKey: "a".repeat(32),
  CONF_apiAuthJwtSecret: "b".repeat(32),
  CONF_apiAuthJwtSessionHours: 8,
  CONF_usersAuthLoginAttemptsMax: 10,
  CONF_usersAuthLoginTimeWindowMinutes: 15,
  CONF_usersPasswordLengthMin: 12,
  CONF_brokerPasswordServer: "server-password",
  CONF_brokerPasswordZigBee: "zigbee-password",
  CONF_brokerPasswordMatter: "matter-password",
  CONF_brokerPasswordBluetooth: "bluetooth-password",
  CONF_brokerPasswordLoRa: "lora-password",
  CONF_brokerPasswordHTTP: "http-password",
  CONF_brokerPasswordIntegrations: "integrations-password",
  CONF_brokerAddress: "mqtts://localhost:9999",
  CONF_corsURL: [],
  CONF_tlsPath: path.join(path.parse(process.cwd()).root, "outside-healthcore"),
};

describe("security configuration", () => {
  beforeEach(() => {
    jest.spyOn(fs, "realpathSync").mockImplementation(file => file);
    jest.spyOn(fs, "readFileSync").mockReturnValue(Buffer.from("test"));
    jest.spyOn(tls, "createSecureContext").mockReturnValue({});
  });

  afterEach(() => jest.restoreAllMocks());

  test("accepts a secure configuration without browser origins", () => {
    expect(securityConfigErrors(secureConfig, "production")).toEqual([]);
  });

  test("rejects incomplete production settings without exposing secrets", () => {
    const errors = securityConfigErrors({
      ...secureConfig,
      CONF_apiKey: "short-secret",
      CONF_brokerPasswordServer: "",
      CONF_brokerAddress: "mqtt://localhost:9999",
      CONF_tlsPath: "",
      CONF_corsURL: ["*"],
    }, "production");
    expect(errors.join(" ")).toMatch(/CONF_apiKey/);
    expect(errors.join(" ")).toMatch(/MQTT process password/);
    expect(errors.join(" ")).toMatch(/CONF_brokerAddress/);
    expect(errors.join(" ")).toMatch(/CONF_tlsPath/);
    expect(errors.join(" ")).toMatch(/CONF_corsURL/);
    expect(errors.join(" ")).not.toContain("short-secret");
  });

  test("development requires an explicit opt-in and production cannot use it", () => {
    const dev = { ...secureConfig, CONF_environment: "development", CONF_apiKey: "", CONF_allowInsecureDevelopment: true, CONF_tlsPath: "", CONF_brokerAddress: "mqtt://localhost:9999" };
    expect(securityConfigErrors(dev, "development")).toEqual([]);
    expect(securityConfigErrors({ ...dev, CONF_allowInsecureDevelopment: false }, "development").join(" ")).toMatch(/CONF_apiKey/);
    expect(securityConfigErrors(dev, "production").join(" ")).toMatch(/CONF_allowInsecureDevelopment/);
    expect(securityConfigErrors({ ...dev, CONF_runtimeProduction: true }, "development").join(" ")).toMatch(/CONF_allowInsecureDevelopment/);
    expect(securityConfigErrors({ ...dev, CONF_environment: "invalid" }, "development").join(" ")).toMatch(/CONF_environment/);
  });

  test("rejects certificates inside the repository or invalid certificate pairs", () => {
    expect(securityConfigErrors({ ...secureConfig, CONF_tlsPath: process.cwd() }, "production").join(" ")).toMatch(/CONF_tlsPath/);
    tls.createSecureContext.mockImplementation(() => { throw new Error("bad key"); });
    expect(securityConfigErrors(secureConfig, "production").join(" ")).toMatch(/CONF_tlsPath/);
  });

  test("requires a host in the MQTT broker URL", () => {
    expect(securityConfigErrors({ ...secureConfig, CONF_brokerAddress: "mqtts:" }, "production").join(" ")).toMatch(/CONF_brokerAddress/);
  });

  test("requires distinct MQTT passwords for all processes", () => {
    const config = { ...secureConfig, CONF_brokerPasswordHTTP: secureConfig.CONF_brokerPasswordServer };
    expect(securityConfigErrors(config, "production").join(" ")).toMatch(/MQTT process passwords/);
  });

  test("requires a separate user session secret", () => {
    for (const secret of ["", "short", secureConfig.CONF_apiKey]) {
      expect(securityConfigErrors({ ...secureConfig, CONF_apiAuthJwtSecret: secret }, "production").join(" ")).toMatch(/CONF_apiAuthJwtSecret/);
    }
  });

  test("requires a positive whole session duration in all environments", () => {
    for (const hours of [undefined, 0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
      const config = { ...secureConfig, CONF_environment: "development", CONF_allowInsecureDevelopment: true, CONF_apiAuthJwtSessionHours: hours };
      expect(securityConfigErrors(config, "development").join(" ")).toMatch(/CONF_apiAuthJwtSessionHours/);
    }
  });

  test("requires a whole password minimum between 1 and 72 in all environments", () => {
    for (const length of [undefined, 0, -1, 1.5, 73, NaN, Infinity]) {
      const config = { ...secureConfig, CONF_environment: "development", CONF_allowInsecureDevelopment: true, CONF_usersPasswordLengthMin: length };
      expect(securityConfigErrors(config, "development").join(" ")).toMatch(/CONF_usersPasswordLengthMin/);
    }
  });

  test("requires a positive whole login time window in all environments", () => {
    for (const minutes of [undefined, 0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
      const config = { ...secureConfig, CONF_environment: "development", CONF_allowInsecureDevelopment: true, CONF_usersAuthLoginTimeWindowMinutes: minutes };
      expect(securityConfigErrors(config, "development").join(" ")).toMatch(/CONF_usersAuthLoginTimeWindowMinutes/);
    }
  });

  test("requires a positive whole maximum for login attempts in all environments", () => {
    for (const attempts of [undefined, 0, -1, 1.5, NaN, Infinity]) {
      const config = { ...secureConfig, CONF_environment: "development", CONF_allowInsecureDevelopment: true, CONF_usersAuthLoginAttemptsMax: attempts };
      expect(securityConfigErrors(config, "development").join(" ")).toMatch(/CONF_usersAuthLoginAttemptsMax/);
    }
  });
});
