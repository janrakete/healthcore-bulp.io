# Integrations

Provides database helpers for external-provider accounts and their synchronization history. It does not implement provider API calls; the server's integration handlers use these helpers around the provider-specific work.

## Flow

```text
integration handler
  -> list enabled accounts (decrypt stored tokens)
  -> perform provider sync
  -> record sync start
  -> update refreshed access token / expiry if needed
  -> record sync completion or error
```

Account metadata is read from JSON. Access and refresh tokens are encrypted with AES-256-GCM when `CONF_integrationAccountsSecret` is set. Without that setting, token values are stored as plain text.

## Files

| File | Role |
|------|------|
| `integrationAccounts.js` | Lists accounts, updates tokens, and records sync runs |

The helpers use the initialized global SQLite `database`.
