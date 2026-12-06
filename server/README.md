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

- It sends one `device_value` event to the scenario engine for each property.
- For the `battery` property, it also sends a `battery_low` event.
- It passes the complete message to `AlertsEngine.deviceValuesHandle` for alert evaluation.

These consumers are independent branches from the same incoming message. Reports are not generated synchronously for each value; they use persisted data later.

The handler publishes a response on `<bridge>/devices/values/get/response`. If the message is missing required fields or the device is not registered, the response contains an error status instead.

### 5. Scenarios can react to the value event

[`libs/ScenarioEngine.js`](./libs/ScenarioEngine.js) resolves the device's database ID and assignment context, then looks up enabled scenarios with triggers for that device and event type. A matching `device_value` or `battery_low` trigger can run configured actions:

- `set_device_value` publishes a write command to `<bridge>/devices/values/set`. The bridge handles the write and may later publish another value message.
- `notification` creates an alert from the scenario action.
- `push_notification` sends a push notification and creates a scenario alert.
- `pause` delays subsequent scenario actions.

The scenario API in [`routes/scenarios.js`](./routes/scenarios.js) manages scenario triggers and actions. Scenario-created alerts are not fed back into the same scenario trigger loop.

### 6. Alerts evaluate rules; device groups define some rule scopes

When alerts are enabled, [`libs/AlertsEngine.js`](./libs/AlertsEngine.js) evaluates configured rules for each property in the message. Matching rules can create or update an alert and its signal records. A newly opened or changed alert can itself become an `alert_opened` or `alert_updated` event for the scenario engine. The [`routes/alerts.js`](./routes/alerts.js) API provides alert listing, statistics, details, and status updates.

Device groups are configured separately from incoming value messages. [`routes/devices-groups.js`](./routes/devices-groups.js) creates groups and manages their device memberships. Alert rules can use a group as their scope; the Alerts Engine reads the group's member device IDs when evaluating group-scoped rules. Inactivity rules are evaluated on a timer because silence produces no incoming message. Group membership therefore affects the scope of matching alert rules; it does not rewrite or duplicate the measurement itself.

### 7. Reports and the report-writing assistant use accumulated data

Reports are generated on the configured schedule or through `POST /reports/generate`, not once for every MQTT message. [`libs/ReportingEngineService.js`](./libs/ReportingEngineService.js) selects persisted `mqtt_devices_values` readings for the chosen time window and devices assigned to each individual, then builds report facts that include relevant alerts and inactivity findings. For group-scoped inactivity findings, those facts include the group scope and its member devices.

If there are readings and the reporting engine is available, [`libs/ReportingEngine.js`](./libs/ReportingEngine.js) passes those facts to the configured local language model to write a concise care report. The generated text and facts are stored in `reporting_reports`; [`routes/reports.js`](./routes/reports.js) provides report generation and retrieval.

There is no separate assistant route or assistant service in the current code. The assistant-related behavior is the reporting model's prompt, which frames the model as a nursing-assistant AI. It works on the accumulated report facts; it is not called directly by each device-value message.

### 8. Clients can query persisted measurements through the API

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
- [`libs/ScenarioEngine.js`](./libs/ScenarioEngine.js) — evaluates scenario events and runs configured actions.
- [`libs/AlertsEngine.js`](./libs/AlertsEngine.js) — evaluates device values and alert rules.
- [`routes/devices-groups.js`](./routes/devices-groups.js) — manages device groups and membership used by group-scoped alert rules.
- [`routes/data.js`](./routes/data.js) — exposes configured database tables through the data API.
- [`libs/ReportingEngineService.js`](./libs/ReportingEngineService.js) and [`libs/ReportingEngine.js`](./libs/ReportingEngine.js) — build report facts from accumulated readings and alerts, then generate report text with the local language model.
- [`routes/reports.js`](./routes/reports.js) — starts report generation and returns stored reports.

See the [project README](../README.md) for setup instructions and the [manual test plan](../tests/manual.md) for end-to-end checks with real devices.
