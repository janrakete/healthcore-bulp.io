# Device value message flow

This guide traces a device-value message from a bridge through MQTT, persistence, server-side processing, and the HTTP API.

## Example message

A bridge publishes a normalized JSON payload to `server/devices/values/get`:

```json
{
  "uuid": "device-uuid",
  "bridge": "zigbee",
  "values": {
    "battery": {
      "value": 92,
      "valueAsNumeric": 92,
      "valueType": "Numeric"
    }
  }
}
```

The property and value depend on the device. `uuid` identifies the device; `bridge` identifies the bridge that reported it; each entry in `values` contains a normalized property value.

## Step-by-step flow

### 1. The bridge converts a device report

The bridge receives a protocol-specific event and uses the matching converter to map it to Healthcore properties. For example, [`../bridge-zigbee/app.js`](../bridge-zigbee/app.js) handles ZigBee messages, looks up a converter by model, builds a `values` object, and publishes it to `server/devices/values/get`.

The same MQTT topic is used across bridges, so downstream components do not need to understand the device protocol. The Bluetooth, HTTP, LoRa, Matter, and integrations bridges publish values through the same normalized interface.

### 2. The MQTT broker records and forwards the message

[`../broker/app.js`](../broker/app.js) handles the publish in Aedes' `authorizePublish` hook before the message is forwarded:

1. It parses the JSON payload and inserts the message into `mqtt_history`.
2. For `server/devices/values/get`, it looks up the numeric `deviceID` using the message's `uuid` and `bridge`.
3. It inserts one row per property into `mqtt_devices_values`, including the value, numeric value, timestamp, and calendar/time features.
4. It allows MQTT to deliver the message to subscribers.

If the payload has no valid `values` object, or the device cannot be found in the database, the broker skips the measurement insert. The MQTT message itself is still allowed to continue.

### 3. The server receives the MQTT message

[`app.js`](./app.js) subscribes to `server/#`. For each incoming message, it parses the JSON payload. If the payload has a `callID` that matches a pending HTTP/API request, the server resolves that request and removes the pending callback. This is relevant when a value read was initiated by an API call; unsolicited sensor reports typically do not need a `callID`.

The server then passes the topic and payload to [`appMQTTDeviceHandlers.js`](./appMQTTDeviceHandlers.js).

### 4. The MQTT handler validates and processes the values

The handler dispatches `server/devices/values/get` to `mqttDevicesValuesGet`. It checks that the message contains a bridge and UUID, then verifies that the `(uuid, bridge)` pair is registered in the `devices` table.

For a registered device with values:

- It sends one `device_value` event to `scenarioEngine` for each property.
- For the `battery` property, it also sends a `battery_low` event.
- It passes the complete message to `alertsEngine.deviceValuesHandle` for alert evaluation.

These consumers are independent branches from the same incoming message. Reports are not generated synchronously for each value; they use persisted data later.

The handler publishes a response on `<bridge>/devices/values/get/response`. If the message is missing required fields or the device is not registered, the response contains an error status instead.

### 5. Scenarios can react to the value event

[`libs/scenarios/ScenarioEngine.js`](./libs/scenarios/ScenarioEngine.js) resolves the device's database ID and assignment context, then looks up enabled scenarios with triggers for that device and event type. [`scenarioTriggers.js`](./libs/scenarios/scenarioTriggers.js) checks the event, context, and trigger conditions. A matching `device_value` or `battery_low` trigger can run configured actions from [`scenarioActions.js`](./libs/scenarios/scenarioActions.js):

- `set_device_value` publishes a write command to `<bridge>/devices/values/set`. The bridge handles the write and may later publish another value message.
- `notification` creates an alert from the scenario action.
- `push_notification` sends a push notification and creates a scenario alert.
- `pause` delays subsequent scenario actions.

The scenario API in [`routes/scenarios.js`](./routes/scenarios.js) manages scenario triggers and actions. Scenario-created alerts are not fed back into the same scenario trigger loop.

