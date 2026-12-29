# Review bulp_sensai (bulp.top 1)

Statisches Code-Review, nichts kompiliert oder auf Hardware getestet. Punkte unter „Prüfen" sind Annahmen zur Zigbee-Bibliothek, die nicht gegen deren Quellcode verifiziert wurden.

## Bugs / Logikfehler

1. **Recovery bei Publish-Fehlern greift nicht wie gedacht** (`bulp_sensai.ino`)
   - Im Zweig `isConnected` setzt `zigbeeRequestRecovery()` `zigbeeDisconnectStartMs`.
   - Scheitert der Versuch, läuft beim nächsten Check `zigbeeDisconnectStartMs != 0` → „Connection restored" → `zigbeeResetRecoveryState()`.
   - Dadurch werden `zigbeeRecoveryAttempts` und `zigbeePublishRecoveryRequested` zurückgesetzt: nie mehrere Versuche, nie Reboot, dazu eine falsche „restored"-Meldung.
   - `zigbeeAttemptRejoin()` liefert sofort `true`, weil `Zigbee.connected()` bereits `true` ist → faktisch ein No-op, ruft aber `Zigbee.begin()` ein zweites Mal auf.

2. **`Zigbee.begin()` wird mehrfach aufgerufen** (`zigbee_connection.cpp`, `zigbeeAttemptRejoin`)
   - Unklar, ob das in der Arduino-Zigbee-Lib ein sauberer Stack-Restart ist (Fehlschlag oder doppelte Tasks möglich).
   - Sicherer: `ESP.restart()` mit gespeicherten Credentials.

3. **Endlos-Reboot bei nie gekoppeltem Gerät**
   - Ohne Koordinator greift nach 120 s die Recovery, nach 3 Versuchen `ESP.restart()`, danach beginnt alles von vorn.
   - Der Pairing-Zustand ist praktisch nicht mehr erreichbar. „Never connected since boot" sollte nicht in die Reboot-Recovery laufen.

4. **Blockierendes Warten**
   - `zigbeeInit()` blockiert bis zu 60 s, jede Recovery bis zu 10 s.
   - Währenddessen laufen `controlsUpdate()` und die LED nicht (bei der Recovery auch kein Blinken, `tickLedBlink=false`). Ein Button-Druck geht verloren.
   - Der Kommentar „Init controls early for pairing" stimmt dadurch nicht.

5. **Fall-Alarm kann „einfrieren"**
   - `isFallAlarm` wird vor der Stale-Prüfung berechnet, ein alter `fallDetected=true`-Wert bleibt erhalten („Preserve a fall alarm").
   - Hängt oder stirbt der Sensor-Task, wird der Alarm dauerhaft weitergesendet und nie auf 0 gesetzt.
   - Alarm sollte höchstens N Sekunden gehalten werden.

6. **`sensorRadarValid` ist immer `true`**
   - Sobald der Radar „ready" ist, wird `sensorRadarValid=true` gesetzt, unabhängig vom Lese-Erfolg. Der Kommentar in `sensors.h` („false if the C1001 read failed") stimmt nicht.
   - Beim Boot nicht initialisierte Sensoren werden nie erneut versucht.

7. **`SENSORS_ENABLED=0` schaltet auch Zigbee ab** (`#if defined(ZIGBEE_MODE_ED) && SENSORS_ENABLED`)
   - Laut Kommentar soll der Schalter nur die Sensoren deaktivieren.
   - `defined(ZIGBEE_MODE_ED)` ist redundant, da `zigbee_connection.h` sonst per `#error` abbricht. Der Sketch lässt sich daher ohne Zigbee-Mode gar nicht bauen, obwohl es einen WiFi-Modus gibt.

## Inkonsistenzen

