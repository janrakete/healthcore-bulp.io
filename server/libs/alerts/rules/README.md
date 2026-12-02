# Alert rules

Loads rules from `alert_rules`, normalizes database values, builds device context, and evaluates the configured condition. `AlertsEngine` calls this folder for each matching device property.

## Flow

```text
device property
  -> ruleLoader: matching rules + device context
  -> AlertsEngine dispatches by rule type
  -> evaluator checks window, readings, and condition
  -> AlertStore opens/updates/resolves alert

scheduler -> inactivityRulesEvaluate() -> inactivityRules
```

Supported evaluations are sum below/above threshold, anomaly detection, and inactivity for a duration. The inactivity evaluator is clock-driven and should be invoked by the scheduler rather than on every reading.

## Files

| File | Role |
|------|------|
| `ruleLoader.js` | Reads and normalizes rules; builds the device/person/room context |
| `sumRules.js` | Evaluates sum-below and sum-above rules |
| `anomalyRules.js` | Evaluates anomaly-detection rules |
| `inactivityRules.js` | Finds inactivity and applies configured scope and duration |
| `activeTimeWindow.js` | Checks whether a rule is within its configured active hours |
