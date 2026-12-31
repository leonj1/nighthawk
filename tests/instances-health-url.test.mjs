import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadBindings, transform } from "next/dist/build/swc/index.js";
import * as checkTime from "../app/lib/check-time.ts";
import * as health from "../app/lib/health-url.ts";
import * as status from "../app/lib/status.ts";
import * as uptime from "../app/lib/uptime.ts";

const require = createRequire(import.meta.url);
await loadBindings();
const { code } = await transform(readFileSync(new URL("../app/instances/instances-view.tsx", import.meta.url), "utf8"), {
  filename: "instances-view.tsx",
  jsc: { parser: { syntax: "typescript", tsx: true }, transform: { react: { runtime: "automatic" } } },
  module: { type: "commonjs" },
});

function renderView(platform) {
  const exports = {};
  runInNewContext(code, {
    exports,
    require(name) {
      if (name === "react") return { ...React, useState: (initial) => [initial, () => {}] };
      if (name === "../lib/use-platforms") return {
        usePlatforms: () => ({ platforms: [platform] }),
        deleteInstance: async () => {},
        deletePlatform: async () => {},
      };
      if (name === "../lib/status") return status;
      if (name === "../lib/check-time") return checkTime;
      if (name === "../lib/uptime") return uptime;
      if (name === "../lib/health-url") return health;
      if (name === "next/link") return ({ children, ...props }) => React.createElement("a", props, children);
      if (name === "next/navigation") return { useRouter: () => ({ push() {} }) };
      return require(name);
    },
  });
  return renderToStaticMarkup(React.createElement(exports.default, { platformId: platform.id }));
}

test("instance details redact health-check query values from text and tooltips", () => {
  const instance = "http://127.0.0.1:23333/node-a";
  const platform = {
    id: "redact", name: "Redact", instances: [instance],
    healthUrls: { [instance]: "http://127.0.0.1:23333/health?token=qa-placeholder&mode=full" },
  };
  const html = renderView(platform);
  assert.doesNotMatch(html, /qa-placeholder/);
  assert.doesNotMatch(html, /mode=full/);
  assert.match(html, /<h3 title="http:\/\/127\.0\.0\.1:23333\/health\?token=REDACTED&amp;mode=REDACTED">/);
  assert.match(html, /<p class="status-note">http:\/\/127\.0\.0\.1:23333\/health\?token=REDACTED&amp;mode=REDACTED<\/p>/);
});

test("instance details leave health-check URLs without query values unchanged", () => {
  const instance = "https://example.com/";
  const platform = { id: "plain", name: "Plain", instances: [instance], healthUrls: { [instance]: "https://example.com/health" } };
  const html = renderView(platform);
  assert.match(html, /<h3 title="https:\/\/example\.com\/health">example.com<\/h3>/);
  assert.match(html, /<p class="status-note">https:\/\/example\.com\/health<\/p>/);
});