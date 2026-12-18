import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadBindings, transform } from "next/dist/build/swc/index.js";

const require = createRequire(import.meta.url);
await loadBindings();
const { code } = await transform(readFileSync(new URL("../app/events/page.tsx", import.meta.url), "utf8"), {
  filename: "events-page.tsx",
  jsc: { parser: { syntax: "typescript", tsx: true }, transform: { react: { runtime: "automatic" } } },
  module: { type: "commonjs" },
});
const exports = {};
let platforms = [];
runInNewContext(code, { exports, require(name) {
  if (name === "react") return React;
  if (name === "../lib/server/monitor.ts") return { getPlatforms: async () => platforms };
  return require(name);
} });

test("events route renders monitored instances and never presents fabricated events", async () => {
  const empty = renderToStaticMarkup(await exports.default());
  assert.match(empty, /No monitored instances yet\./);
  assert.match(empty, /No events are recorded by the monitoring system\./);
  assert.doesNotMatch(empty, /Instance A|Today|Backend Stance Classifier|47m ago/);

  platforms = [{ id: "prod", name: "Production", instances: ["https://api.example.com"] }];
  const populated = renderToStaticMarkup(await exports.default());
  assert.match(populated, /Production: https:\/\/api\.example\.com/);
  assert.match(populated, /No events are recorded by the monitoring system\./);
  assert.doesNotMatch(populated, /Instance A|Today|Backend Stance Classifier|47m ago/);
});
