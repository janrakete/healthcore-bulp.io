/**
 * =============================================================================================
 * Standard converter for Matter attributes
 * =========================================
 */

class ConverterStandard {
    constructor() {
        this.powerType = "?";

        this.properties = {};
        this.clusterNamesById = {
            6: "onOff",
            8: "levelControl",
            47: "powerSource",
            768: "colorControl",
            1026: "temperatureMeasurement",
            1027: "pressureMeasurement",
            1029: "relativeHumidityMeasurement",
            1030: "occupancySensing"
        };
    }

    /**
     * Generates the properties for the specified endpoints, including secondary endpoints if provided.
     * @param {*[]} endpointIds - An array of endpoint IDs for which to generate properties.
     * @returns {object} An object containing the properties for the specified endpoints.
     */
    propertiesForEndpoints(endpointIds) {
        const properties = {};
        const secondaryEndpointIds = [...new Set(endpointIds)].filter(endpointId => endpointId > 1); // Filter out the primary endpoint (1) to get only secondary endpoints

        for (const [cluster, attributes] of Object.entries(this.properties)) {
            properties[cluster] = {};
            for (const [attribute, property] of Object.entries(attributes)) {
                properties[cluster][attribute] = { ...property };
            }
        }

        for (const endpointId of secondaryEndpointIds) { // Generate properties for secondary endpoints
            for (const [cluster, attributes] of Object.entries(this.properties)) {
                for (const [attribute, property] of Object.entries(attributes)) {
                    const name = property.name + "_endpoint_" + endpointId;
                    properties[cluster][attribute + "_endpoint_" + endpointId] = { ...property, name };
                }
            }
        }

        return properties;
    }

    /**
     * Gets all readable attributes of this converter, grouped by Matter cluster ID.
     * Derived from the properties (and the cluster names), so a new property or a new converter
     * is read automatically and no separate list needs to be maintained.
     * @returns {Array<[number, string[]]>} An array of [clusterId, attributeNames].
     */
    readableAttributes() {
        const result = [];

        for (const [clusterName, attributes] of Object.entries(this.properties)) {
            const clusterId = Object.keys(this.clusterNamesById).find(id => this.clusterNamesById[id] === clusterName);
            if (clusterId === undefined) { // cluster is not registered in clusterNamesById, so it cannot be mapped to a Matter cluster ID
                continue;
            }

            const attributeNames = Object.entries(attributes).filter(([attributeName, property]) => property.read !== false).map(([attributeName, property]) => attributeName);
            if (attributeNames.length > 0) {
                result.push([Number(clusterId), attributeNames]);
            }
        }

        return result;
    }

    getPropertyByAttribute(clusterId, attributeName) {
        const clusterName = this.clusterNamesById[clusterId];
        const attributes = this.properties[clusterName];
        if (!attributes) {
            return undefined;
        }

        const normalizedAttributeName = String(attributeName).toLowerCase();
        const attribute = Object.keys(attributes).find(name => name.toLowerCase() === normalizedAttributeName);
        return attribute ? attributes[attribute] : undefined;
    }

    getPropertyByName(name) {
        const baseName = String(name).replace(/_endpoint_\d+$/, "");
        for (const attributes of Object.values(this.properties)) {
            for (const property of Object.values(attributes)) {
                if (property.name === baseName) {
                    return property;
                }
            }
        }
        return undefined;
    }

    /**
     * Converts a Matter value to a Healthcore value. A converter overrides this method for its properties.
     * @param {object} property - The property that was read.
     * @param {*} anyValue - The raw Matter value.
     * @param {object} data - Additional data, e.g. the endpoint ID.
     * @returns {object|undefined} The converted value, or `undefined` if the property is unknown.
     */
    get(property, anyValue, data = {}) {
        return undefined;
    }

    /**
     * Converts a value to a Matter write command. A converter overrides this method for its writable properties.
     * @param {object} property - The property to write.
     * @param {*} anyValue - The requested value.
     * @returns {{client: string, commandName: string, args: Array, clusterId: number, attributeName: string, attributeValue: *}|undefined}
     *   The command to send (`client` is the cluster name from `clusterNamesById`, e.g. "onOff", whose Matter client the bridge loads automatically),
     *   or `undefined` if the property is not writable.
     */
    set(property, anyValue) {
        return undefined;
    }

    /**
     * Helper for converters that define the "power" property (onOff cluster): converts the Matter value to "on" / "off".
     * @param {object} property - The power property.
     * @param {*} anyValue - The raw Matter value.
     * @param {object} data - Additional data, e.g. the endpoint ID.
     * @returns {object|undefined} The converted value, or `undefined` if the property is not a readable power property.
     */
    getPower(property, anyValue, data = {}) {
        if (!property || property.read === false || property.name.replace(/_endpoint_\d+$/, "") !== "power") {
            return undefined;
        }

        const value = Boolean(anyValue) ? "on" : "off";
        return {
            value,
            valueAsNumeric: Number(value === "on"),
            valueType: "string",
            endpointId: data.endpointId || 1
        };
    }

    /**
     * Helper for converters that define the "power" property (onOff cluster): converts "on" / "off" to a Matter command.
     * @param {object} property - The power property.
     * @param {*} anyValue - The requested value.
     * @returns {object|undefined} The command to send, or `undefined` if the property is not a writable power property.
     */
    setPower(property, anyValue) {
        if (!property || property.write !== true || property.name.replace(/_endpoint_\d+$/, "") !== "power") {
            return undefined;
        }

        const commandName = anyValue === "on" || anyValue === true || anyValue === 1 ? "on" :
            anyValue === "off" || anyValue === false || anyValue === 0 ? "off" : undefined;
        if (!commandName) {
            throw new Error("Expected power 'on' or 'off'");
        }

        return {
            client: "onOff",
            commandName,
            args: [],
            clusterId: 6,
            attributeName: "onOff",
            attributeValue: commandName === "on"
        };
    }

}

module.exports = { ConverterStandard };