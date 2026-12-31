# Database

Applies versioned database changes at server startup. Migration modules live in `server/_migrations`; this helper loads and validates them, then tracks successful migrations in table `update_history`.

## Flow

```text
server/app.js initializes database
  -> runMigrations()
  -> load sorted *.js files from server/_migrations
  -> validate migration IDs and synchronous { id, up } exports
  -> skip IDs already in update_history
  -> run each pending up(database) and record its ID in one transaction
```

If a migration fails, its transaction is rolled back and its ID is not recorded, so it can be retried on a later startup.

## Migration module

Each file in `server/_migrations` must be a real migration and export a unique string `id` and a synchronous `up(database)` function. Migrations use synchronous `better-sqlite3` calls; do not declare `up` as `async` or return a Promise. Filenames determine execution order; use a stable prefix to place a migration correctly.

For example, a migration file named `001_add_example_column.js` could contain:

```js
module.exports = {
    id: "001_add_example_column",

    up(database) {
        database.exec("ALTER TABLE settings ADD COLUMN exampleColumn TEXT");
    }
};
```

Replace the filename, ID, and database change with those needed for the actual migration.

The shipped `healthcore_database.db-schema` snapshot keeps `update_history` rows with `type = 'database'`. These rows mark migrations already represented by the snapshot. The schema-generation script removes all other table data, including commit history and user data.

Do not add example or placeholder JavaScript files to `server/_migrations`: every `.js` file there is loaded and treated as a pending migration.

## Files

| File | Role |
|------|------|
| `databaseMigrations.js` | Loads, validates, and applies pending migrations |
