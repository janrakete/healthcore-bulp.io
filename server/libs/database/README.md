# Database

Applies versioned database changes at server startup. Migration modules live in `server/_migrations`; this helper loads and validates them, then tracks successful migrations in `update_history`.

## Flow

```text
server/app.js initializes database
  -> runMigrations()
  -> load sorted *.js files from server/_migrations
  -> validate migration IDs and { id, up } exports
  -> skip IDs already in update_history
  -> run each pending up(database) and record its ID in one transaction
```

If a migration fails, its transaction is rolled back and its ID is not recorded, so it can be retried on a later startup.

## Migration module

Each file must export a unique string `id` and an `up(database)` function. Filenames determine execution order; use a stable prefix to place a migration correctly.

## Files

| File | Role |
|------|------|
| `databaseMigrations.js` | Loads, validates, and applies pending migrations |
