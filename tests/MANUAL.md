# Manual Test Plan

These tests require real hardware, running services, or the mobile app and cannot be automated. Run `npm test` first to verify all automated tests pass before proceeding with manual testing.

---

## 1 - Device communication (bridges)

| # | Test | Explanation |
|---|------|-------------|
| 1 | **Bluetooth bridge discovers BLE devices** | Start a scan via `POST /devices/bluetooth/scan` with a real BLE adapter plugged in. Verify that nearby BLE devices appear in the scan results via `GET /devices/bluetooth/scan/info?callID=...`. |
| 2 | **Bluetooth connect/disconnect cycle** | Use `POST /devices/bluetooth/{deviceID}/connect` to pair with a discovered device, then `POST .../disconnect` to unpair. Confirm the device status updates correctly in both the bridge and the server. |
| 3 | **Bluetooth reconnect after power loss** | Connect a BLE device, then physically turn it off or move it out of range. Verify the bridge detects the loss and automatically attempts reconnection. |
| 4 | **ZigBee bridge discovers devices** | Put a ZigBee device (IKEA TRADFRI, SONOFF, etc.) into pairing mode and run `POST /devices/zigbee/scan`. Confirm the device appears in the scan results with its correct product name, vendor, and properties. |
| 5 | **ZigBee connect/disconnect cycle** | Use `POST /devices/zigbee/{deviceID}/connect` to add a paired ZigBee device to the network, then `DELETE /devices/zigbee/{deviceID}` to remove it. Verify the device is added to and removed from the `devices` table. |
| 6 | **ZigBee pairing mode / permit join** | Trigger a scan which enables "permit join" on the ZigBee coordinator. Verify that the coordinator accepts new devices only during the scan window (`CONF_scanTimeDefaultSeconds`) and rejects them afterwards. |
| 7 | **LoRa receives P2P packets from sensor** | Power on a LoRa sensor that transmits P2P packets. Verify the bridge parses the incoming data, runs it through the converter (heartRate ×1000, color mapping), and publishes the converted values to `server/devices/values/get`. |
| 8 | **LoRa serial adapter opens and receives AT responses** | Plug in the LoRa module at the configured serial port (`CONF_loRaAdapterPath`). On bridge startup, it should send AT configuration commands (FRE, SF, BW, POWER, CRC, RXMOD) and log successful responses from the module. |
| 9 | **HTTP bridge receives PUT to create device** | Send a `PUT /message` request to the HTTP bridge (port 9996) with `{ deviceID, productName, powerType }`. Verify the device gets registered in the server's `devices` table and appears in `GET /devices/all`. You can also test `POST /message` to send values and `DELETE /message` to remove the device. |
| 10 | **MQTT persistence: device values saved** | Have a device send values through any bridge. Query `SELECT * FROM mqtt_devices_values ORDER BY valueID DESC LIMIT 5` and verify each property is stored with its numeric value, time features (weekdaySin, weekdayCos, hourSin, hourCos, month), and correct deviceID/bridge. |
| 11 | **Matter commissioning and restore** | Commission a Matter device through `POST /devices/matter/commission`, verify it appears in `GET /devices/matter/list`, restart the bridge, and confirm it reconnects and publishes online status. For a Thread device, provide an operational dataset or ensure it is already on the Thread network. |
| 12 | **Matter multi-endpoint values and writes** | Use a multi-endpoint Matter device and verify values from endpoint 2 or higher are stored under names ending in `_endpoint_{id}`. Set an on/off endpoint with `POST /devices/matter/{uuid}/values` and verify the corresponding endpoint changes. |
| 13 | **Matter safe and forced removal** | Try removing a Matter device while it is unreachable and verify a normal remove reports an error without deleting local controller state. Then send `DELETE /devices/matter/{uuid}` with the JSON body `{"force":true}` and verify the warning response and local cleanup. |
| 14 | **Matter dimmable color lamp** | Commission a lamp exposing On/Off, Level Control, and Color Control with Hue/Saturation and color-temperature attributes. Verify brightness, hue, saturation, and color temperature values; then set brightness, hue, and saturation through `POST /devices/matter/{uuid}/values`. |