- **WiFi-Modus ist nur ein Stub:** kein `WiFi.begin()`, kein Senden. Der Kommentar an `connectionMode` sagt „WiFi is the default", initialisiert wird aber mit `CONNECTION_MODE_ZIGBEE`.
- **Ungenutzte Definitionen:**
  - `ZIGBEE_CHANNEL`, `ZIGBEE_PAN_ID` (`config.h`)
  - `TASK_CB` (`scheduler.h`)
  - `CONTROL_EVENT_BUTTON_SHORT_PRESS` wird nie ausgewertet
  - `LED_ERROR` und `LED_RESET` werden nie gesetzt (`LED_RESET` wird nur abgefragt)
- **Kommentar `ZIGBEE_REJOIN_RESTART_DELAY_MS`:** „Restart delay" ist irreführend, es ist die Karenzzeit vor der gestuften Recovery.
- **`TASK(...)`-Kommentar (`scheduler.h`):** nennt `TASK(1000, myFunction)`, das Makro nimmt nur das Intervall.
- **Falsch platzierter Doc-Kommentar (`controls.cpp`):** der Kommentar über `controlsButtonIsPressed()` beschreibt `controlsUpdate()`.
- **Reporting dreifach konfiguriert:**
  - Toleranzen in `zigbeeConfigureEndpoints()` (`setTolerance`, `addHumiditySensor`)
  - nochmals in `zigbeeConfigureReporting()`
  - zusätzlich hart codiert (30/120/50/200) in `bridge-zigbee/converters/ConverterBULPIOBULPTOP1.js`
  - nur ein Teil davon kommt aus `config.h`
- **Intervalle:** Sensor-Task und Zigbee-Publish laufen beide mit `SENSOR_READ_INTERVAL_MS` = 15 s, das Reporting-Minimum beträgt aber 30 s. `SENSOR_VALUES_MAX_AGE_MS` = 22000 ist eine Magic Number (besser `INTERVAL * 1.5`).
- **Stil:**
  - `scheduler.cpp`/`scheduler.h` mit 4er-, Rest mit 2er-Einrückung
  - `} else {` in `zigbee_connection.cpp`, sonst `else` auf neuer Zeile
  - `/*` statt `/**`
  - BOM und Trailing Whitespace in `zigbee_connection.cpp`
  - uneinheitlich ausgerichtete Kommentar-Spalten bei den `static`-Variablen in der `.ino`

## Prüfen

- **`report()`-Aufrufe fehlen:** In den Arduino-Zigbee-Beispielen folgt auf `setOccupancy()` bzw. `setAnalogInput()` meist `report()`. Hier gibt es keinen einzigen. Bei Presence und Fall (event-basiert) kann das Meldungen bis zum 120-s-Max-Intervall verzögern.
- **LED-Kanalreihenfolge:** `NEO_RGB` ist ungewöhnlich, die meisten Onboard-NeoPixel sind `NEO_GRB`. Farben (Gelb/Grün/Blau/Rot) am Gerät kontrollieren.
- **Stack des Sensor-Tasks:** 4096 Byte können für die DFRobot-/Adafruit-Libs knapp sein. Mit `uxTaskGetStackHighWaterMark()` messen.
- **Mutex-Wartezeit:** `portMAX_DELAY` in `sensorsGetValues` blockiert die Main-Loop, falls der Task hängt. Ein Timeout wäre robuster.
- **LED-Feedback:** Beim Long-Press fehlt `ledSetState(LED_RESET)` vor `factoryReset()`. `LED_PAIRING`/`LED_RESET` sind sonst nirgends gesetzt.
- **„Initialized successfully"** erscheint auch, wenn nur 1 von 3 Sensoren funktioniert. Pro Sensor loggen wäre klarer.
- **LED-Debug-Ausgabe:** `ledSetState` gibt `String(state)` als Zahl aus und enthält zehn duplizierte `Serial.println`-Zeilen. Ein `ledStateName()`-Helper würde das vereinfachen.

## Vorgeschlagene Reihenfolge

1. Punkte 1–3 (Recovery-Logik, Mehrfach-`begin()`, Reboot-Loop)
2. Punkt 5 (Fall-Alarm-Timeout)
3. `report()`-Aufrufe und Radar-Validität
4. Aufräumen (ungenutzte Defines, Kommentare, Stil)
