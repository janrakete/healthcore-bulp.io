/**
 * =============================================================================================
 * Alert Explainer Agent
 * =====================
 * Explains one stored alert using only its persisted details and supporting signals.
 *
 * Example: given alertID 42 and the "alerts:read" permission, the agent fetches
 * alert 42 and explains its recorded facts without adding a diagnosis.
 */

function createAlertExplainerAgent() {
  return {
    id:                   "alert-explainer",
    description:          "Explains a stored alert and its supporting signals.",
    requiredPermissions:  ["alerts:read"],
    tools:                ["alerts.get"],

    normalizeInput(input) {
      const data = {};

      if (!Number.isInteger(input.alertID) || input.alertID <= 0) {
        data.error = "input.alertID must be a positive integer.";
        return (data);
      }
      else {
        data.input = { ...input };
        return (data);
      }
    },

    async run(input, context) {
      const data = {};
      const alert = await context.tools["alerts.get"]({ alertID: input.alertID });

      if (!alert) {
        data.message = "Alert not found.";
        data.status = "not_found";
      }
      else {
        const prompt = [
          "You are the alert explanation assistant.",
          "Answer in the configured language: " + input.language + ".",
          "Explain the existing alert plainly using only the supplied JSON facts.",
          "Do not diagnose, infer a health condition, invent missing details, or dismiss the alert.",
          "Distinguish measured facts from the alert's existing recommendation.",
          "If the data is insufficient, say so clearly.",
          input.question ? "User question: " + input.question : "Explain why this alert exists and what its recorded recommendation says.",
          "Alert facts (JSON):",
          JSON.stringify(alert)
        ].join("\n");

        const answer = await context.modelProvider.generate(prompt);

        data.status   = "ok";
        data.answer   = answer;
        data.facts    = alert;
      }
      return (data);
    }
  };
}

module.exports = createAlertExplainerAgent;
