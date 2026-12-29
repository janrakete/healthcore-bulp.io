const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

test("production preflight fails before touching existing PM2 processes", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "healthcore-preflight-"));
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  try {
    fs.copyFileSync(path.resolve(__dirname, "../../../production-start.sh"), path.join(dir, "production-start.sh"));
    fs.writeFileSync(path.join(dir, ".env"), "CONF_osRootUser=" + os.userInfo().username + "\n");
    fs.writeFileSync(path.join(dir, "config.js"), "exports.securityConfigAssert = () => { throw new Error('test preflight failure'); };\n");
    fs.writeFileSync(path.join(bin, "getent"), "#!/bin/sh\nprintf 'user:x:1:1::/tmp:/bin/sh\\n'\n", { mode: 0o755 });
    for (const command of ["systemctl", "pm2"]) {
      fs.writeFileSync(path.join(bin, command), "#!/bin/sh\ntouch '" + path.join(dir, command + "-called") + "'\n", { mode: 0o755 });
    }
    fs.symlinkSync(process.execPath, path.join(bin, "node"));

    const result = spawnSync("bash", ["production-start.sh"], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, PATH: bin + path.delimiter + process.env.PATH },
    });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("test preflight failure");
    expect(fs.existsSync(path.join(dir, "systemctl-called"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "pm2-called"))).toBe(false);
  }
  finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
