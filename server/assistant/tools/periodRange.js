/**
 * Checks whether a Unix-millisecond time range is no longer than 31 days.
 *
 * Example: isWithinMaximumRange(start, start + 7 * 24 * 60 * 60 * 1000)
 * returns true for a seven-day range.
 */
const MAX_RANGE_MILLISECONDS = 31 * 24 * 60 * 60 * 1000;

function isWithinMaximumRange(startUnix, endUnix) {
  return endUnix - startUnix <= MAX_RANGE_MILLISECONDS;
}

module.exports = { isWithinMaximumRange };
