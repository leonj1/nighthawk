import assert from "node:assert/strict";
import { test } from "node:test";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { parse } from "yaml";

const root = process.cwd();
const entrypoint = path.join(root, "scripts", "entrypoint.sh");

function hasKey(value, key) {
  if (!value || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some((entry) => hasKey(entry, key));
  return Object.entries(value).some(([entryKey, entry]) => entryKey === key || hasKey(entry, key));
}

function runEntrypoint(uid, args) {
  const directory = mkdtempSync(path.join(root, ".container-user-test-"));
  const bin = path.join(directory, "bin");
  const data = path.join(directory, "data");
  const log = path.join(directory, "commands.log");
  mkdirSync(bin);
  mkdirSync(data);
  const writeScript = (name, body) => {
    const filename = path.join(bin, name);
    writeFileSync(filename, `#!/bin/sh\n${body}\n`);
    chmodSync(filename, 0o755);
  };
  writeScript("id", String.raw`printf '%s\n' "$FAKE_UID"`);
  writeScript("chown", String.raw`printf 'chown:%s\n' "$*" >> "$FAKE_LOG"`);
  writeScript("su-exec", String.raw`printf 'su-exec:%s\n' "$*" >> "$FAKE_LOG"`);
  const result = spawnSync("sh", [entrypoint, ...args], {
    cwd: root,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      FAKE_UID: String(uid),
      FAKE_LOG: log,
      NIGHTHAWK_DATA_DIR: data,
    },
  });
  const entries = existsSync(log)
    ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean)
    : [];
  return { directory, data, result, entries };
}

test("deployment manifest does not override the container user", () => {
  const deployment = parse(readFileSync(path.join(root, ".deploy.yml"), "utf8"));
  assert.equal(hasKey(deployment, "RAILWAY_RUN_UID"), false);
});

test("container entrypoint provisions the volume then drops root privileges", (t) => {
  const { directory, data, result, entries } = runEntrypoint(0, ["node", "server.js"]);
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(entries, [
    `chown:-R nextjs:nodejs ${data}`,
    "su-exec:nextjs:nodejs node server.js",
  ]);
});

test("container entrypoint leaves non-root startup untouched", (t) => {
  const { directory, result, entries } = runEntrypoint(1001, ["/bin/echo", "server"]);
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), "server");
  assert.deepEqual(entries, []);
});

test("Dockerfile runs the privilege-dropping entrypoint", () => {
  const dockerfile = readFileSync(path.join(root, "Dockerfile"), "utf8");
  assert.match(dockerfile, /^COPY scripts\/entrypoint\.sh \/usr\/local\/bin\/nighthawk-entrypoint\.sh$/m);
  assert.match(dockerfile, /^ENTRYPOINT \["\/usr\/local\/bin\/nighthawk-entrypoint\.sh"\]$/m);
});
