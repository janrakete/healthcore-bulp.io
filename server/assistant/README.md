# Assistant

- **Assistant** is the feature as a whole: the `/assistant/chat` API, the `CONF_assistant*` settings and the `AssistantService`.
- **Agent** is one defined behavior inside it (for example `alert-explainer`), selected by `agentID` in the request.

The built-in agents answer questions about alerts and reports using read-only tools and the local LLM. The service exposes only declared tools with the required permissions. Agent code itself is not sandboxed.

## Files

| File | Role |
|------|------|
| `assistantServiceCreate.js` | Defines the built-in tools and agents and creates the `AssistantService` |
| `AssistantService.js` | Validates definitions, runs agents, and checks agent and tool permissions |
| `ModelProvider.js` | Wraps the local LLM engine (`generate(prompt)`) |
| `agents/alertExplainerAgent.js` | Agent `alert-explainer` |
| `agents/dailySummaryAgent.js` | Agent `daily-summary` |
| `agents/*.js` | More agents |
| `tools/alertTools.js` | Tool `alerts.get` (alert + signals from DB) |
| `tools/reportingTools.js` | Tool `reports.individual-facts` (deterministic report facts) |
| `tools/periodRange.js` | Limits report periods to 31 days |
| `tools/*.js` | More tools |

## Flow

```
POST /assistant/chat  { agentID, input }          (routes/assistant.js)
  │  requires API-key or user-session authentication + CONF_assistantEnabled
  ▼
requestNormalize()
  │  validates body, question length, language
  │  agent.normalizeInput(input) → input or error (HTTP 400)
  ▼
AssistantService.run(agentID, input, { permissions })
  │  permissions = agent.requiredPermissions ∩ apiPermissions
  │  (apiPermissions = ["alerts:read", "reports:read"], set in assistantServiceCreate.js)
  │  agent permissions checked → tool proxy exposes only agent.tools
  ▼
agent.run(input, { tools, modelProvider })
  │  1. tool call → permission check → tool.execute() → facts from DB
  │  2. build prompt from facts (no diagnosis, no invented data)
  │  3. modelProvider.generate(prompt) → LlmEngine → local model
  ▼
{ status: "ok", answer, facts }   (or "not_found" → HTTP 400)
```

## Built-in agents

| Agent | Permission | Tool | Input |
|-------|------------|------|-------|
| `alert-explainer` | `alerts:read` | `alerts.get` | `alertID`, optional `question` |
| `daily-summary` | `reports:read` | `reports.individual-facts` | `individualID`, optional period (max 31 days), optional `question` |

## Adding an agent

1. Add a tool (if needed) in `tools/` and define it in `assistantServiceCreate.js` with its `requiredPermissions`.
2. Create `agents/<name>Agent.js` returning `{ id, description, requiredPermissions, tools, normalizeInput, run }`.
3. Add it to the agent definitions in `assistantServiceCreate.js`.
4. Add any new permission to the list passed to `AssistantService`.
