import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("production dependency tree resolves source-map-js to at least 1.2.2", () => {
  const lockfile = JSON.parse(readFileSync(new URL("../package-lock.json", import.meta.url), "utf8"));
  const root = lockfile.packages[""];
  const next = lockfile.packages["node_modules/next"];
  const postcss = lockfile.packages["node_modules/postcss"];
  const sourceMapJs = lockfile.packages["node_modules/source-map-js"];

  assert.ok(root.dependencies.next, "next must be a production dependency");
  assert.ok(next.dependencies.postcss, "next must depend on postcss");
  assert.ok(postcss.dependencies["source-map-js"], "postcss must depend on source-map-js");
  assert.equal(next.dev, undefined, "next must remain in the production tree");
  assert.equal(postcss.dev, undefined, "postcss must remain in the production tree");
  assert.equal(sourceMapJs.dev, undefined, "source-map-js must remain in the production tree");

  const [major, minor, patch] = sourceMapJs.version.split(".").map(Number);
  assert.ok(
    major > 1 || (major === 1 && (minor > 2 || (minor === 2 && patch >= 2))),
    `expected source-map-js >= 1.2.2, got ${sourceMapJs.version}`,
  );
});