### 6. Alerts evaluate rules; device groups define some rule scopes

When alerts are enabled, [`libs/alerts/AlertsEngine.js`](./libs/alerts/AlertsEngine.js) evaluates configured rules for each property in the message. [`rules/ruleLoader.js`](./libs/alerts/rules/ruleLoader.js) loads matching rules and their device context; the relevant rule evaluator checks the condition. [`AlertStore.js`](./libs/alerts/AlertStore.js) creates or updates the alert and stores its supporting signals. Opened, changed, and resolved alerts can become `alert_opened`, `alert_updated`, or `alert_resolved` events for the scenario engine through [`alertScenarioEvents.js`](./libs/alerts/alertScenarioEvents.js). The [`routes/alerts.js`](./routes/alerts.js) API provides alert listing, statistics, details, and status updates.

Device groups are configured separately from incoming value messages. [`routes/devices-groups.js`](./routes/devices-groups.js) creates groups and manages their device memberships. Inactivity alert rules can use a group as their shared scope; the inactivity evaluator reads that group's member device IDs. Other value-based rules are evaluated against the current device context. Inactivity rules are evaluated once per minute because silence produces no incoming message. Group membership therefore affects inactivity evaluation; it does not rewrite or duplicate the measurement itself.

### 7. Reports use accumulated readings and alerts

Reports are generated on the configured schedule or through `POST /reports/generate`, not once for every MQTT message. [`libs/reporting/ReportService.js`](./libs/reporting/ReportService.js) coordinates report generation. [`reportData.js`](./libs/reporting/reportData.js) selects persisted `mqtt_devices_values` readings for the chosen time window and devices assigned to each individual. [`ReportFactsBuilder.js`](./libs/reporting/ReportFactsBuilder.js) builds deterministic report facts, including relevant alerts and inactivity findings. For group-scoped inactivity findings, those facts include the group scope and its member devices.

If there are readings and the LLM engine is available, [`libs/llm/LlmEngine.js`](./libs/llm/LlmEngine.js) generates the report text from those facts. The generated text and facts are stored in `reporting_reports`; [`routes/reports.js`](./routes/reports.js) provides report generation and retrieval. Reporting can be enabled independently: its schedule runs only when reporting is enabled.

### 8. The assistant answers questions about alerts or report facts

The assistant is for question-and-answer interaction: clients can ask about a stored alert or request a summary of an individual's activity and receive an answer with its source facts. It is a request-driven API, not invoked automatically by each device-value message. A client sends `POST /assistant/chat` with an `agentID` and agent-specific input. The server authenticates the client using an API key or user session; [`routes/assistant.js`](./routes/assistant.js) validates the request, checks that `CONF_assistantEnabled` is configured, and invokes the assistant service.

[`assistant/assistantServiceCreate.js`](./assistant/assistantServiceCreate.js) registers the built-in `alert-explainer` and `daily-summary` agents and their read-only tools. [`AssistantService.js`](./assistant/AssistantService.js) enforces agent and tool permissions; [`ModelProvider.js`](./assistant/ModelProvider.js) connects agents to the shared local LLM engine. The alert agent reads an alert and its signals; the daily-summary agent builds report facts for one individual and a bounded period. The response includes the answer and its source facts.

Reports and the assistant are separate workflows, not separate processes or fully independent components. Reports are generated on a schedule or through `POST /reports/generate` and saved in `reporting_reports`; assistant answers are produced only in response to `POST /assistant/chat` and are not saved as reports. The assistant's `daily-summary` tool reuses the report service to calculate facts for the requested period, but it does not trigger report generation or read a previously generated report. Both features share the same local LLM engine, which is initialized when either feature is enabled. Their enablement is separate: enabling the assistant does not schedule reports, and enabling reporting does not enable the assistant.

### 9. Clients can query persisted measurements through the API

