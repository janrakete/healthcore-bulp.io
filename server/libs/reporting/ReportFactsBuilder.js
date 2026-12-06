/**
 * Deterministic reporting facts derived from device readings and metadata.
 * Includes numeric statistics, daily event counts, and record-breaking spike
 * days, considering only properties explicitly enabled for reporting.
 *
 * Example: readings for an included "heartRate" property are summarized as
 * min/max/average/count, while an excluded property is omitted.
 */

const common = require("../../../common");

const EVENT_VALUES_INACTIVE = new Set(["0", "false", "off", "no", "inactive", "undetected"]);

class ReportFactsBuilder {
    constructor(toDateString) {
        this.toDateString = toDateString;
}

    /**
     * Computes min/max/avg/count for every property that has numeric readings.
     * Completely sensor-agnostic: works for heartRate, temperature, SpO2, etc.
     * @param {Array<Object>} readings
     * @returns {Object} - keys are property names, values are {min, max, avg, count}
     */
    buildNumericPropertyStats(readings, reportingDefinitions) {
        const buckets = new Map();

        for (const reading of readings) {
            const reportablePropertyName = this.getReportablePropertyName(reading, reportingDefinitions); // Only include properties that are report-relevant (reportingInclude = true)
            if (!reportablePropertyName) {
                continue;
            }

            const value = Number(reading.valueAsNumeric);
            if (!Number.isFinite(value)) {
                continue; // Skip non-numeric properties (e.g. boolean state, strings)
            }

            if (!buckets.has(reportablePropertyName)) {
                buckets.set(reportablePropertyName, { min: value, max: value, sum: value, count: 1 });
            }
            else {
                const bucket  = buckets.get(reportablePropertyName);
                bucket.min    = Math.min(bucket.min, value);
                bucket.max    = Math.max(bucket.max, value);
                bucket.sum   += value;
                bucket.count += 1;
            }
        }

        const stats = {};
        for (const [propertyName, bucket] of buckets.entries()) {
            stats[propertyName] = {
                min:   bucket.min,
                max:   bucket.max,
                avg:   Math.round((bucket.sum / bucket.count) * 100) / 100,
                count: bucket.count
            };
        }

        return stats;
    }

    /**
     * Builds reporting property definitions by device from persisted converter metadata.
     * Requires property.reportingInclude to be explicitly set, otherwise the property is excluded.
     * @param {Array<Object>} devices
     * @returns {Map<number, Map<string, {reportingInclude:boolean,reportingRole:string|null}>>}
     */
    buildReportingPropertyDefinitionsByDevice(devices) {
        const definitionsByDevice = new Map();

        for (const device of devices) {
            const deviceID = Number(device.deviceID);
            const definitions = new Map();

            if (!Number.isFinite(deviceID)) {
                continue;
            }

            let properties = [];
            try {
                properties = JSON.parse(String(device.properties || "[]"));
            }
            catch (error) {
                common.conLog("Report Service: Invalid device properties JSON for deviceID " + deviceID + ": " + error.message, "red");
                definitionsByDevice.set(deviceID, definitions);
                continue;
            }

            if (!Array.isArray(properties)) {
                common.conLog("Report Service: Expected properties array for deviceID " + deviceID, "red");
                definitionsByDevice.set(deviceID, definitions);
                continue;
            }

            for (const property of properties) {
                const propertyName = String(property && property.name || "").trim();
                if (propertyName.length === 0) {
                    continue;
                }

                if (typeof property.reportingInclude !== "boolean") {
                    common.conLog("Report Service: Missing reportingInclude for property '" + propertyName + "' on deviceID " + deviceID, "red");
                    continue;
                }

                definitions.set(propertyName.toLowerCase(), {
                    reportingInclude: property.reportingInclude,
                    reportingRole: typeof property.reportingRole === "string" ? property.reportingRole : null
                });
            }

            definitionsByDevice.set(deviceID, definitions);
        }

        return definitionsByDevice;
    }

    /**
     * Resolves the reporting definition for a reading entry (deviceID + property) from the reportingDefinitions map. Returns null if not found or if reportingInclude is not true.
     * @param {Object} entry
     * @param {Map<number, Map<string, {reportingInclude:boolean,reportingRole:string|null}>>} reportingDefinitions
     * @returns {{reportingInclude:boolean,reportingRole:string|null}|null}
     */
    getReportingPropertyDefinition(entry, reportingDefinitions) {
        const deviceID = Number(entry && entry.deviceID);
        const propertyName = String(entry && entry.property || "").trim().toLowerCase();

        if (!Number.isFinite(deviceID) || propertyName.length === 0) {
            return null;
        }

        const byDevice = reportingDefinitions.get(deviceID);
        if (!byDevice) {
            return null;
        }

        const definition = byDevice.get(propertyName);
        if (!definition || definition.reportingInclude !== true) {
            return null;
        }

        return definition;
    }

