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
import { statusHelp } from "./status-help-view.mjs";

const require = createRequire(import.meta.url);
await loadBindings();
const hookModule = await transform(readFileSync(new URL("../app/lib/use-platforms.ts", import.meta.url), "utf8"), {
  filename: "use-platforms.ts",
  jsc: { parser: { syntax: "typescript" } },
  module: { type: "commonjs" },
});
const dashboardModule = await transform(readFileSync(new URL("../app/dashboard/page.tsx", import.meta.url), "utf8"), {
  filename: "page.tsx",
  jsc: { parser: { syntax: "typescript", tsx: true }, transform: { react: { runtime: "automatic" } } },
  module: { type: "commonjs" },
});
const unreadableWarning = "The saved browser import is unreadable and could not be loaded. Server platforms are shown instead.";
const flush = () => new Promise((resolve) => setImmediate(resolve));

test("an unreadable saved browser import does not block server platforms or repeat on refresh", async () => {
  const serverPlatforms = [{ id: "seeded", name: "seeded.example.com", instances: ["https://a.seeded.example.com"] }];
  const requests = [];
  const saved = new Map([[status.storageKey, "{"]]);
  const localStorage = {
    getItem: (key) => saved.get(key) ?? null,
    removeItem: (key) => saved.delete(key),
    setItem: (key, value) => saved.set(key, String(value)),
  };
  const fetch = async (url, options = {}) => {
    requests.push({ url: String(url), method: options.method ?? "GET" });
    return { ok: true, json: async () => serverPlatforms };
  };
  let effect;
  let refresh;
  const states = [];
  let cursor = 0;
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!(index in states)) states[index] = initial;
      return [states[index], (update) => {
        states[index] = typeof update === "function" ? update(states[index]) : update;
      }];
    },
    useEffect(callback) { effect = callback; },
  };
  const exports = {};
  runInNewContext(hookModule.code, {
    exports,
    fetch,
    window: { localStorage },
    setInterval(callback) { refresh = callback; return 1; },
    clearInterval() {},
    require(name) {
      if (name === "react") return react;
      if (name === "./status") return status;
      return require(name);
    },
  });
  const render = () => {
    cursor = 0;
    return exports.usePlatforms();
  };

  render();
  const cleanup = effect();
  await flush();
  let result = render();
  assert.deepEqual(result.platforms, serverPlatforms);
  assert.equal(result.error, "", "server results remain available");
  assert.equal(result.importError, unreadableWarning);
  assert.deepEqual(requests, [{ url: "/api/platforms", method: "GET" }], "the unreadable import is not posted");
  assert.equal(saved.has(status.storageKey), false, "the unreadable entry is not parsed again");

  refresh();
  await flush();
  result = render();
  assert.equal(result.error, "");
  assert.equal(result.importError, unreadableWarning, "the warning remains visible after monitoring refreshes");
  assert.deepEqual(requests, [
    { url: "/api/platforms", method: "GET" },
    { url: "/api/platforms", method: "GET" },
  ]);
  cleanup();
});

test("the dashboard shows the browser import notice separately from monitoring errors", () => {
  const platform = { id: "seeded", name: "seeded.example.com", instances: ["https://a.seeded.example.com"] };
  let incidentError = "not rendered";
  const exports = {};
  runInNewContext(dashboardModule.code, {
    exports,
    require(name) {
      if (name === "react") return { ...React, useEffect() {}, useState: (initial) => [initial, () => {}] };
      if (name === "../lib/status") return status;
      if (name === "../lib/uptime") return uptime;
      if (name === "../lib/use-platforms") return {
        savePlatforms: async () => [],
        usePlatforms: () => ({ platforms: [platform], setPlatforms: () => {}, error: "", importError: unreadableWarning }),
      };
      if (name === "../lib/health-url") return {};
      if (name === "./recent-incidents") return {
        RecentIncidents: ({ error }) => {
          incidentError = error;
          return React.createElement("aside", { "data-incidents-error": error });
        },
      };
      if (name === "./status-help") return statusHelp;
      if (name === "next/link") return ({ children, ...props }) => React.createElement("a", props, children);
      return require(name);
    },
  });
  const html = renderToStaticMarkup(exports.default());
  assert.match(html, /href="\/instances\/seeded"/, "server platforms render despite the import warning");
  assert.match(html, /role="status">The saved browser import is unreadable and could not be loaded\. Server platforms are shown instead\.<\/p>/);
  assert.doesNotMatch(html, /Expected property name|JSON/);
  assert.equal(incidentError, "", "the browser import does not mark incident history as unavailable");
});