[`routes/data.js`](./routes/data.js) provides the generic `GET /data/:table` endpoint. If `mqtt_devices_values` is included in `CONF_tablesAllowedForAPI`, clients can query its rows through the server API, subject to the configured result limit. For example:

```text
GET /data/mqtt_devices_values?deviceID=123&orderBy=dateTimeAsNumeric,DESC&limit=20
```

The route returns matching rows in its `results` array. API authentication and other server-wide middleware are configured in [`app.js`](./app.js).

## Files involved

- [`../bridge-zigbee/app.js`](../bridge-zigbee/app.js) — example bridge event handling, conversion, and MQTT publish.
- [`../broker/app.js`](../broker/app.js) — MQTT transport, `mqtt_history`, and `mqtt_devices_values` persistence.
- [`app.js`](./app.js) — server MQTT subscription, JSON parsing, and pending `callID` handling.
- [`appMQTTDeviceHandlers.js`](./appMQTTDeviceHandlers.js) — topic dispatch, device validation, scenario events, alert evaluation, and bridge response.
- [`libs/scenarios/ScenarioEngine.js`](./libs/scenarios/ScenarioEngine.js), [`scenarioTriggers.js`](./libs/scenarios/scenarioTriggers.js), and [`scenarioActions.js`](./libs/scenarios/scenarioActions.js) — evaluate scenario events and run configured actions.
- [`libs/alerts/AlertsEngine.js`](./libs/alerts/AlertsEngine.js), [`AlertStore.js`](./libs/alerts/AlertStore.js), and [`libs/alerts/rules/`](./libs/alerts/rules/) — evaluate alert rules, persist alerts and signals, and emit alert lifecycle events.
- [`routes/devices-groups.js`](./routes/devices-groups.js) — manages device groups and membership used by inactivity alert scopes and report context.
- [`routes/data.js`](./routes/data.js) — exposes configured database tables through the data API.
- [`libs/reporting/ReportService.js`](./libs/reporting/ReportService.js), [`reportData.js`](./libs/reporting/reportData.js), and [`ReportFactsBuilder.js`](./libs/reporting/ReportFactsBuilder.js) — build report facts from accumulated readings and alerts.
- [`libs/llm/LlmEngine.js`](./libs/llm/LlmEngine.js) — provides local model generation for reports and assistants.
- [`routes/reports.js`](./routes/reports.js) — starts report generation and returns stored reports.
- [`routes/assistant.js`](./routes/assistant.js) and [`assistant/`](./assistant/) — provide the request-driven assistant API and its agents, tools, permissions, and model adapter.

See the [project README](../README.md) for setup instructions and the [manual test plan](../tests/MANUAL.md) for end-to-end checks with real devices.

## Subdirectory READMEs

The component READMEs describe their internal flows and file roles:

- [`assistant/README.md`](./assistant/README.md) — assistant and agent concepts, API flow, permissions, built-in agents, and how to add an agent.
- [`libs/alerts/README.md`](./libs/alerts/README.md) and [`libs/alerts/rules/README.md`](./libs/alerts/rules/README.md) — alert lifecycle, persistence, rule loading, and evaluators.
- [`libs/database/README.md`](./libs/database/README.md) — migration loading, validation, transactions, and migration module format.
- [`libs/integrations/README.md`](./libs/integrations/README.md) — external account credentials and synchronization helpers.
- [`libs/llm/README.md`](./libs/llm/README.md) — local model initialization and text generation shared by reports and assistants.
- [`libs/plexus/README.md`](./libs/plexus/README.md) — Plexus WebSocket client lifecycle and supported requests.
- [`libs/push/README.md`](./libs/push/README.md) — Firebase push delivery and invalid-token cleanup.
- [`libs/reporting/README.md`](./libs/reporting/README.md) — report data, deterministic facts, optional LLM summary, and persistence.
- [`libs/scenarios/README.md`](./libs/scenarios/README.md) — event selection, trigger evaluation, cooldowns, and action execution.