    /**
     * Returns the canonical property name when a reading is report-relevant, i.e. reportingInclude is true. Returns null otherwise.
     * @param {Object} entry
     * @param {Map<number, Map<string, {reportingInclude:boolean,reportingRole:string|null}>>} reportingDefinitions
     * @returns {string|null}
     */
    getReportablePropertyName(entry, reportingDefinitions) {
        const definition = this.getReportingPropertyDefinition(entry, reportingDefinitions);
        if (!definition) {
            return null;
        }

        const propertyName = String(entry && entry.property || "").trim();
        if (propertyName.length === 0) {
            return null;
        }

        return propertyName;
    }

    /**
     * Builds daily active-event summaries per report-relevant property, i.e. properties with reportingInclude = true. Each property has a total count, an array of daily counts, and an array of spike days.
     * @param {Array<Object>} readings
     * @param {Map<number, Map<string, {reportingInclude:boolean,reportingRole:string|null}>>} reportingDefinitions
     * @returns {Object}
     */
    buildPropertyDailySummaries(readings, reportingDefinitions) {
        const countersByProperty = new Map();

        for (const reading of readings) {
            const reportablePropertyName = this.getReportablePropertyName(reading, reportingDefinitions);
            if (!reportablePropertyName || !this.isPropertyEventActive(reading)) {
                continue;
            }

            if (!countersByProperty.has(reportablePropertyName)) {
                countersByProperty.set(reportablePropertyName, new Map());
            }

            const dayCounter = countersByProperty.get(reportablePropertyName);
            const day = this.toDateString(reading.dateTimeAsNumeric);
            dayCounter.set(day, (dayCounter.get(day) || 0) + 1);
        }

        const summaries = {};
        const propertyNames = [...countersByProperty.keys()].sort((a, b) => a.localeCompare(b));

        for (const propertyName of propertyNames) {
            const dayCounter    = countersByProperty.get(propertyName);
            const dailyCounts   = [...dayCounter.entries()].map(([date, count]) => ({ date, count })).sort((a, b) => a.date.localeCompare(b.date));
            const spikeDays     = this.buildSpikeDaysFromDailyCounts(dailyCounts);

            summaries[propertyName] = {
                totalCount: dailyCounts.reduce((sum, dayEntry) => sum + dayEntry.count, 0),
                dailyCounts,
                spikeDays
            };
        }

        return summaries;
    }

    /**
     * Builds spike-day records for one property from sorted daily counts, where a spike day is defined as a day with a count greater than any previous day.
     * Each spike day includes the date, count, previous max, and delta to previous max. i.e. the difference between the current count and the previous max.
     * @param {Array<{date:string,count:number}>} dailyCounts
     * @returns {Array<{date:string,count:number,previousMax:number,deltaToPreviousMax:number}>}
     */
    buildSpikeDaysFromDailyCounts(dailyCounts) {
        const spikeDays = [];
        let previousMax = -1;

        for (const dayEntry of dailyCounts) {
            if (previousMax >= 0 && dayEntry.count > previousMax) {
                spikeDays.push({
                    date:                   dayEntry.date,
                    count:                  dayEntry.count,
                    previousMax:            previousMax,
                    deltaToPreviousMax:     dayEntry.count - previousMax
                });
            }

            if (dayEntry.count > previousMax) {
                previousMax = dayEntry.count;
            }
        }

        return spikeDays;
    }

    /**
     * Flattens spike findings across all properties. Each finding includes the property name, date, count, previous max, and delta to previous max.
     * The findings are sorted by date ascending, then by property name ascending.
     * @param {Object} propertyDailySummaries
     * @returns {Array<{property:string,date:string,count:number,previousMax:number,deltaToPreviousMax:number}>}
     */
    buildSpikeFindingsFromDailySummaries(propertyDailySummaries) {
        const findings = [];

        for (const [property, summary] of Object.entries(propertyDailySummaries)) {
            if (!summary || !Array.isArray(summary.spikeDays)) {
                continue;
            }

            for (const spike of summary.spikeDays) {
                findings.push({
                    property,
                    date:               spike.date,
                    count:              spike.count,
                    previousMax:        spike.previousMax,
                    deltaToPreviousMax: spike.deltaToPreviousMax
                });
            }
        }

        return findings.sort((a, b) => {
            const byDate = a.date.localeCompare(b.date);
            if (byDate !== 0) {
                return byDate;
            }
            return a.property.localeCompare(b.property);
        });
    }

    /**
     * Returns true when a reading represents an active event for reporting.
     * A reading is considered active if its numeric value is greater than 0, or if its text value is not in the set of inactive values.
     * @param {Object} entry
     * @returns {boolean}
     */
    isPropertyEventActive(entry) {
        if (!entry) {
            return false;
        }

        const numeric = Number(entry.valueAsNumeric);
        if (Number.isFinite(numeric)) {
            return numeric > 0;
        }

        const textValue = String(entry.value || "").trim().toLowerCase();
        if (textValue.length === 0) {
            return false;
        }

        return !EVENT_VALUES_INACTIVE.has(textValue);
    }

 }

module.exports = ReportFactsBuilder;
