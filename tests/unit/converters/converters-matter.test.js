const { ConverterStandard } = require("../../../bridge-matter/converters/ConverterStandard");
const { ConverterBulpColorLamp } = require("../../../bridge-matter/converters/ConverterBulpColorLamp");
const { ConverterTapoL535E } = require("../../../bridge-matter/converters/ConverterTapoL535E");
const { Converters } = require("../../../bridge-matter/converters");

test("converter manager returns the standard Matter converter", () => {
  const converters = new Converters();

  expect(converters.find(ConverterStandard.productName)).toBeInstanceOf(ConverterStandard);
  expect(converters.find("unknown product")).toBeUndefined();
});

test("converter manager detects the Bulp lamp by its Matter clusters", () => {
  const converters = new Converters();
  const node = {
    endpoints: [{
      behaviors: {
        forCluster: clusterId => [6, 8, 768].includes(clusterId) ? {} : undefined,
        elementsOf: () => ({
          attributes: new Set(["currentHue", "currentSaturation", "colorTemperatureMireds"]),
          commands: new Set(["moveToHue", "moveToSaturation"])
        })
      }
    }]
  };

  expect(converters.findForNode(node)).toBeInstanceOf(ConverterBulpColorLamp);
  expect(converters.findForNode({ endpoints: [] })).toBeInstanceOf(ConverterStandard);
});

test("converter manager selects the Tapo L535E converter ahead of the generic color lamp", () => {
  const converters = new Converters();
  const node = {
    endpoints: [{
      state: {
        basicInformation: {
          vendorName: "TP-Link",
          productName: "Tapo L535E"
        }
      },
      behaviors: {
        forCluster: clusterId => [6, 8, 768].includes(clusterId) ? {} : undefined,
        elementsOf: () => ({
          attributes: new Set(["currentHue", "currentSaturation", "colorTemperatureMireds"]),
          commands: new Set(["moveToHue", "moveToSaturation", "moveToColorTemperature"])
        })
      }
    }]
  };

  expect(converters.findForNode(node)).toBeInstanceOf(ConverterTapoL535E);

  node.endpoints[0].state.basicInformation = { vendorName: "Tapo", productName: "Smart Multicolor Bulb", vendorId: 5010, productId: 769 }; // identity as reported by the real lamp
  expect(converters.findForNode(node)).toBeInstanceOf(ConverterTapoL535E);
});

test("the Matter base converter defines no properties on its own", () => {
  const base = new ConverterStandard();

  expect(base.properties).toEqual({});
  expect(base.readableAttributes()).toEqual([]);
  expect(new ConverterTapoL535E().properties).not.toHaveProperty("temperatureMeasurement");
  expect(new ConverterBulpColorLamp().properties).not.toHaveProperty("powerSource");
});

