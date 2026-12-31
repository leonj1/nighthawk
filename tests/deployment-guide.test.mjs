import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const deploymentGuide = readFileSync(new URL("../DEPLOYMENT.md", import.meta.url), "utf8")
  .replace(/\s+/g, " ");

test("deployment guide documents the two-second monitoring and refresh intervals", () => {
  assert.match(deploymentGuide, /The Node server checks every configured instance every 2 seconds/);
  assert.match(deploymentGuide, /The pages refresh every 2 seconds\./);
  assert.doesNotMatch(deploymentGuide, /\b10 seconds\b/);
});
