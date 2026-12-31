import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import path from "node:path";

const startScript = path.join(process.cwd(), "scripts", "start-standalone.mjs");

test("npm start runs the standalone server with static assets and CLI options", (t) => {
  const packageJson = JSON.parse(readFileSync("package.json", "utf8"));
  assert.match(packageJson.scripts.start, /(^|\s)node\s+scripts\/start-standalone\.mjs(\s|$)/);
  assert.doesNotMatch(packageJson.scripts.start, /\bnext\s+start\b/);

  const root = mkdtempSync(path.join(process.cwd(), ".standalone-start-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, ".next", "standalone"), { recursive: true });
  mkdirSync(path.join(root, ".next", "static", "chunks"), { recursive: true });
  writeFileSync(path.join(root, ".next", "static", "chunks", "app.js"), "static asset");
  mkdirSync(path.join(root, "public"), { recursive: true });
  writeFileSync(path.join(root, "public", "favicon.txt"), "public asset");
  writeFileSync(path.join(root, ".next", "standalone", "server.js"), `
    const fs = require("node:fs");
    fs.writeFileSync(process.env.START_TEST_RESULT, JSON.stringify({
      hostname: process.env.HOSTNAME,
      port: process.env.PORT,
      dataDir: process.env.NIGHTHAWK_DATA_DIR,
      cwd: process.cwd(),
      staticAsset: fs.readFileSync(".next/static/chunks/app.js", "utf8"),
      publicAsset: fs.readFileSync("public/favicon.txt", "utf8"),
    }));
  `);
  const resultFile = path.join(root, "result.json");
  const result = spawnSync(process.execPath, [
    startScript, "--hostname", "127.0.0.1", "--port", "41748",
  ], {
    cwd: root,
    env: {
      ...process.env,
      START_TEST_RESULT: resultFile,
      HOSTNAME: "unused",
      PORT: "unused",
      NIGHTHAWK_DATA_DIR: "relative-data",
    },
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(`${result.stdout}${result.stderr}`, /does not work with.*standalone/i);
  assert.deepEqual(JSON.parse(readFileSync(resultFile, "utf8")), {
    hostname: "127.0.0.1",
    port: "41748",
    dataDir: path.join(root, "relative-data"),
    cwd: path.join(root, ".next", "standalone"),
    staticAsset: "static asset",
    publicAsset: "public asset",
  });
});

test("start script fails clearly when the standalone build is missing", (t) => {
  const root = mkdtempSync(path.join(process.cwd(), ".standalone-missing-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, [startScript], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Run "npm run build"/);
});
