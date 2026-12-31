import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import React from "react";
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

function findElement(node, predicate) {
  if (!node || typeof node !== "object") return undefined;
  if (predicate(node)) return node;
  const children = React.Children.toArray(node.props?.children);
  for (const child of children) {
    const element = findElement(child, predicate);
    if (element) return element;
  }
}

test("finishing an abandoned save leaves a newly opened create-platform draft intact", async () => {
  let platforms = [];
  let resolveSave;
  const pendingSave = new Promise((resolve) => { resolveSave = resolve; });
  const saveCalls = [];
  const states = [];
  const refs = [];
  const effects = [];
  const listeners = new Map();
  let hookIndex = 0;

  const windowMock = {
    addEventListener(type, listener) { listeners.set(type, listener); },
    removeEventListener(type, listener) {
      if (listeners.get(type) === listener) listeners.delete(type);
    },
  };

  const exports = {};
  runInNewContext(code, {
    exports,
    window: windowMock,
    URL: globalThis.URL,
    crypto: globalThis.crypto,
    require(name) {
      if (name === "react") return {
        ...React,
        useState(initial) {
          const index = hookIndex++;
          if (!(index in states)) states[index] = initial;
          return [states[index], (next) => {
            states[index] = typeof next === "function" ? next(states[index]) : next;
          }];
        },
        useRef(initial) {
          const index = hookIndex++;
          if (!(index in refs)) refs[index] = { current: initial };
          return refs[index];
        },
        useEffect(effect, deps) {
          const index = hookIndex++;
          const previous = effects[index];
          const changed = !previous || !deps || deps.some((dep, depIndex) => !Object.is(dep, previous.deps?.[depIndex]));
          if (changed) {
            previous?.cleanup?.();
            const cleanup = effect();
            effects[index] = { deps, cleanup: typeof cleanup === "function" ? cleanup : undefined };
          }
        },
      };
      if (name === "../lib/status") return status;
      if (name === "../lib/uptime") return uptime;
      if (name === "../lib/use-platforms") return {
        usePlatforms: () => ({
          platforms,
          setPlatforms: (next) => { platforms = next; },
          error: "",
        }),
        savePlatforms: (next) => {
          saveCalls.push(next);
          return pendingSave;
        },
      };
      if (name === "../lib/health-url") return { healthUrl: (instance) => instance };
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
  function createButton(view) {
    return findElement(view, (element) => element.props?.className === "create-platform-button");
  }
  function dialog(view) {
    return findElement(view, (element) => element.props?.role === "dialog");
  }
  function domainInput(view) {
    return findElement(view, (element) => element.type === "input" && element.props?.id === "platform-domain");
  }
  function instanceInput(view) {
    return findElement(view, (element) => element.type === "input" && element.props?.id === "instance-0");
  }

  let view = render();
  createButton(view).props.onClick();
  view = render();
  assert.ok(dialog(view));

  domainInput(view).props.onChange({ target: { value: "first.example.com" } });
  instanceInput(view).props.onChange({ target: { value: "https://first.example.com" } });
  view = render();
  const firstSubmit = findElement(view, (element) => element.props?.className === "platform-form")
    .props.onSubmit({ preventDefault() {} });
  assert.equal(saveCalls.length, 1);

  view = render();
  assert.equal(findElement(view, (element) => element.props?.className === "submit-platform-button").props.disabled, true);
  const keydown = listeners.get("keydown");
  assert.ok(keydown, "The open dialog listens for Escape");
  keydown({ key: "Escape" });
  view = render();
  assert.equal(dialog(view), undefined);

  createButton(view).props.onClick();
  view = render();
  assert.ok(dialog(view));
  domainInput(view).props.onChange({ target: { value: "qa-second-draft.test" } });
  instanceInput(view).props.onChange({ target: { value: "https://qa-second-draft.test" } });
  view = render();
  assert.equal(domainInput(view).props.value, "qa-second-draft.test");

  resolveSave(saveCalls[0]);
  await firstSubmit;
  view = render();

  assert.ok(dialog(view), "The abandoned save must not close the newly opened dialog");
  assert.equal(domainInput(view).props.value, "qa-second-draft.test");
  assert.equal(instanceInput(view).props.value, "https://qa-second-draft.test");
  const submitButton = findElement(view, (element) => element.props?.className === "submit-platform-button");
  assert.equal(submitButton.props.children, "Create platform");
  assert.equal(submitButton.props.disabled, false);
  assert.deepEqual(platforms, saveCalls[0]);
});
