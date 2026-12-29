const fs = require("fs");
const path = require("path");
const tls = require("tls");
const { securityConfigErrors } = require("../../../config");

const secureConfig = {
  CONF_environment: "production",
  CONF_allowInsecureDevelopment: false,
  CONF_apiKey: "a".repeat(32),
  CONF_brokerUsername: "server",
  CONF_brokerPassword: "different-password",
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
      CONF_brokerPassword: "",
      CONF_brokerAddress: "mqtt://localhost:9999",
      CONF_tlsPath: "",
      CONF_corsURL: ["*"],
    }, "production");
    expect(errors.join(" ")).toMatch(/CONF_apiKey/);
    expect(errors.join(" ")).toMatch(/CONF_brokerPassword/);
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
});
