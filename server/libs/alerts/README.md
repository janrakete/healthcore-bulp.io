# Alerts

The Alerts engine turns device readings and status changes into persisted alerts. Rules define the conditions; alerts are the user-facing events, while signals retain the readings that support them. The engine also handles bridge-reported low battery and unresponsive-device events.

## Flow

```text
device value/status/bridge event
  -> AlertsEngine
  -> matching rule and device context
  -> rule evaluation
  -> AlertStore: create/update/resolve alert and store signals
  -> alert lifecycle event -> ScenarioEngine

scheduler -> inactivity rule evaluation -> AlertStore
```

Alerts are skipped when `CONF_alertsActive` is disabled. Resolved alerts are emitted to scenarios as well as opened or updated alerts; alerts created by scenarios do not re-trigger scenario events.

## Files

| File | Role |
|------|------|
| `AlertsEngine.js` | Coordinates device events, bridge alerts, and rule evaluation |
| `AlertStore.js` | Persists alerts and signals; emits alert lifecycle events |
| `rules/` | Loads and evaluates configured rules |
| `deviceLookup.js` | Resolves device identity and assignment context |
| `alertTexts.js` | Provides alert titles and text |
| `alertConstants.js` | Shared rule types and severity values |
| `alertScenarioEvents.js` | Normalizes alert events sent to scenarios |

Call `inactivityRulesEvaluate()` periodically: inactivity has no incoming reading to trigger its evaluation.