describe("Matter ConverterStandard", () => {
  test("derives the readable attributes from the properties of a specific converter, skipping unreadable or unknown ones", () => {
    const lamp = new ConverterBulpColorLamp();
    expect(lamp.readableAttributes()).toEqual([
      [6, ["onOff"]],
      [8, ["currentLevel"]],
      [768, ["currentHue", "currentSaturation", "colorTemperatureMireds"]]
    ]);

    lamp.properties["onOff"]["onOff"].read = false;
    lamp.properties["unknownCluster"] = { someAttribute: { name: "some", read: true } };
    const clusterIds = lamp.readableAttributes().map(([clusterId]) => clusterId);
    expect(clusterIds).not.toContain(6);
    expect(clusterIds).toHaveLength(2);
  });

  test("converts the power attribute for converters that define it", () => {
    const lamp = new ConverterBulpColorLamp();
    expect(lamp.get(lamp.getPropertyByAttribute(6, "onOff"), false).value).toBe("off");
    expect(lamp.get(lamp.getPropertyByAttribute(6, "onOff"), true).value).toBe("on");
    expect(lamp.set(lamp.getPropertyByAttribute(6, "onOff"), "on").commandName).toBe("on");
    expect(() => lamp.set(lamp.getPropertyByAttribute(6, "onOff"), "dim")).toThrow();
  });

  test("ignores unsupported Matter attributes", () => {
    const lamp = new ConverterBulpColorLamp();
    expect(lamp.getPropertyByAttribute(1026, "measuredValue")).toBeUndefined();
    expect(lamp.getPropertyByAttribute(8, "unknownAttribute")).toBeUndefined();
  });

  test("keeps attribute values distinct across Matter endpoints", () => {
    const lamp = new ConverterBulpColorLamp();
    const property = lamp.getPropertyByAttribute(6, "onOff");
    expect(lamp.get(property, true, { endpointId: 2 }).endpointId).toBe(2);
    expect(lamp.propertiesForEndpoints([1, 2]).onOff.onOff_endpoint_2.name).toBe("power_endpoint_2");
  });
});
describe("Matter Bulp color lamp converter", () => {
  const converter = new ConverterBulpColorLamp();

  test("converts brightness, hue, saturation, and color temperature", () => {
    expect(converter.get(converter.getPropertyByAttribute(8, "currentLevel"), 127).value).toBe(50);
    expect(converter.get(converter.getPropertyByAttribute(768, "currentHue"), 127).value).toBe(180);
    expect(converter.get(converter.getPropertyByAttribute(768, "currentSaturation"), 127).value).toBe(50);
    expect(converter.get(converter.getPropertyByAttribute(768, "colorTemperatureMireds"), 250).value).toBe(4000);
  });

  test("declares brightness and color controls as readable and writable", () => {
    expect(converter.properties.levelControl.currentLevel).toMatchObject({ read: true, write: true });
    expect(converter.properties.colorControl.currentHue).toMatchObject({ read: true, write: true });
    expect(converter.properties.colorControl.currentSaturation).toMatchObject({ read: true, write: true });
    expect(converter.properties.colorControl.colorTemperatureMireds).toMatchObject({ read: true, write: false });
  });

  test("rejects brightness values outside the supported range", () => {
    expect(() => converter.set(converter.getPropertyByName("brightness"), 101)).toThrow("between 0 and 100");
  });

  test.each([
    ["brightness", 50, 8, "currentLevel", 127],
    ["hue", 180, 768, "currentHue", 127],
    ["saturation", 50, 768, "currentSaturation", 127]
  ])("uses matching Matter read and write scales for %s", (property, value, clusterId, attributeName, rawValue) => {
    const metadata = converter.getPropertyByName(property);
    const command = converter.set(metadata, value);
    expect(command.attributeValue).toBe(rawValue);
    expect(
      converter.get(converter.getPropertyByAttribute(clusterId, attributeName), command.attributeValue).value
    ).toBe(value);
  });
});

describe("Matter Tapo L535E converter", () => {
  const converter = new ConverterTapoL535E();

  test("converts and writes color temperature in Kelvin", () => {
    const property = converter.getPropertyByName("colorTemperature");
    const command = converter.set(property, 4000);

    expect(converter.properties.colorControl.colorTemperatureMireds.write).toBe(true);
    expect(command).toMatchObject({
      client: "colorControl",
      commandName: "moveToColorTemperature",
      clusterId: 768,
      attributeName: "colorTemperatureMireds",
      attributeValue: 250
    });
    expect(command.args).toEqual([{
      colorTemperatureMireds: 250,
      transitionTime: 0,
      optionsMask: 0,
      optionsOverride: 0
    }]);
    expect(converter.get(property, command.attributeValue).value).toBe(4000);
  });

  test("rejects color temperatures outside the bulb's supported range", () => {
    const property = converter.getPropertyByName("colorTemperature");

    expect(() => converter.set(property, 2499)).toThrow("between 2500 and 6500");
    expect(() => converter.set(property, 6501)).toThrow("between 2500 and 6500");
  });
});