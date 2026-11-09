/**
 * =============================================================================================
 * Converter for the TP-Link Tapo L535E Matter color bulb
 * =======================================================
 */
const { ConverterStandard } = require("./ConverterStandard.js");

class ConverterTapoL535E extends ConverterStandard {
    static productName = "Tapo L535E";
    static priority = 10; // Prefer this model-specific converter over the generic color lamp converter.

    /**
     * Checks the device identity and required Matter color-control capabilities.
     * @param {object} node - The Matter node to check.
     * @returns {boolean} True if the node is a supported Tapo L535E.
     */
    static supportsNode(node) {
        const endpoints = [...node.endpoints];
        const hasTapoIdentity = endpoints.some((endpoint) => {
            const basicInformation  = endpoint.state?.basicInformation;

            // The lamp reports vendor "Tapo" and the generic name "Smart Multicolor Bulb", so the IDs (vendor 5010 = TP-Link, product 769) identify it reliably
            if (basicInformation?.vendorId === 5010 && basicInformation?.productId === 769) {
                return true;
            }

            const vendorName        = basicInformation?.vendorName;
            const productName       = basicInformation?.productName;

            if (typeof vendorName !== "string" || typeof productName !== "string") {
                return false;
            }

            return /tp-link|tapo/i.test(vendorName) && /l535e/i.test(productName);
        });
        const hasRequiredClusters = endpoints.some((endpoint) => {
            const behaviors     = endpoint.behaviors;
            const onOff         = behaviors.forCluster(6);
            const levelControl  = behaviors.forCluster(8);
            const colorControl  = behaviors.forCluster(768);

            if (!onOff || !levelControl || !colorControl) {
                return false;
            }

            const colorElements = behaviors.elementsOf(colorControl);
            return ["currentHue", "currentSaturation", "colorTemperatureMireds"].every(attribute => colorElements.attributes.has(attribute)) &&
                ["moveToHue", "moveToSaturation", "moveToColorTemperature"].every(command => colorElements.commands.has(command));
        });

        return hasTapoIdentity && hasRequiredClusters;
    }

    constructor() {
        super();

        this.powerType  = "MAINS";

        // The helper methods are inherited, but not the standard properties: only what the lamp provides is defined below (no sensors, no battery)
        this.properties = {};

        this.attributeConversions = [
            {
                clusterId:      8,
                attributeName:  "currentLevel",
                property:       "brightness",
                fromMatter:     value => Math.round(Number(value) * 1000 / 254) / 10,
                toMatter:       value => Math.round(value * 254 / 100),
                minimum:        0,
                maximum:        100,
                write: {
                    client:         "levelControl",
                    commandName:    "moveToLevelWithOnOff",
                    createArgs:     level => [{ level, transitionTime: 0, optionsMask: 0, optionsOverride: 0 }]
                }
            },
            {
                clusterId:      768,
                attributeName:  "currentHue",
                property:       "hue",
                fromMatter:     value => Math.round(Number(value) * 3600 / 254) / 10,
                toMatter:       value => Math.round(value * 254 / 360),
                minimum:        0,
                maximum:        360,
                write: {
                    client:         "colorControl",
                    commandName:    "moveToHue",
                    createArgs:     hue => [{ hue, direction: 0, transitionTime: 0, optionsMask: 0, optionsOverride: 0 }]
                }
            },
            {
                clusterId:      768,
                attributeName:  "currentSaturation",
                property:       "saturation",
                fromMatter:     value => Math.round(Number(value) * 1000 / 254) / 10,
                toMatter:       value => Math.round(value * 254 / 100),
                minimum:        0,
                maximum:        100,
                write: {
                    client:         "colorControl",
                    commandName:    "moveToSaturation",
                    createArgs:     saturation => [{ saturation, transitionTime: 0, optionsMask: 0, optionsOverride: 0 }]
                }
            },
            {
                clusterId:      768,
                attributeName:  "colorTemperatureMireds",
                property:       "colorTemperature",
                fromMatter:     value => Number(value) > 0 ? Math.round(1000000 / Number(value)) : undefined,
                toMatter:       value => Math.round(1000000 / value),
                minimum:        2500,
                maximum:        6500,
                write: {
                    client:         "colorControl",
                    commandName:    "moveToColorTemperature",
                    createArgs:     colorTemperatureMireds => [{
                        colorTemperatureMireds,
                        transitionTime: 0,
                        optionsMask: 0,
                        optionsOverride: 0
                    }]
                }
            }
        ];

        // EP 1: Power (onOff, Matter cluster 6, onOff)
        this.properties["onOff"] = {};
        this.properties["onOff"]["onOff"] = {
            name:               "power",
            reportingInclude:   true,
            reportingRole:      "actuator",
            standard:           false,
            notify:             false,
            read:               true,
            write:              true,
            anyValue:           ["on", "off"],
            valueType:          "Options"
        };

        this.properties["levelControl"] = {};
        this.properties["levelControl"]["currentLevel"] = {
            name:               "brightness",
            reportingInclude:   true,
            reportingRole:      "actuator",
            standard:           false,
            notify:             false,
            read:               true,
            write:              true,
            anyValue:           0,
            valueType:          "Numeric"
        };

        this.properties["colorControl"] = {};
        this.properties["colorControl"]["currentHue"] = {
            name:               "hue",
            reportingInclude:   true,
            reportingRole:      "actuator",
            standard:           false,
            notify:             false,
            read:               true,
            write:              true,
            anyValue:           0,
            valueType:          "Numeric"
        };
        this.properties["colorControl"]["currentSaturation"] = {
            name:               "saturation",
            reportingInclude:   true,
            reportingRole:      "actuator",
            standard:           false,
            notify:             false,
            read:               true,
            write:              true,
            anyValue:           0,
            valueType:          "Numeric"
        };
        this.properties["colorControl"]["colorTemperatureMireds"] = {
            name:               "colorTemperature",
            reportingInclude:   true,
            reportingRole:      "sensor",
            standard:           false,
            notify:             false,
            read:               true,
            write:              true,
            anyValue:           0,
            valueType:          "Numeric"
        };
    }

