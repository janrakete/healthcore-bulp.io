/**
 * Copy healthcore_database.db to healthcore_database.db-schema and delete all data from healthcore_database.db-schema
 * Usage: npm run test:database-schema
 */

const Database  = require("better-sqlite3");
const fs        = require("fs");
const path      = require("path");

/**
 * Copies the current database into the shipped schema file and removes its data.
 * Applied database migration IDs remain so a fresh install skips schema changes
 * that are already included in the snapshot.
 * @param {string} sourceFilename
 * @param {string} schemaFilename
 */
function databaseSchemaCreate(sourceFilename = path.resolve(__dirname, "../../healthcore_database.db"), schemaFilename = path.resolve(__dirname, "../../healthcore_database.db-schema")) {

  if (fs.existsSync(schemaFilename)) {
    fs.unlinkSync(schemaFilename);
  }

  fs.copyFileSync(sourceFilename, schemaFilename);

  const database = new Database(schemaFilename);

  try {
    const allTables = database.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
    ).all().map((row) => row.name);

    const tablesToDelete = allTables.filter((tableName) => tableName !== "update_history"); // Exclude the update_history table from deletion

    console.log("All tables in database: " + (allTables.join(", ") || "none"));
    console.log("Deleting all data from tables except applied database migration history.");

    database.pragma("foreign_keys = OFF");

    for (const tableName of tablesToDelete) {
      const quotedTableName = '"' + tableName.replace(/"/g, '""') + '"';
      database.exec("DELETE FROM " + quotedTableName);
    }

    if (allTables.includes("update_history")) {
      database.exec("DELETE FROM update_history WHERE type IS NULL OR type != 'database'");
    }

    const hasSequenceTable = database.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence'"
    ).get();

    if (hasSequenceTable) {
      database.exec("DELETE FROM sqlite_sequence");
    }

    database.pragma("foreign_keys = ON");
    database.exec("VACUUM");

    console.log("Schema snapshot created: " + schemaFilename);
    console.log("Preserved applied database migration IDs; removed other table data.");
  }
  finally {
    database.close();
  }
}

if (require.main === module) {
  databaseSchemaCreate();
}

module.exports = { databaseSchemaCreate };