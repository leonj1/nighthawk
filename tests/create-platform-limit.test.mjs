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
const { code } = await transform(readFileSync(new URL("../app/dashboard/page.tsx", import.meta.url), "utf8"), {
  filename: "page.tsx",
  jsc: { parser: { syntax: "typescript", tsx: true }, transform: { react: { runtime: "automatic" } } },
  module: { type: "commonjs" },
});

function findAll(node, predicate, matches = []) {
  if (!node || typeof node !== "object") return matches;
  if (predicate(node)) matches.push(node);
  for (const child of React.Children.toArray(node.props?.children)) findAll(child, predicate, matches);
  return matches;
}

function findElement(node, predicate) {
  return findAll(node, predicate)[0];
}

function instanceInputs(view) {
  return findAll(view, (element) =>
    element.type === "input" && /^Instance \d+ URL$/.test(element.props?.["aria-label"] ?? ""),
  );
}

test("create platform form shows the 50-instance maximum and stops adding rows at the limit", () => {
  const states = [];
  let hookIndex = 0;
  const exports = {};
  runInNewContext(code, {
    exports,
    require(name) {
      if (name === "react") return {
        ...React,
        useEffect: () => {},
        useState: (initial) => {
          const index = hookIndex++;
          if (!(index in states)) states[index] = initial;
          return [states[index], (next) => {
            states[index] = typeof next === "function" ? next(states[index]) : next;
          }];
        },
      };
      if (name === "../lib/status") return status;
      if (name === "../lib/uptime") return uptime;
      if (name === "../lib/use-platforms") return {
        usePlatforms: () => ({ platforms: [], setPlatforms: () => {}, error: "" }),
        savePlatforms: async () => [],
      };
      if (name === "../lib/health-url") return {};
      if (name === "./recent-incidents") return { RecentIncidents: () => null };
      if (name === "./status-help") return statusHelp;
      if (name === "next/link") return ({ children, ...props }) => React.createElement("a", props, children);
      return require(name);
    },
  });
  function render() {
    hookIndex = 0;
    return exports.default();
  }
  function findAddButton(view) {
    return findElement(view, (element) => element.type === "button" && element.props?.className === "add-instance-button");
  }

  let view = render();
  const createButton = findElement(view, (element) =>
    element.type === "button" && element.props.className === "create-platform-button",
  );
  assert.ok(createButton, "Dashboard exposes the create platform control");
  createButton.props.onClick();
  view = render();

  assert.match(renderToStaticMarkup(view), /50-instance maximum/);
  let addButton = findAddButton(view);
  assert.ok(addButton, "Create form exposes the Add instance control");
  assert.equal(addButton.props.disabled, false);

  let staleAdd;
  for (let count = 1; count < status.maxInstancesPerPlatform; count++) {
    staleAdd = addButton.props.onClick;
    addButton.props.onClick();
    view = render();
    addButton = findAddButton(view);
    const length = count + 1;
    assert.equal(instanceInputs(view).length, length);
    assert.equal(addButton.props.disabled, length >= status.maxInstancesPerPlatform);
  }

  assert.equal(instanceInputs(view).length, 50);
  assert.equal(addButton.props.disabled, true);
  assert.match(renderToStaticMarkup(view), /50-instance maximum/);

  // A handler captured before the cap cannot append a 51st row.
  staleAdd();
  view = render();
  assert.equal(instanceInputs(view).length, 50);
  assert.equal(findAddButton(view).props.disabled, true);

  findAddButton(view).props.onClick();
  view = render();
  assert.equal(instanceInputs(view).length, 50);

  findElement(view, (element) => element.type === "button" && element.props?.className === "remove-instance-button").props.onClick();
  view = render();
  assert.equal(instanceInputs(view).length, 49);
  assert.equal(findAddButton(view).props.disabled, false);
});
