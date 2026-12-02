/**
 * =============================================================================================
 * Report Time Utilities
 * =====================
 * Resolves report time windows and converts between Unix milliseconds and
 * date/ISO strings.
 *
 * Example: resolveRange() returns yesterday 00:00:00 to today 00:00:00 in Unix
 * milliseconds, while toDateString(range.startUnix) returns "YYYY-MM-DD".
 */

/**
 * Converts Unix milliseconds to YYYY-MM-DD string
 * @param {number|string} unixTime
 * @returns {string}
 */
function toDateString(unixTime) {
    const unixNumeric = Number(unixTime);
    const date        = new Date(Number.isFinite(unixNumeric) ? unixNumeric : Date.now());
    const year        = date.getFullYear();
    const month       = String(date.getMonth() + 1).padStart(2, "0");
    const day         = String(date.getDate()).padStart(2, "0");
    return year + "-" + month + "-" + day;
}

/**
 * Converts an ISO 8601 string to Unix milliseconds
 * @param {string} isoDateTime
 * @returns {number}
 */
function toUnixMilliseconds(isoDateTime) {
    const unixMs = Date.parse(String(isoDateTime || "")); // Returns NaN for invalid dates
    if (!Number.isFinite(unixMs)) {
        return NaN;
    }
    return unixMs;
}

/**
 * Converts Unix milliseconds to ISO 8601 string
 * @param {number|string} unixTime
 * @returns {string}
 */
function toIso(unixTime) {
    const unixNumeric = Number(unixTime);
    if (!Number.isFinite(unixNumeric)) {
        return "";
    }
    return new Date(unixNumeric).toISOString();
}

/**
 * Returns a default daily range from yesterday 00:00:00 to today 00:00:00
 * @returns {{startUnix:number,endUnix:number}}
 */
function defaultDailyRangeGet() {
    const endDate = new Date();
    endDate.setHours(0, 0, 0, 0);

    const startDate = new Date(endDate);
    startDate.setDate(startDate.getDate() - 1);

    return {
        startUnix: startDate.getTime(),
        endUnix: endDate.getTime()
    };
}

/**
 * Resolves a usable [start,end) unix range in milliseconds from optional ISO date-time strings.
 * If both values are omitted, defaults to yesterday 00:00:00 - today 00:00:00.
 * @param {string|undefined} startDateTime
 * @param {string|undefined} endDateTime
 * @returns {{startUnix:number, endUnix:number}}
 */
function resolveRange(startDateTime, endDateTime) {
    if (startDateTime === undefined && endDateTime === undefined) {
        return defaultDailyRangeGet();
    }

    if (startDateTime === undefined || endDateTime === undefined) {
        throw new Error("startDateTime and endDateTime must be provided together");
    }

    const startUnix = toUnixMilliseconds(startDateTime);
    const endUnix   = toUnixMilliseconds(endDateTime);

    if (!Number.isFinite(startUnix) || !Number.isFinite(endUnix)) {
        throw new Error("startDateTime and endDateTime must be valid ISO date-time strings");
    }

    if (startUnix >= endUnix) {
        throw new Error("startDateTime must be before endDateTime");
    }

    return { startUnix, endUnix };
}

module.exports = { toDateString, toUnixMilliseconds, toIso, defaultDailyRangeGet, resolveRange };
