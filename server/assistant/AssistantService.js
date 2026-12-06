/**
 * =============================================================================================
 * Assistant Service
 * =================
 * Executes registered agents with only their declared tools and granted permissions.
 *
 * Example: run("daily-summary", input, { permissions: ["reports:read"] })
 * permits that agent to call its registered reporting tool.
 */

class AssistantService {
  /**
   * @param {Object[]} agents
   * @param {Object[]} tools
   * @param {Object} modelProvider
   * @param {string[]} [apiPermissions]
   */
  constructor(agents, tools, modelProvider, apiPermissions = []) {
    if (!Array.isArray(agents) || !Array.isArray(tools)) {
      throw new Error("AssistantService requires arrays of agents and tools.");
    }

    this.tools = new Map(); // The map of registered tools, keyed by their IDs.
    for (const tool of tools) {
      if (!tool || typeof tool.id !== "string" || tool.id.trim() === "") {
        throw new Error("A tool must have a non-empty id.");
      }
      if (typeof tool.execute !== "function") {
        throw new Error("Tool '" + tool.id + "' must provide an execute function.");
      }
      if (this.tools.has(tool.id)) {
        throw new Error("Tool '" + tool.id + "' is already registered.");
      }
      this.tools.set(tool.id, {
        ...tool,
        requiredPermissions: permissionsNormalize(tool.requiredPermissions, "Tool") // The list of permissions required by this tool.
      });
    }

    this.agents = new Map(); // The map of registered agents, keyed by their IDs.
    for (const agent of agents) {
      if (!agent || typeof agent.id !== "string" || agent.id.trim() === "") {
        throw new Error("An agent must have a non-empty id.");
      }
      if (typeof agent.run !== "function") {
        throw new Error("Agent '" + agent.id + "' must provide a run function.");
      }
      if (agent.normalizeInput !== undefined && typeof agent.normalizeInput !== "function") {
        throw new Error("Agent '" + agent.id + "' must provide a valid input normalizer.");
      }
      if (this.agents.has(agent.id)) {
        throw new Error("Agent '" + agent.id + "' is already registered.");
      }
      const agentTools = agent.tools === undefined ? [] : agent.tools; // The list of tools this agent can use.
      if (!Array.isArray(agentTools) || agentTools.some((id) => typeof id !== "string" || !this.tools.has(id))) {
        throw new Error("Agent '" + agent.id + "' references an invalid tool.");
      }
      this.agents.set(agent.id, {
        ...agent,
        requiredPermissions: permissionsNormalize(agent.requiredPermissions, "Agent"), // The list of permissions required by this agent.
        tools: [...new Set(agentTools)]
      });
    }

    if (!Array.isArray(apiPermissions) || apiPermissions.some((permission) => {
      return typeof permission !== "string" || permission.trim() === "";
    })) {
      throw new Error("API permissions must be an array of non-empty strings.");
    }

    this.modelProvider   = modelProvider || null; // The model provider to be used for generating text, or null if not provided.
    this.apiPermissions  = [...apiPermissions]; // The list of API permissions that can be granted to agents.
  }

  /**
   * Retrieves one registered agent by its ID.
   * @param {string} agentID
   * @returns {Object|null}
   */
  getAgent(agentID) {
    return this.agents.get(agentID) || null;
  }

  /**
   * Runs one registered agent.
   * @param {string} agentID
   * @param {*} input
   * @param {Object} [options]
   * @returns {Promise<*>}
   */
  async run(agentID, input, options = {}) {
    if (!options || typeof options !== "object" || Array.isArray(options)) {
      throw new Error("Assistant options must be an object.");
    }

    const agent = this.getAgent(agentID);
    if (!agent) {
      throw new Error("Agent '" + agentID + "' is not registered.");
    }

    let requestContext = options.requestContext;
    if (requestContext === undefined) {
      requestContext = {};
    }
    if (!requestContext || typeof requestContext !== "object" || Array.isArray(requestContext)) {
      throw new Error("Assistant request context must be an object.");
    }

    const grantedPermissions = options.permissions === undefined ? [] : options.permissions;
    if (!Array.isArray(grantedPermissions)) {
      throw new Error("Granted permissions must be an array of non-empty strings.");
    }

    for (const permission of grantedPermissions) {
      if (typeof permission !== "string" || permission.trim() === "") {
        throw new Error("Granted permissions must be an array of non-empty strings.");
      }
    }

    const permissions = new Set(grantedPermissions);
    this.permissionsRequire(agent.requiredPermissions, permissions, "Agent '" + agentID + "'");

    const tools = Object.create(null);

    for (const toolID of agent.tools) {
      tools[toolID] = async (toolInput) => {
        const tool = this.tools.get(toolID);
        if (!tool) {
          throw new Error("Tool '" + toolID + "' is not registered.");
        }

        this.permissionsRequire(tool.requiredPermissions, permissions, "Tool '" + toolID + "'");
        return tool.execute(toolInput);
      };
    }

    // Restrict the provided tool interface; agent code itself is not sandboxed.
    const availableTools = new Proxy(tools, {
      get(target, toolID) {
        if (typeof toolID === "string" && !(toolID in target)) {
          throw new Error("Agent '" + agentID + "' has no access to tool '" + toolID + "'.");
        }
        return target[toolID];
      }
    });

    return agent.run(input, {
      tools:          availableTools,
      modelProvider:  this.modelProvider,
      requestContext
    });
  }

  /**
   * Ensures every required permission was granted by trusted application code.
   * @param {string[]} requiredPermissions
   * @param {Set<string>} grantedPermissions
   * @param {string} subject
   */
  permissionsRequire(requiredPermissions, grantedPermissions, subject) {
    const missingPermissions = [];
    for (const permission of requiredPermissions) {
      if (!grantedPermissions.has(permission)) {
        missingPermissions.push(permission);
      }
    }

    if (missingPermissions.length > 0) {
      throw new Error(subject + " requires permission(s): " + missingPermissions.join(", "));
    }
  }
}

function permissionsNormalize(permissions, subject) {
  if (permissions === undefined) {
    return [];
  }
  if (!Array.isArray(permissions) || permissions.some((permission) => {
    return typeof permission !== "string" || permission.trim() === "";
  })) {
    throw new Error(subject + " permissions must be an array of non-empty strings.");
  }
  return [...new Set(permissions)];
}

module.exports = AssistantService;
