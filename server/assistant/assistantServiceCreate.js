/**
 * =============================================================================================
 * Assistant Service Factory
 * =========================
 * Registers the built-in tools and agents for the Healthcore assistant API.
 *
 * Example: createAssistantService(llmEngine) returns a service with the
 * alert-explainer and daily-summary agents and their read-only tools.
 */

const AssistantService          = require("./AssistantService");
const ModelProvider             = require("./ModelProvider");

/**
 * Agents
 */
const createAlertExplainerAgent = require("./agents/alertExplainerAgent");
const createDailySummaryAgent   = require("./agents/dailySummaryAgent");

/**
 * Tools for the assistant service
 */
const alertTools                = require("./tools/alertTools");
const reportingTools            = require("./tools/reportingTools");

function createAssistantService(llmEngine) {
  const modelProvider = new ModelProvider(llmEngine);

  const tools = [
    {
      id: "alerts.get",
      description: "Reads one stored alert and its supporting signals.",
      requiredPermissions: ["alerts:read"],
      execute: alertTools.alertGet
    },
    {
      id: "reports.individual-facts",
      description: "Builds report facts for one individual and a bounded period.",
      requiredPermissions: ["reports:read"],
      execute: reportingTools.individualFactsGet
    }
  ];
  
  const agents = [createAlertExplainerAgent(), createDailySummaryAgent()];

  // The server-wide API key grants only these explicitly approved permissions.
  return new AssistantService(agents, tools, modelProvider, ["alerts:read", "reports:read"]);
}

module.exports = createAssistantService;
