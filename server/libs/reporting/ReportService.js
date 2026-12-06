/**
 * =============================================================================================
 * Report Service - generates and stores reports for individuals based on device readings
 * ======================================================================================
 * Builds deterministic facts from an individual's assigned devices and alerts,
 * optionally asks the LLM engine for a summary, and stores each report.
 *
 * Example: generateAndStoreReports("2026-11-18") creates and persists a report
 * for each individual using the default daily time window.
 */

const appConfig     = require("../../../config");
const common        = require("../../../common");

const { reportLanguageNormalize, reportNoDataSummaryGet } = require("./reportLanguage");
const reportData         = require("./reportData");
const reportTime         = require("./reportTime");
const ReportFactsBuilder = require("./ReportFactsBuilder");

class ReportService {
    /**
     * @param {Object} llmEngine - Engine with generateReport(facts) method.
     */
    constructor(llmEngine) {
        this.llmEngine = llmEngine;
        this.reportFactsBuilder = new ReportFactsBuilder(reportTime.toDateString);
    }

    /**
     * Generates and stores reports for all individuals for an explicit time window.
     * @param {string} [reportDate] - Optional storage label (YYYY-MM-DD).
     * @returns {Promise<Array<Object>>}
     */
    async generateAndStoreReports(reportDate, options = {}) {
        const range             = this.resolveRange(options.startDateTime, options.endDateTime);
        const targetDate        = reportDate || this.toDateString(range.startUnix);
        const requestedLanguage = options.language || appConfig.CONF_language;
        const reportLanguage    = reportLanguageNormalize(requestedLanguage);
        const individuals       = reportData.individualsGet();

        const reports = [];

        for (const individual of individuals) {
            const facts = this.buildFactsForIndividual(individual, targetDate, range);

            let summaryText     = reportNoDataSummaryGet(reportLanguage);
            let modelName       = null;

            if (facts.totalReadings > 0 && this.llmEngine && typeof this.llmEngine.generateReport === "function") { // Only generate report if there are readings and the LLM engine is available
                try {
                    summaryText = await this.llmEngine.generateReport(facts, { language: reportLanguage });
                    modelName   = this.llmEngine.getModelPath();
                }
                catch (error) {
                    common.conLog("Report Service: LLM generation failed for individual " + individual.individualID + ": " + error.message, "red");
                }
            }

            reportData.reportUpsert(individual.individualID, targetDate, facts, summaryText, modelName, reportLanguage);

            reports.push({
                individualID:           individual.individualID,
                reportDate:             targetDate,
                windowStart:            reportTime.toIso(range.startUnix),
                windowEnd:              reportTime.toIso(range.endUnix),
                reportLanguage,
                totalReadings:          facts.totalReadings,
                summaryText,
                modelName
            });
        }

        common.conLog("Report Service: Generated " + reports.length + " reports for " + targetDate, "gre");
        return reports;
    }

    /**
     * Creates deterministic facts from device readings for one individual and one explicit time window.
     * @param {Object} individual
     * @param {string} reportDate
     * @param {{startUnix:number,endUnix:number}} range
     * @param {Object} [options]
     * @returns {Object}
     */
    buildFactsForIndividual(individual, reportDate, range, options = {}) {
        const devices       = reportData.assignedDevicesGet(individual);
        const deviceIDs     = devices
            .map((device) => Number(device.deviceID))
            .filter((id) => Number.isFinite(id) && id > 0);
        const alertRange    = options.alertsInRange ? range : null;
        const alerts        = reportData.alertsGet(individual.individualID, alertRange, individual.roomID);
        const inactivityFindings = reportData.inactivityFindingsGet(
            individual.individualID,
            range,
            individual.roomID
        );

        if (deviceIDs.length === 0) {
            return {
                individual,
                reportDate,
                windowStart:            reportTime.toIso(range.startUnix),
                windowEnd:              reportTime.toIso(range.endUnix),
                totalReadings:          0,
                firstActivity:          null,
                lastActivity:           null,
                roomActivity:           [],
                topProperties:          [],
                numericPropertyStats:   {},
                propertyDailySummaries: {},
                propertySpikeFindings:  [],
                inactivityFindings,
                alerts,
                devices:                []
            };
        }

        const readings      = reportData.readingsGet(deviceIDs, range);

        const firstReading  = readings[0] || null;
        const lastReading   = readings[readings.length - 1] || null;

        const roomNamesById         = reportData.roomNamesByIdGet(devices);
        const reportingDefinitions  = this.reportFactsBuilder.buildReportingPropertyDefinitionsByDevice(devices);
        const roomActivityCounter   = new Map();
        const propertyCounter       = new Map();

        for (const reading of readings) {
            const roomName = roomNamesById.get(Number(reading.roomID));
            roomActivityCounter.set(roomName, (roomActivityCounter.get(roomName) || 0) + 1);

            const reportablePropertyName = this.reportFactsBuilder.getReportablePropertyName(reading, reportingDefinitions);
            if (reportablePropertyName) {
                propertyCounter.set(reportablePropertyName, (propertyCounter.get(reportablePropertyName) || 0) + 1);
            }
        }

        const propertyDailySummaries    = this.reportFactsBuilder.buildPropertyDailySummaries(readings, reportingDefinitions);
        const propertySpikeFindings     = this.reportFactsBuilder.buildSpikeFindingsFromDailySummaries(propertyDailySummaries);

        return {
            individual,
            reportDate,
            windowStart:                reportTime.toIso(range.startUnix),
            windowEnd:                  reportTime.toIso(range.endUnix),
            totalReadings:              readings.length,
            firstActivity:              firstReading ? reportTime.toIso(firstReading.dateTimeAsNumeric) : null,
            lastActivity:               lastReading ? reportTime.toIso(lastReading.dateTimeAsNumeric) : null,
            roomActivity:               this.mapToSortedArray(roomActivityCounter),
            topProperties:              this.mapToSortedArray(propertyCounter).slice(0, appConfig.CONF_reportingTopPropertiesCount),
            numericPropertyStats:       this.reportFactsBuilder.buildNumericPropertyStats(readings, reportingDefinitions),
            propertyDailySummaries,
            propertySpikeFindings,
            inactivityFindings,
            alerts,
            devices: devices.map((device) => ({
                deviceID: device.deviceID,
                name: device.name,
                productName: device.productName,
                roomID: device.roomID
            }))
        };
    }

    /**
     * Resolves a usable [start,end) unix range in milliseconds from optional ISO date-time strings.
     * @param {string|undefined} startDateTime
     * @param {string|undefined} endDateTime
     * @returns {{startUnix:number, endUnix:number}}
     */
    resolveRange(startDateTime, endDateTime) {
        return reportTime.resolveRange(startDateTime, endDateTime);
    }

    /**
     * Converts Unix milliseconds to YYYY-MM-DD string
     * @param {number|string} unixTime
     * @returns {string}
     */
    toDateString(unixTime) {
        return reportTime.toDateString(unixTime);
    }

    /**
     * Converts a map of counters to a sorted array of objects
     * @param {Map<string, number>} counter
     * @returns {Array<{name:string,count:number}>}
     */
    mapToSortedArray(counter) {
        return [...counter.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
    }
}

module.exports = ReportService;
