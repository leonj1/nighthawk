import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

const root = process.cwd();

function dockerignoreMatches(patterns, file) {
  let ignored = false;
  for (const raw of patterns) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const negated = line.startsWith("!");
    const pattern = (negated ? line.slice(1) : line).replace(/^\/+|\/+$/g, "");
    const regex = new RegExp(`^${pattern
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*\*\//g, "(?:.*/)?")
      .replace(/\*\*/g, ".*")
      .replace(/\*/g, "[^/]*")
      .replace(/\?/g, "[^/]")}$`);
    if (regex.test(file)) ignored = !negated;
  }
  return ignored;
}

function findEnvironmentFiles(directory, base = directory) {
  const found = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") found.push(...findEnvironmentFiles(target, base));
    } else if (entry.name.startsWith(".env")) {
      found.push(path.relative(base, target));
    }
  }
  return found;
}

test("Docker build context excludes local environment files", () => {
  const patterns = readFileSync(path.join(root, ".dockerignore"), "utf8").split(/\r?\n/);
  for (const file of [".env", ".env.local", ".env.production", ".env.production.local"]) {
    assert.equal(dockerignoreMatches(patterns, file), true, `${file} must be excluded from the Docker build context`);
  }
});

test("production build omits local environment files from the standalone artifact", { timeout: 120_000 }, (t) => {
  const directory = mkdtempSync(path.join(root, ".container-packaging-test-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  for (const entry of ["app", "scripts", "instrumentation.ts", "next.config.ts", "package.json", "package-lock.json", "tsconfig.json"]) {
    cpSync(path.join(root, entry), path.join(directory, entry), { recursive: true });
  }
  symlinkSync(path.join(root, "node_modules"), path.join(directory, "node_modules"), process.platform === "win32" ? "junction" : "dir");

  const fixture = "NIGHTHAWK_SYNTHETIC_ENV=test-only\n";
  writeFileSync(path.join(directory, ".env.production"), fixture);

  execFileSync(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "build"], {
    cwd: directory,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });

  const standalone = path.join(directory, ".next", "standalone");
  assert.ok(existsSync(path.join(standalone, "server.js")), "standalone server was not generated");
  const leaked = findEnvironmentFiles(standalone);
  assert.deepEqual(leaked, [], `local environment files leaked into standalone output: ${leaked.join(", ")}`);
  assert.equal(readFileSync(path.join(directory, ".env.production"), "utf8"), fixture);
});