---

## 2 - App frontend (Ionic/Capacitor)

| # | Test | Explanation |
|---|------|-------------|
| 15 | **App connects to server and loads devices** | Open the app, enter the server URL, and verify it discovers the server (via Bonjour or manual entry). The device list should load showing all registered devices with their names, bridges, and connection status. |
| 16 | **App shows live device values** | Open a connected device's detail view in the app. Change a sensor value physically (e.g. press a BangleJS2 button). The app should update the displayed value in real-time without needing to refresh manually. |
| 17 | **App can create/edit/delete scenarios** | Use the app's scenario UI to create a new scenario with triggers and actions. Verify it appears in `GET /scenarios/all`. Edit its name and triggers, then delete it. Confirm the database reflects each change. |
| 18 | **App receives push notifications** | With the app installed on a real device and a valid FCM token registered, trigger a scenario that has a `push_notification` action. The phone should display a push notification with the configured title and body, even when the app is in the background. |
| 19 | **App handles server offline gracefully** | While the app is connected, stop the server. The app should display an offline indicator or error message rather than crashing. When the server comes back, the app should reconnect automatically. |
| 20 | **App works on iOS and Android** | Build and deploy the app on both platforms using Capacitor (`npx cap run ios` / `npx cap run android`). Test basic flows (login, device list, scenario creation) on each platform to check for platform-specific rendering or behavior issues. |

---

## 3 - End-to-End flows

| # | Test | Explanation |
|---|------|-------------|
| 21 | **Device value → Scenario trigger → Action** | Create a scenario (e.g. "heartRate > 100 → turn on light"), then send a device value that exceeds the threshold. Verify the entire chain: MQTT message arrives at server, ScenarioEngine evaluates triggers, action is published to the target bridge, and the target device receives the command. |
| 22 | **Push notifications delivered via Firebase** | Register a push token via `POST /data/push_tokens` with a real FCM token from the mobile app. Then trigger a scenario that includes a `push_notification` action (type: `push_notification`, value: title, property: body). Check that the notification arrives on the mobile device with the correct title and body text. |
| 23 | **Delayed scenario actions execute correctly** | Create a scenario with an action that has `delay: 5` (seconds). Trigger it and measure the time until the action's MQTT message is published. It should fire approximately 5 seconds after the trigger, not immediately. |
| 24 | **Alerts detects unusual values** | With `CONF_alertsActive` enabled, send ~200 normal heartRate values (60–80) to build a baseline. Then send an extreme value (e.g. 250). Check the server logs, the `alerts` table, or the `/alerts` API for a new `AnomalyDetection` alert with `source = 'alerts_rule'`. |
| 25 | **Alerts publishes MQTT event** | After triggering an unusual value (see above), subscribe to `server/alerts` with an MQTT client. Verify the published message contains the alertID, type and title. |
| 26 | **Push notification cleans up invalid tokens** | Insert an invalid/expired FCM token into `push_tokens`. Trigger a push notification and verify the PushService removes the invalid token from the database after Firebase returns an error code like `messaging/invalid-registration-token`. |

---

## 4 - Resilience and watchdogs

| # | Test | Explanation |
|---|------|-------------|
| 27 | **Bluetooth watchdog detects unresponsive device** | Connect a BLE device and let it become unresponsive (e.g. freeze it or shield it). After `CONF_devicesBluetoothWatchdogTimeoutSeconds` the watchdog should detect the stale connection and trigger a reconnect attempt. |
| 28 | **ZigBee watchdog detects stale devices** | Connect a ZigBee device, then remove its power source. After `CONF_devicesZigBeeWatchdogTimeoutSeconds` without receiving data, the watchdog (checked every `CONF_devicesZigBeeMaintenanceIntervalSeconds`) should flag the device as offline. |
| 29 | **ZigBee adapter reconnect with exponential backoff** | Disconnect the ZigBee adapter (e.g. unplug the USB coordinator) and observe the bridge logs. The bridge should retry the adapter connection with increasing delays from `CONF_devicesZigBeeAdapterReconnectBaseDelaySeconds` up to `CONF_devicesZigBeeAdapterReconnectMaxDelaySeconds`. |
| 30 | **LoRa adapter reconnect after disconnect** | Unplug the LoRa USB adapter while the bridge is running. The bridge should detect the serial port loss and retry the connection every `CONF_loRaAdapterReconnectIntervalSeconds` until the adapter is plugged back in. |
| 31 | **Graceful shutdown** | Start the full system, then send `SIGINT` (Ctrl+C or `kill -2`). Verify the server publishes `{ status: "offline" }` to `server/status`, the MQTT client disconnects cleanly, and the SQLite database is closed without corruption. |

