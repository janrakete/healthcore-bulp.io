/**
 * =============================================================================================
 * Database Migrations
 * ===================
 * Loads migration modules from server/_migrations, applies unapplied migrations
 * in transactions, and records successful IDs in update_history.
 *
 * Example: after a migration with ID "add-index" succeeds, that ID is recorded
 * so a later run skips the same migration.
 */

const fs        = require("fs");
const path      = require("path");

/**
 * Reads all migration modules from a directory and returns them sorted by filename.
 * @param {string} migrationsDir
 * @returns {Array<{ id: string, up: Function, sourceFile: string }>}
 */
function loadMigrations(migrationsDir) {
    if (!fs.existsSync(migrationsDir)) {
        return [];
    }

    const files = fs.readdirSync(migrationsDir).filter((file) => file.endsWith(".js")).sort(); // Sort files alphabetically to ensure correct order

    const migrations = [];
    for (const file of files) {
        const migrationPath = path.join(migrationsDir, file);
        const migration     = require(migrationPath);

        if (!migration || typeof migration.id !== "string" || typeof migration.up !== "function") { // Migration must export an object with id (string) and up (function)
            throw new 
            Error("Invalid migration module: " + file + " (expected { id, up })");
        }

        if (migration.up.constructor.name === "AsyncFunction") { // Migration must be also synchronous
            throw new Error("Invalid migration module: " + file + " (up must be synchronous)");
        }

        migrations.push({
            id: migration.id,
            up: migration.up,
            sourceFile: file,
        });
    }

    return migrations;
}

/**
 * Applies pending migrations in a transaction and stores progress in update_history.
 * @param {string} migrationsDir - Directory containing migration modules
 * @throws {Error} If a migration fails or is invalid
 */
function runMigrations(migrationsDir = path.resolve(__dirname, "../../_migrations")) {
    const appliedRows   = database.prepare("SELECT migrationID FROM update_history WHERE type = 'database'").all(); // get list of applied migrations
    const appliedSet    = new Set(appliedRows.map((row) => row.migrationID));

    const migrations        = loadMigrations(migrationsDir);
    const migrationIdSet    = new Set();

    for (const migration of migrations) { // check for duplicate migration IDs in the loaded migrations
        if (migrationIdSet.has(migration.id)) {
            throw new Error("Duplicate migration ID detected: " + migration.id);
        }
        migrationIdSet.add(migration.id);
    }

    for (const migration of migrations) { // apply pending migrations
        if (appliedSet.has(migration.id)) {
            continue;
        }

        common.conLog("Database migration: Applying " + migration.id + " (" + migration.sourceFile + ")", "yel");

        const transaction = database.transaction(() => {
            const result = migration.up(database); // Run the migration synchronously
            if (result && typeof result.then === "function") { // Migration returned a promise, which is not allowed (must be synchronous)
                throw new Error("Migration " + migration.id + " must complete synchronously.");
            }

            database.prepare("INSERT INTO update_history (migrationID, type) VALUES (?, 'database')").run(migration.id);
        });

        transaction();
        common.conLog("Database migration: Applied " + migration.id, "gre");
    }
}

module.exports =  { runMigrations };
