import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadBindings, transform } from "next/dist/build/swc/index.js";

const require = createRequire(import.meta.url);
await loadBindings();
const source = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
const { code } = await transform(source, {
  filename: "page.tsx",
  jsc: { parser: { syntax: "typescript", tsx: true }, transform: { react: { runtime: "automatic" } } },
  module: { type: "commonjs" },
});
const exports = {};
runInNewContext(code, {
  exports,
  require(name) {
    if (name === "next/link") return ({ children, ...props }) => React.createElement("a", props, children);
    return require(name);
  },
});
const html = renderToStaticMarkup(React.createElement(exports.default));

test("landing page explains that access is controlled outside Nighthawk", () => {
  assert.match(html, /Nighthawk has no login of its own\./);
  assert.match(html, /Access is controlled outside\s+Nighthawk by your deployment/);
  assert.match(html, /<a[^>]*href="\/dashboard"[^>]*>Continue to dashboard<\/a>/);
  assert.doesNotMatch(html, />\s*Log in\s*</);
});
