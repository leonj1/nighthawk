import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadBindings, transform } from "next/dist/build/swc/index.js";
import * as status from "../app/lib/status.ts";
import * as checkTime from "../app/lib/check-time.ts";
import * as uptime from "../app/lib/uptime.ts";

const require = createRequire(import.meta.url);
const dashboard = readFileSync(new URL("../app/dashboard/page.tsx", import.meta.url), "utf8");
const instances = readFileSync(new URL("../app/instances/instances-view.tsx", import.meta.url), "utf8");
const clientSource = readFileSync(new URL("../app/lib/use-platforms.ts", import.meta.url), "utf8");
await loadBindings();
const { code: instancesCode } = await transform(instances, {
  filename: "instances-view.tsx",
  jsc: { parser: { syntax: "typescript", tsx: true }, transform: { react: { runtime: "automatic" } } },
  module: { type: "commonjs" },
});
const { code: clientCode } = await transform(clientSource, {
  filename: "use-platforms.ts",
  jsc: { parser: { syntax: "typescript" } },
  module: { type: "commonjs" },
});

function findElement(node, predicate) {
  if (!node || typeof node !== "object") return undefined;
  if (predicate(node)) return node;
  for (const child of React.Children.toArray(node.props?.children)) {
    const match = findElement(child, predicate);
    if (match) return match;
  }
}

function loadClient(fetch) {
  const exports = {};
  runInNewContext(clientCode, {
    exports, fetch, Error, URLSearchParams, encodeURIComponent,
    require(name) {
      if (name === "react") return { useEffect: () => {}, useState: () => [] };
      if (name === "./status") return status;
      return require(name);
    },
  });
  return exports;
}

function loadInstancesView({ platforms, deleteClient, confirm }) {
  const hooks = [];
  let cursor = 0;
  const exports = {};
  runInNewContext(instancesCode, {
    exports,
    window: { confirm },
    Error,
    require(name) {
      if (name === "react") return {
        ...React,
        useEffect: () => {},
        useState(initial) {
          const index = cursor++;
          if (!(index in hooks)) hooks[index] = initial;
          return [hooks[index], (update) => {
            hooks[index] = typeof update === "function" ? update(hooks[index]) : update;
          }];
        },
      };
      if (name === "next/link") return ({ children, ...props }) => React.createElement("a", props, children);
      if (name === "next/navigation") return { useRouter: () => ({ push: () => {} }) };
      if (name === "../lib/use-platforms") return {
        ...deleteClient,
        usePlatforms: () => ({ platforms, setPlatforms: () => {}, error: "" }),
      };
      if (name === "../lib/check-time") return checkTime;
      if (name === "../lib/uptime") return uptime;
      if (name === "../lib/status") return status;
      return require(name);
    },
  });
  return { render() { cursor = 0; return exports.default({ platformId: "p" }); } };
}

async function rejection(promise) {
  let error;
  try { await promise; } catch (caught) { error = caught; }
  assert.ok(error, "Expected deletion to reject.");
  return error;
}

test("delete helpers report retryable errors for empty or non-JSON failure responses", async () => {
  let response = new Response(null, { status: 500 });
  const api = loadClient(async () => response);
  assert.equal((await rejection(api.deletePlatform("p"))).message, "Unable to delete platform. Please try again.");
  response = new Response("<html>bad gateway</html>", { status: 502, headers: { "Content-Type": "text/html" } });
  assert.equal((await rejection(api.deleteInstance("p", "https://one.example.com/"))).message, "Unable to delete instance. Please try again.");
  response = Response.json({ error: "Server busy." }, { status: 500 });
  assert.equal((await rejection(api.deletePlatform("p"))).message, "Server busy.");
});

test("platform deletion failure shows a retryable message instead of a JSON parse error", async () => {
  const deleteClient = loadClient(() => Promise.resolve(new Response(null, { status: 500 })));
  let confirmed = false;
  const view = loadInstancesView({
    platforms: [{ id: "p", name: "Example", instances: ["https://one.example.com/"] }],
    deleteClient,
    confirm: () => { confirmed = true; return true; },
  });
  const button = findElement(view.render(), (element) => element.type === "button" && element.props.className === "delete-platform-button");
  assert.ok(button);
  button.props.onClick();
  await new Promise((resolve) => setImmediate(resolve));
  const html = renderToStaticMarkup(view.render());
  assert.equal(confirmed, true);
  assert.ok(html.includes('role="alert">Unable to delete platform. Please try again.</p>'));
  assert.ok(!html.includes("Unexpected end of JSON input"));
  assert.ok(!html.includes("Failed to execute 'json'"));
});

test("platform cards do not expose delete controls", () => {
  assert.doesNotMatch(dashboard, /Delete platform/);
  assert.doesNotMatch(dashboard, /delete-platform-button/);
});

test("instances page confirms before deleting a platform", () => {
  assert.match(instances, /window\.confirm\(`Delete \$\{platform\.name\} and all of its instances\? This cannot be undone\.`\)/);
  assert.match(instances, /\{deletingPlatform \? "Deleting…" : "Delete platform"\}/);
  assert.match(instances, /await deletePlatform\(platform\.id\)/);
  assert.match(instances, /router\.push\("\/dashboard"\)/);
});
