import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadBindings, transform } from "next/dist/build/swc/index.js";
import * as status from "../app/lib/status.ts";
import * as uptime from "../app/lib/uptime.ts";
import * as checkTime from "../app/lib/check-time.ts";

const require = createRequire(import.meta.url);
await loadBindings();
const { code } = await transform(readFileSync(new URL("../app/instances/instances-view.tsx", import.meta.url), "utf8"), {
  filename: "instances-view.tsx",
  jsc: { parser: { syntax: "typescript", tsx: true }, transform: { react: { runtime: "automatic" } } },
  module: { type: "commonjs" },
});

const east = "http://127.0.0.1:41749/east";
const west = "http://127.0.0.1:41749/west";
const health = "http://127.0.0.1:41749/health";
const platform = {
  id: "platform-1",
  name: "127.0.0.1",
  instances: [east, west],
  healthUrls: { [east]: health, [west]: health },
  createdAt: "2026-10-01T00:00:00Z",
  stateHistory: {
    [east]: [{ status: "healthy", timestamp: "2026-10-01T00:00:00Z" }],
    [west]: [{ status: "warning", timestamp: "2026-10-01T00:00:00Z" }],
  },
};

const exports = {};
runInNewContext(code, {
  exports,
  require(name) {
    if (name === "react") return React;
    if (name === "next/navigation") return { useRouter: () => ({ push() {} }) };
    if (name === "next/link") return ({ children, ...props }) => React.createElement("a", props, children);
    if (name === "../lib/use-platforms") return {
      usePlatforms: () => ({ platforms: [platform], setPlatforms() {}, error: "" }),
      deleteInstance: async () => {},
      deletePlatform: async () => {},
    };
    if (name === "../lib/check-time") return checkTime;
    if (name === "../lib/uptime") return uptime;
    if (name === "../lib/status") return status;
    return require(name);
  },
});

test("instance cards identify their deployment URLs when they share a host and health endpoint", () => {
  const html = renderToStaticMarkup(React.createElement(exports.default, { platformId: platform.id }));
  const cards = [...html.matchAll(/<article class="instance-column"[^>]*>(.*?)<\/article>/g)].map((match) => match[1]);
  assert.equal(cards.length, 2);
  const headings = cards.map((card) => card.match(/<h3[^>]*>(.*?)<\/h3>/)?.[1]);
  assert.deepEqual(headings, [east, west], "card headings identify each configured deployment URL");
  assert.ok(cards[0].includes("aria-label=\"Online\""), "east card keeps its own health history");
  assert.ok(cards[1].includes("aria-label=\"Offline\""), "west card keeps its own health history");
  const deleteButtons = [...html.matchAll(/<button[^>]*class="delete-instance-button"[^>]*>/g)].map((match) => match[0]);
  assert.equal(deleteButtons.length, 2);
  assert.ok(deleteButtons[0].includes(`aria-label="Delete instance ${east}"`));
  assert.ok(deleteButtons[1].includes(`aria-label="Delete instance ${west}"`));
});