---

## 5 - Battery and signal monitoring

| # | Test | Explanation |
|---|------|-------------|
| 32 | **Bluetooth signal strength updates** | With a connected BLE device, check that `GET /devices/all` shows a `strength` value that changes when you move the device closer or further away. The bridge should periodically publish strength updates via MQTT to `server/devices/strength`. |
| 33 | **Bluetooth battery monitoring & low-battery alert** | Connect a battery-powered BLE device (e.g. BangleJS2) and read its battery level. Verify that when the battery drops below `CONF_devicesBluetoothBatteryThresholdPercent`, an alert is triggered with a cooldown of `CONF_devicesBluetoothBatteryAlertCooldownHours`. |
| 34 | **ZigBee battery monitoring & alert** | Connect a battery-powered ZigBee device (e.g. SONOFF SNZB-01P). When the reported battery level drops below `CONF_devicesZigBeeBatteryThresholdPercent`, verify an alert is generated with the configured cooldown (`CONF_devicesZigBeeBatteryAlertCooldownHours`). |
| 35 | **ZigBee reporting interval works** | Connect a ZigBee sensor (e.g. VALLHORN motion sensor) and verify it sends periodic reports. The reporting interval is configured via `CONF_zigBeeReportingTimeout` and values should appear in `mqtt_devices_values` at regular intervals. |
| 36 | **Assistant with local model** | Configure `CONF_assistantEnabled`, `CONF_apiKey`, and a local `CONF_llmEngineModel`. Send authenticated requests to both built-in agents using test data. Verify non-empty answers and source facts, including only alerts created in the requested daily-summary period. Repeat requests and check that model contexts do not accumulate. Request a period with more facts than the model context can hold and verify HTTP 413 suggests a shorter period instead of returning an incomplete answer. |

---

## 6 - Event-based scenario triggers and action types

| # | Test | Explanation |
|---|------|-------------|
| 36 | **device_disconnected trigger fires** | Create a scenario with a `device_disconnected` trigger for a specific device. Physically disconnect that device (e.g. power off a BLE device or remove a ZigBee device). Verify the scenario executes its actions when the bridge publishes the device status change to `server/devices/status`. |
| 37 | **device_connected trigger fires** | Create a scenario with a `device_connected` trigger. Reconnect the device (power it back on or let the bridge auto-reconnect). Verify the scenario fires when the device comes back online. |
| 38 | **battery_low trigger fires** | Create a scenario with a `battery_low` trigger (value = threshold, e.g. "20"). Have a battery-powered device report a battery level below the threshold. Verify the scenario executes. Also verify it does NOT fire when the battery is above the threshold. |
| 39 | **notification action creates alert without push** | Create a scenario with a `notification` action (type: `notification`, value: title, property: summary). Trigger the scenario and verify a row appears in the `alerts` table with `source = 'scenario'` and the matching `scenarioID`, but no push notification is sent to devices. |
| 40 | **push_notification action sends push and creates alert** | Create a scenario with a `push_notification` action (type: `push_notification`, value: title, property: body). Trigger the scenario and verify (a) the push notification arrives on registered devices via Firebase and (b) a corresponding `source = 'scenario'` row appears in the `alerts` table. |
| 41 | **Mixed action types in one scenario** | Create a scenario with all three action types: `set_device_value`, `notification`, and `push_notification`. Trigger it and verify all three execute correctly with their respective delays. |
| 42 | **time trigger fires at configured time** | Create a scenario with a `time` trigger (value = "HH:mm", e.g. "08:00"). Wait until the system clock reaches that minute (or temporarily adjust it). Verify the scenario executes exactly once at the matching minute and does not fire again until the next day. |
| 43 | **Pause action delays following actions** | Create a scenario: trigger by button press, actions: `set_device_value` (lamp on, delay 0), `pause` (value: 10), `set_device_value` (lamp off, delay 0). Trigger the scenario and verify lamp switches off about 10 seconds after switching on. |

