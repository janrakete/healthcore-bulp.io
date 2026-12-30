/**
 * Integration tests for POST /update/install
 */

jest.mock("../../../config", () => ({
  CONF_repositoryURL: "owner/repo/commits/master",
}));
jest.mock("child_process", () => ({ spawn: jest.fn() }));
jest.mock("extract-zip", () => jest.fn());

const { EventEmitter }                   = require("events");
const { spawn }                          = require("child_process");
const express                            = require("express");
const request                            = require("supertest");
const { createTestDatabase, setupGlobals } = require("../../setup");

let db, app, originalFetch, rsyncProcess, rsyncArgs;

const commitsGet = () => db.prepare("SELECT migrationID FROM update_history WHERE type = 'commit'").all().map((row) => row.migrationID);

async function waitFor(condition) {
  while (!condition()) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

beforeAll(() => {
  db = createTestDatabase();
  setupGlobals(db);
  originalFetch = global.fetch;
  app = express();
  app.use("/update", require("../../../server/routes/update"));
});

afterAll(() => {
  global.fetch = originalFetch;
  db.close();
});

beforeEach(() => {
  db.prepare("DELETE FROM update_history WHERE type = 'commit'").run();
  rsyncProcess = null;

  global.fetch = jest.fn(async () => ({
    ok:          true,
    json:        async () => ({ sha: "abc123" }),
    arrayBuffer: async () => new ArrayBuffer(0),
  }));

  spawn.mockReset();
  spawn.mockImplementation((command, args) => {
    const child = new EventEmitter();
    child.unref = () => {};
    if (command === "rsync") { // stays pending until the test closes it
      rsyncProcess = child;
      rsyncArgs    = args;
    }
    else {
      setImmediate(() => child.emit("close", 0));
    }
    return child;
  });
});

async function installStart() {
  const response = await request(app).post("/update/install");
  if (response.status === 200) {
    await waitFor(() => rsyncProcess !== null);
  }
  return response;
}

async function rsyncFinish(exitCode) {
  rsyncProcess.emit("close", exitCode);
  await new Promise((resolve) => setTimeout(resolve, 100)); // let the update finish or fail
}

describe("POST /update/install", () => {
  it("protects local data from rsync --delete", async () => {
    await installStart();

    const excludes = rsyncArgs.filter((value, index) => rsyncArgs[index - 1] === "--exclude");
    expect(excludes).toEqual(expect.arrayContaining([
      ".env.local", "*.db", "*.db-wal", "*.db-shm", "*.pem", "push-firebase-admin.json",
      "/bridge-matter/storage", "/server/libs/llm/models",
    ]));

    await rsyncFinish(0);
  });

  it("records the commit only after the files have been copied", async () => {
    await installStart();
    expect(commitsGet()).toEqual([]);

    await rsyncFinish(0);
    expect(commitsGet()).toEqual(["abc123"]);
  });

  it("records nothing when copying fails, so the update can be retried", async () => {
    await installStart();
    await rsyncFinish(23);
    expect(commitsGet()).toEqual([]);

    rsyncProcess = null;
    const retry = await installStart();
    expect(retry.status).toBe(200);
    await rsyncFinish(0);
  });

  it("rejects a second installation while one is running", async () => {
    await installStart();

    const second = await request(app).post("/update/install");
    expect(second.status).toBe(400);
    expect(second.body.error).toBe("An update is already in progress.");

    await rsyncFinish(0);
  });
});
