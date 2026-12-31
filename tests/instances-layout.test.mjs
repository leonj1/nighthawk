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
const stylesheet = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "");
const viewSource = readFileSync(new URL("../app/instances/instances-view.tsx", import.meta.url), "utf8");

function parseStylesheet(source) {
  const rules = [];
  let index = 0;

  function skipWhitespace() {
    while (index < source.length && /\s/.test(source[index])) index += 1;
  }

  function readBlockBody() {
    const start = index + 1;
    let depth = 1;
    index += 1;
    while (index < source.length && depth > 0) {
      if (source[index] === "{") depth += 1;
      else if (source[index] === "}") depth -= 1;
      index += 1;
    }
    if (depth !== 0) throw new Error("Unclosed CSS block");
    return source.slice(start, index - 1);
  }

  function parseDeclarations(body) {
    const declarations = {};
    for (const part of body.split(";")) {
      const colon = part.indexOf(":");
      if (colon === -1) continue;
      const property = part.slice(0, colon).trim();
      const value = part.slice(colon + 1).trim();
      if (property) declarations[property] = value;
    }
    return declarations;
  }

  function parseChildren(context) {
    while (index < source.length) {
      skipWhitespace();
      if (index >= source.length) return;
      if (source[index] === "}") {
        index += 1;
        return;
      }
      const start = index;
      while (index < source.length && source[index] !== "{" && source[index] !== "}") index += 1;
      if (index >= source.length) return;
      if (source[index] === "}") {
        index += 1;
        continue;
      }
      const prelude = source.slice(start, index).trim();
      if (!prelude) {
        index += 1;
        continue;
      }
      if (prelude.startsWith("@media")) {
        index += 1;
        parseChildren(prelude);
        continue;
      }
      if (prelude.startsWith("@")) {
        readBlockBody();
        continue;
      }
      const declarations = parseDeclarations(readBlockBody());
      for (const rawSelector of prelude.split(",")) {
        const selector = rawSelector.trim().replace(/\s+/g, " ");
        if (selector) rules.push({ selector, context, declarations });
      }
    }
  }

  parseChildren(null);
  return rules;
}

function contextMatches(context, viewportWidth) {
  if (!context) return true;
  if (!context.startsWith("@media")) return false;
  const maxWidths = [...context.matchAll(/max-width\s*:\s*([\d.]+)px/g)].map((match) => Number(match[1]));
  const minWidths = [...context.matchAll(/min-width\s*:\s*([\d.]+)px/g)].map((match) => Number(match[1]));
  return (maxWidths.length === 0 || viewportWidth <= Math.min(...maxWidths))
    && (minWidths.length === 0 || viewportWidth >= Math.max(...minWidths));
}

function computedStyle(rules, selector, viewportWidth) {
  const style = {};
  for (const rule of rules) {
    if (rule.selector === selector && contextMatches(rule.context, viewportWidth)) {
      Object.assign(style, rule.declarations);
    }
  }
  return style;
}

function resolveLength(value, containerWidth) {
  if (value == null) return null;
  const trimmed = String(value).trim();
  if (!trimmed || trimmed === "none" || trimmed === "auto") return null;
  if (/^-?[\d.]+px$/.test(trimmed)) return Number.parseFloat(trimmed);
  if (/^-?[\d.]+%$/.test(trimmed)) return (containerWidth * Number.parseFloat(trimmed)) / 100;
  if (/^-?0+(?:\.0+)?$/.test(trimmed)) return 0;
  const minimum = /^min\((.*)\)$/.exec(trimmed);
  if (minimum) {
    return Math.min(...minimum[1].split(",").map((part) => resolveLength(part, containerWidth) ?? Infinity));
  }
  return null;
}

function horizontalPadding(style) {
  if (style["padding-inline"]) {
    const parts = style["padding-inline"].split(/\s+/);
    const left = resolveLength(parts[0], 0);
    const right = parts[1] ? resolveLength(parts[1], 0) : left;
    if (left !== null && right !== null) return left + right;
  }
  if (style.padding) {
    const parts = style.padding.split(/\s+/).map((part) => resolveLength(part, 0));
    if (parts.every((part) => part !== null)) {
      if (parts.length === 1) return parts[0] * 2;
      if (parts.length === 2 || parts.length === 3) return parts[1] * 2;
      if (parts.length === 4) return parts[1] + parts[3];
    }
  }
  const left = resolveLength(style["padding-left"], 0) ?? 0;
  const right = resolveLength(style["padding-right"], 0) ?? 0;
  return left + right;
}