---

## 7 - System and infrastructure

| # | Test | Explanation |
|---|------|-------------|
| 44 | **Full system startup** | Configure production security in `.env.local` as documented in the README, then run `./production-start.sh` (or `pm2 start production.config.js`). Verify all configured processes launch and check logs for "online" status messages. Repeat with an invalid API key or TLS path and verify startup fails before existing PM2 processes are stopped. |
| 45 | **MQTT broker accepts process-specific connections** | Set all seven `CONF_brokerPassword...` values in `.env.local` to different secrets, restart the broker and bridges, then connect with a configured username (for example `-u zigbee`) and its matching password. The Zigbee client can subscribe to `zigbee/#` but not `server/#`. |
| 46 | **MQTT broker enforces process ACLs** | Connect as a bridge and verify its own bridge topics and permitted `server/devices/...` publications work. Verify another bridge's namespace, a mismatched `bridge` payload, and a `server/#` subscription are rejected. Verify the server can subscribe to `server/#` and publish to bridge topics. |
| 47 | **MQTT broker rejects wrong credentials** | With broker authentication enabled, attempt connecting with an incorrect process password. The broker should reject the connection with return code 4 (bad credentials). |
| 48 | **MQTT TLS encryption works** | Set `CONF_tlsPath` to a directory containing `cert.pem` and `key.pem`, restart the broker. Connect using `mqtts://` and verify the encrypted connection succeeds; plain `mqtt://` should be refused. Repeat with a CA-signed server certificate followed by its public CA chain in `cert.pem`; verify the server and bridges connect. In development mode, point a client at an MQTT broker with an untrusted certificate and verify that the TLS connection is rejected. |
| 49 | **HTTPS server with TLS certificates** | With `CONF_tlsPath` configured, restart the server. Open `https://localhost:9998/info` in a browser or curl. Verify the TLS certificate is served correctly and HTTP responses work over HTTPS. |
| 50 | **MQTT persistence: messages saved to mqtt_history** | Send an authorized MQTT message while the broker is running, then query the SQLite database: `SELECT * FROM mqtt_history ORDER BY historyID DESC LIMIT 5`. Every accepted published message should have a corresponding row with topic, message, and timestamp; rejected messages must not be stored. |
| 51 | **Bonjour/mDNS service published** | Start the server and use a Bonjour browser (e.g. `dns-sd -B _http._tcp` on macOS, or Bonjour Browser app). Verify the server advertises itself with the name from `CONF_serverIDBonjour` and the correct port. |
| 52 | **CORS and native clients** | Set `CONF_corsURL` to an exact browser or WebView origin and verify that only this origin receives an `Access-Control-Allow-Origin` response header. With an empty list, no origin receives this header. A request without `Origin` must still work with the API key and fail without it. |
| 53 | **Account setup and Plexus** | Configure `CONF_apiAuthJwtSecret`, start the server, and create the first user account directly in the database as described in the README. Verify REST and Plexus login, an authenticated API call, logout, and rejection of the revoked session. Repeat over HTTPS with a certificate valid for the configured base URL. |

---

## 8 - Swagger

| # | Test | Explanation |
|---|------|-------------|
| 54 | **Swagger UI loads** | Open `http://localhost:9998/api-docs` in a browser. The Swagger UI should render with all documented endpoints grouped by tag (Data, Devices, Scenarios, Alerts). Verify you can expand each endpoint and see its parameters, request body, and response schema. |
| 55 | **Swagger JSON spec is valid** | Open `http://localhost:9998/swagger.json` and paste the output into [editor.swagger.io](https://editor.swagger.io). It should parse without errors and match the actually implemented routes. |
