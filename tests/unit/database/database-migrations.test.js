const fs       = require("fs");
const os       = require("os");
const path     = require("path");
const Database = require("better-sqlite3");

const { runMigrations } = require("../../../server/libs/database/databaseMigrations");
const { databaseSchemaCreate } = require("../../scripts/database-delete-all-data-schema");

let database;
let tempDirectory;

function migrationWrite(filename, source) {
  fs.writeFileSync(path.join(tempDirectory, filename), source);
}

beforeEach(() => {
  tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "healthcore-database-test-"));
  database = new Database(":memory:");
  database.exec("CREATE TABLE update_history (migrationID TEXT NOT NULL, type TEXT NOT NULL)");
  global.database = database;
  global.common = { conLog: jest.fn() };
});

afterEach(() => {
  database.close();
  delete global.database;
  delete global.common;
  fs.rmSync(tempDirectory, { recursive: true, force: true });
});

describe("database migrations", () => {
  test("applies a migration once and records its ID in the same database", () => {
    migrationWrite("001_create_test_table.js", `
      module.exports = {
        id: "001_create_test_table",
        up(database) {
          database.exec("CREATE TABLE test_table (value TEXT)");
        }
      };
    `);

    runMigrations(tempDirectory);
    runMigrations(tempDirectory);

    expect(database.prepare("SELECT name FROM sqlite_master WHERE name = 'test_table'").get()).toBeDefined();
    expect(database.prepare("SELECT migrationID FROM update_history WHERE type = 'database'").all())
      .toEqual([{ migrationID: "001_create_test_table" }]);
  });

  test("rolls back a failed migration without recording its ID", () => {
    migrationWrite("001_failed_migration.js", `
      module.exports = {
        id: "001_failed_migration",
        up(database) {
          database.exec("CREATE TABLE should_rollback (value TEXT)");
          throw new Error("migration failed");
        }
      };
    `);

    expect(() => runMigrations(tempDirectory)).toThrow("migration failed");
    expect(database.prepare("SELECT name FROM sqlite_master WHERE name = 'should_rollback'").get()).toBeUndefined();
    expect(database.prepare("SELECT migrationID FROM update_history WHERE type = 'database'").all()).toEqual([]);
  });

  test("rejects asynchronous migration functions before applying them", () => {
    migrationWrite("001_async_migration.js", `
      module.exports = {
        id: "001_async_migration",
        async up(database) {
          database.exec("CREATE TABLE should_not_exist (value TEXT)");
        }
      };
    `);

    expect(() => runMigrations(tempDirectory)).toThrow("up must be synchronous");
    expect(database.prepare("SELECT name FROM sqlite_master WHERE name = 'should_not_exist'").get()).toBeUndefined();
    expect(database.prepare("SELECT migrationID FROM update_history WHERE type = 'database'").all()).toEqual([]);
  });

  test("rejects a Promise returned from a synchronous migration function", () => {
    migrationWrite("001_promise_migration.js", `
      module.exports = {
        id: "001_promise_migration",
        up() {
          return Promise.resolve();
        }
      };
    `);

    expect(() => runMigrations(tempDirectory)).toThrow("must complete synchronously");
    expect(database.prepare("SELECT migrationID FROM update_history WHERE type = 'database'").all()).toEqual([]);
  });
});

describe("database schema snapshot", () => {
  test("preserves applied migration IDs while clearing other rows", () => {
    const sourceFilename = path.join(tempDirectory, "current.db");
    const schemaFilename = path.join(tempDirectory, "schema.db");
    const sourceDatabase = new Database(sourceFilename);
    sourceDatabase.exec(`
      CREATE TABLE update_history (migrationID TEXT NOT NULL, type TEXT NOT NULL);
      CREATE TABLE devices (deviceID INTEGER PRIMARY KEY AUTOINCREMENT, uuid TEXT);
      INSERT INTO update_history VALUES ('001_add_devices', 'database');
      INSERT INTO update_history VALUES ('commit-abc', 'commit');
      INSERT INTO devices (uuid) VALUES ('private-device');
    `);
    sourceDatabase.close();

    const logSpy = jest.spyOn(console, "log").mockImplementation(() => {});
    try {
      databaseSchemaCreate(sourceFilename, schemaFilename);
    }
    finally {
      logSpy.mockRestore();
    }

    const schemaDatabase = new Database(schemaFilename, { readonly: true });
    expect(schemaDatabase.prepare("SELECT migrationID, type FROM update_history").all())
      .toEqual([{ migrationID: "001_add_devices", type: "database" }]);
    expect(schemaDatabase.prepare("SELECT * FROM devices").all()).toEqual([]);
    expect(schemaDatabase.prepare("SELECT * FROM sqlite_sequence").all()).toEqual([]);
    schemaDatabase.close();

    const originalDatabase = new Database(sourceFilename, { readonly: true });
    expect(originalDatabase.prepare("SELECT * FROM devices").all()).toHaveLength(1);
    expect(originalDatabase.prepare("SELECT * FROM update_history").all()).toHaveLength(2);
    originalDatabase.close();
  });
});