function minimumTrackWidth(template, gap) {
  if (!template) return 0;
  const repeat = /^repeat\(\s*(\d+)\s*,\s*(.+)\)$/.exec(template.trim());
  if (repeat) {
    const count = Number(repeat[1]);
    return count * minimumTrackWidth(repeat[2], 0) + gap * (count - 1);
  }
  const minmax = /^minmax\(\s*([^,]+)\s*,\s*(.+)\)$/.exec(template.trim());
  if (minmax) return resolveLength(minmax[1], 0) ?? 0;
  return resolveLength(template, 0) ?? 0;
}

await loadBindings();
const { code } = await transform(viewSource, {
  filename: "instances-view.tsx",
  jsc: { parser: { syntax: "typescript", tsx: true }, transform: { react: { runtime: "automatic" } } },
  module: { type: "commonjs" },
});

function renderInstances(instances) {
  const platform = { id: "test-platform", name: "Test platform", instances };
  const exports = {};
  runInNewContext(code, {
    exports,
    require(name) {
      if (name === "../lib/use-platforms") {
        return {
          usePlatforms: () => ({ platforms: [platform], setPlatforms: () => {}, error: "" }),
          deleteInstance: async () => {},
          deletePlatform: async () => {},
        };
      }
      if (name === "../lib/status") return status;
      if (name === "../lib/check-time") return checkTime;
      if (name === "../lib/uptime") return uptime;
      if (name === "next/link") return ({ children, ...props }) => React.createElement("a", props, children);
      if (name === "next/navigation") return { useRouter: () => ({ push() {} }) };
      return require(name);
    },
  });
  return renderToStaticMarkup(React.createElement(exports.default, { platformId: platform.id }));
}

test("platform detail view renders responsive instance columns for one and two instances", () => {
  for (const instances of [
    ["https://one.example.com/"],
    ["https://one.example.com/", "https://two.example.com/"],
  ]) {
    const html = renderInstances(instances);
    assert.match(html, /<div class="instances-overview">\s*<div class="instance-columns">/);
    assert.equal((html.match(/class="instance-column"/g) ?? []).length, instances.length);
    assert.equal((html.match(/class="delete-instance-button"/g) ?? []).length, instances.length);
  }
});

test("instance columns and controls fit inside a 390px viewport", () => {
  const viewport = 390;
  const rules = parseStylesheet(stylesheet);
  const style = (selector) => computedStyle(rules, selector, viewport);

  const page = style(".instances-page");
  const pageContentWidth = viewport - horizontalPadding(page);
  const panel = style(".instances-panel");
  const panelWidth = pageContentWidth - horizontalPadding(panel);
  const overview = style(".instances-overview");
  assert.equal(overview["flex-direction"], "column");
  const overviewOffset = resolveLength(overview["margin-left"] ?? "0", panelWidth) ?? 0;
  const overviewWidth = panelWidth - overviewOffset;

  const columns = style(".instance-columns");
  const preferredWidth = resolveLength(columns.width ?? "auto", overviewWidth) ?? overviewWidth;
  const maximumWidth = resolveLength(columns["max-width"] ?? "none", overviewWidth) ?? Infinity;
  const usedWidth = Math.min(preferredWidth, maximumWidth);
  assert.ok(usedWidth <= overviewWidth,
    `instance columns use ${usedWidth}px inside a ${overviewWidth}px instances overview`);

  const gap = resolveLength(columns.gap ?? columns["column-gap"] ?? "0", usedWidth) ?? 0;
  const gridMinimum = minimumTrackWidth(columns["grid-template-columns"], gap);
  assert.ok(gridMinimum <= usedWidth,
    `instance grid tracks need ${gridMinimum}px inside a ${usedWidth}px columns container`);

  const column = style(".instance-column");
  assert.equal(column["min-width"], "0");
  const detailNote = style(".instance-column .status-note");
  assert.equal(detailNote["overflow-wrap"], "anywhere");
});
