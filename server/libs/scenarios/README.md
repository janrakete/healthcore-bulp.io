# Scenarios

Evaluates enabled, database-configured scenarios in response to device, alert, and scheduled time events. A scenario runs only when its context matches and all of its triggers are satisfied.

## Flow

```text
device / alert event or scheduled time event
  -> select enabled scenarios for event type and device
  -> check individual/room context and every trigger
  -> apply per-scenario/device/property cooldown
  -> record execution and schedule actions
```

Supported triggers include device values, connection state, low battery, alert lifecycle, and time. Actions can set a device value over MQTT, send a push notification, create an alert, or pause later actions. Pause durations accumulate; only `set_device_value` actions use their own configured delay.

## Files

| File | Role |
|------|------|
| `ScenarioEngine.js` | Finds candidate scenarios, evaluates them, and records executions |
| `scenarioTriggers.js` | Matches event/context and evaluates trigger conditions |
| `scenarioActions.js` | Executes and schedules action types |