    get(property, anyValue, data = {}) {
        if (!property || property.read === false) {
            return undefined;
        }

        const propertyName = property.name.replace(/_endpoint_\d+$/, "");
        const attribute = this.attributeConversions.find(candidate => candidate.property === propertyName);
        if (attribute) {
            const value = attribute.fromMatter(anyValue);
            if (value === undefined) {
                return undefined;
            }
            return {
                value,
                valueAsNumeric: value,
                valueType: "number",
                endpointId: data.endpointId || 1
            };
        }

        return this.getPower(property, anyValue, data);
    }

    set(property, anyValue) {
        const propertyName = property?.name.replace(/_endpoint_\d+$/, "");
        const attribute = this.attributeConversions.find(candidate =>
            candidate.property === propertyName && candidate.write
        );
        if (attribute) {
            const numericValue = this.numericValue(anyValue, propertyName, attribute.minimum, attribute.maximum);
            const rawValue = attribute.toMatter(numericValue);
            return {
                client:         attribute.write.client,
                commandName:    attribute.write.commandName,
                args:           attribute.write.createArgs(rawValue),
                clusterId:      attribute.clusterId,
                attributeName:  attribute.attributeName,
                attributeValue: rawValue
            };
        }

        return this.setPower(property, anyValue);
    }

    /**
     * Converts a requested value to a number and validates its supported range.
     * @param {number|string} value - The requested value.
     * @param {string} property - The property name for error messages.
     * @param {number} minimum - The minimum allowed value.
     * @param {number} maximum - The maximum allowed value.
     * @returns {number} The validated numeric value.
     * @throws {Error} If the value is not numeric or outside the supported range.
     */
    numericValue(value, property, minimum, maximum) {
        if (typeof value !== "number" && typeof value !== "string") {
            throw new Error("Matter " + property + " must be a number between " + minimum + " and " + maximum);
        }

        const numericValue = Number(value);
        if (!Number.isFinite(numericValue) || numericValue < minimum || numericValue > maximum) {
            throw new Error("Matter " + property + " must be a number between " + minimum + " and " + maximum);
        }
        return numericValue;
    }
}

module.exports = { ConverterTapoL535E };
