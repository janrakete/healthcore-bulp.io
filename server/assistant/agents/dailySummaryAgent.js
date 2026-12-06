/**
 * =============================================================================================
 * Daily Summary Agent
 * ===================
 * Summarizes deterministic report facts for one individual and a bounded period.
 *
 * Example: an input for individualID 7 and a one-week date range yields a
 * factual summary based on the reporting tool's returned facts.
 */

const { isWithinMaximumRange } = require("../tools/periodRange");

function createDailySummaryAgent() {
  return {
    id:                   "daily-summary",
    description:          "Summarizes report-relevant activity and findings for a person and period.",
    requiredPermissions:  ["reports:read"],
    tools:                ["reports.individual-facts"],

    normalizeInput(input) {
      const data = {};

      if (!Number.isInteger(input.individualID) || input.individualID <= 0) {
        data.error = "input.individualID must be a positive integer.";
      }
      else {
        const hasStart  = input.startDateTime !== undefined;
        const hasEnd    = input.endDateTime !== undefined;

        if (hasStart !== hasEnd) {
          data.error = "startDateTime and endDateTime must be provided together.";
        }
        else if (hasStart) { // Both startDateTime and endDateTime are provided, validate them.
          const startUnix = typeof input.startDateTime === "string" ? Date.parse(input.startDateTime) : NaN;
          const endUnix   = typeof input.endDateTime === "string" ? Date.parse(input.endDateTime) : NaN;

          if (!Number.isFinite(startUnix) || !Number.isFinite(endUnix) || startUnix >= endUnix) {
            data.error = "startDateTime and endDateTime must be valid, and startDateTime must be before endDateTime.";
          }
          else if (!isWithinMaximumRange(startUnix, endUnix)) {
            data.error = "The requested period cannot exceed 31 days.";
          }
        }

        if (!data.error) {
          data.input = { ...input };
        }
      }

      return (data);
    },

    async run(input, context) {
      const data = {};
      const facts = await context.tools["reports.individual-facts"]({
        individualID:   input.individualID,
        startDateTime:  input.startDateTime,
        endDateTime:    input.endDateTime
      });

      if (!facts) {
        data.status  = "not_found";
        data.message = "Individual not found.";
      }
      else {
        const prompt = [
          "You are the daily summary assistant.",
          "Answer in the configured language: " + input.language + ".",
          "Summarize only the supplied deterministic facts for the requested period.",
          "Consider alerts, numericPropertyStats, propertySpikeFindings and inactivityFindings as relevant facts.",
          "Alert status and resolution time reflect the current record, not necessarily its state during the requested period.",
          "Do not attribute alerts with individualID 0 to a specific person; they are associated with the room.",
          "Do not diagnose, infer a health condition, or invent patterns from missing data.",
          "If no relevant findings or too little data are available, state that plainly.",
          input.question ? "User question: " + input.question : "Provide a concise factual overview of the period.",
          "Report facts (JSON):",
          JSON.stringify(facts)
        ].join("\n");

        const answer = await context.modelProvider.generate(prompt);

        data.status = "ok";
        data.answer = answer;
        data.facts  = facts;
      }
      return (data);
    }
  };
}

module.exports = createDailySummaryAgent;
