# Plexus

Connects Healthcore to the configured Plexus service over WebSocket. The client authenticates with the configured identifier and API key, maintains the connection, and handles supported requests from Plexus.

## Flow

```text
server startup (when CONF_plexusIdentifier is set)
  -> connect to CONF_plexusURL[:CONF_plexusPort]
  -> authenticate with identifier and API key
  -> exchange heartbeat pings/pongs; reconnect after connection loss
  -> handle authenticated login or API-call requests
```

Login checks the submitted credentials against the local user database and returns a JWT on success. An API-call request must include a valid JWT; the client forwards the requested method and path to Healthcore's configured base URL and returns the response.

## Files

| File | Role |
|------|------|
| `PlexusClient.js` | WebSocket lifecycle, authentication, heartbeat, reconnect, and request handling |
