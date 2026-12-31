import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import React from "react";
import { loadBindings, transform } from "next/dist/build/swc/index.js";
import * as status from "../app/lib/status.ts";
import * as uptime from "../app/lib/uptime.ts";

const nodeRequire = createRequire(import.meta.url);
await loadBindings();
const { code } = await transform(readFileSync(new URL("../app/dashboard/page.tsx", import.meta.url), "utf8"), {
  filename: "page.tsx",
  jsc: { parser: { syntax: "typescript", tsx: true }, transform: { react: { runtime: "automatic" } } },
  module: { type: "commonjs" },
});

function findElement(node, predicate) {
  if (!node || typeof node !== "object") return undefined;
  if (predicate(node)) return node;
  for (const child of React.Children.toArray(node.props?.children)) {
    const element = findElement(child, predicate);
    if (element) return element;
  }
}

function createDashboard() {
  const storage = [];
  const effects = [];
  const refs = [];
  const listeners = new Set();
  let hookIndex = 0;
  let pendingEffects = [];
  let activeElement = null;

  const window = {
    addEventListener(type, listener) {
      if (type === "keydown") listeners.add(listener);
    },
    removeEventListener(type, listener) {
      if (type === "keydown") listeners.delete(listener);
    },
  };
  const document = {
    get activeElement() { return activeElement; },
  };
  const react = {
    ...React,
    useState(initial) {
      const index = hookIndex++;
      if (!(index in storage)) storage[index] = typeof initial === "function" ? initial() : initial;
      return [storage[index], (update) => {
        storage[index] = typeof update === "function" ? update(storage[index]) : update;
      }];
    },
    useRef(initial) {
      const index = hookIndex++;
      if (!(index in storage)) {
        storage[index] = { current: initial };
        refs.push(storage[index]);
      }
      return storage[index];
    },
    useEffect(effect, dependencies) {
      const index = hookIndex++;
      const previous = effects[index];
      const changed = !previous || !dependencies || !previous.dependencies
        || dependencies.length !== previous.dependencies.length
        || dependencies.some((dependency, dependencyIndex) => !Object.is(dependency, previous.dependencies[dependencyIndex]));
      if (changed) pendingEffects.push({ index, effect, dependencies });
    },
  };

  const dashboard = {};
  runInNewContext(code, {
    exports: dashboard,
    document,
    window,
    require(name) {
      if (name === "react") return react;
      if (name === "../lib/status") return status;
      if (name === "../lib/uptime") return uptime;
      if (name === "../lib/use-platforms") return {
        usePlatforms: () => ({ platforms: [], setPlatforms: () => {}, error: "" }),
        savePlatforms: async () => [],
      };
      if (name === "../lib/health-url") return { healthUrl: (instance) => instance };
      if (name === "./recent-incidents") return { RecentIncidents: () => null };
      if (name === "./status-help") return { StatusSummary: () => null };
      if (name === "next/link") return ({ children, ...props }) => React.createElement("a", props, children);
      return nodeRequire(name);
    },
  });

  function render() {
    hookIndex = 0;
    pendingEffects = [];
    const view = dashboard.default();
    for (const pending of pendingEffects) {
      effects[pending.index]?.cleanup?.();
      const cleanup = pending.effect();
      effects[pending.index] = { dependencies: pending.dependencies, cleanup };
    }
    return view;
  }

  return {
    render,
    refs,
    get activeElement() { return activeElement; },
    setActiveElement(element) { activeElement = element; },
    get listenerCount() { return listeners.size; },
    makeElement(label) {
      const element = {
        label,
        tabIndex: 0,
        hidden: false,
        getAttribute: () => null,
        focus() { activeElement = element; },
      };
      return element;
    },
    makeDialog(focusable) {
      return {
        querySelectorAll: () => focusable,
        focus() { activeElement = this; },
      };
    },
    dispatchKey(key, { shiftKey = false } = {}) {
      const event = {
        key,
        shiftKey,
        defaultPrevented: false,
        preventDefault() { event.defaultPrevented = true; },
      };
      for (const listener of [...listeners]) listener(event);
      return event;
    },
  };
}

function openDialog() {
  const dashboard = createDashboard();
  const initial = dashboard.render();
  const createButton = findElement(initial, (element) => element.type === "button" && element.props.className === "create-platform-button");
  assert.ok(createButton, "dashboard exposes a Create platform button");
  const opener = dashboard.makeElement("Create platform opener");
  dashboard.setActiveElement(opener);
  createButton.props.onClick({ currentTarget: opener });
  const view = dashboard.render();
  assert.ok(findElement(view, (element) => element.type === "section" && element.props.role === "dialog"), "dialog opens");
  return { dashboard, opener };
}

test("Tab and Shift+Tab stay inside the open create-platform dialog", () => {
  const { dashboard, opener } = openDialog();
  const controls = [
    dashboard.makeElement("Close dialog"),
    dashboard.makeElement("Platform domain"),
    dashboard.makeElement("Add instance"),
    dashboard.makeElement("Instance URL"),
    dashboard.makeElement("Health check"),
    dashboard.makeElement("Cancel"),
    dashboard.makeElement("Create platform"),
  ];
  if (dashboard.refs[0]) dashboard.refs[0].current = dashboard.makeDialog(controls);
  const first = controls[0];
  const last = controls[controls.length - 1];

  dashboard.setActiveElement(last);
  const forward = dashboard.dispatchKey("Tab");
  assert.equal(forward.defaultPrevented, true, "Tab from the final dialog control is intercepted");
  assert.equal(dashboard.activeElement, first, "Tab wraps to the first dialog control instead of leaving the modal");
  assert.notEqual(dashboard.activeElement, opener);

  dashboard.setActiveElement(first);
  const backward = dashboard.dispatchKey("Tab", { shiftKey: true });
  assert.equal(backward.defaultPrevented, true, "Shift+Tab from the first dialog control is intercepted");
  assert.equal(dashboard.activeElement, last, "Shift+Tab wraps to the last dialog control");

  dashboard.setActiveElement(controls[1]);
  assert.equal(dashboard.dispatchKey("Tab").defaultPrevented, false, "Tab within the dialog keeps native order");

  const background = dashboard.makeElement("Dashboard link behind the modal");
  dashboard.setActiveElement(background);
  const returned = dashboard.dispatchKey("Tab");
  assert.equal(returned.defaultPrevented, true, "Tab from outside the dialog is redirected into it");
  assert.equal(dashboard.activeElement, first, "background controls are never the Tab destination");
});

test("Escape closes the create-platform dialog and restores focus to its opener", () => {
  const { dashboard, opener } = openDialog();
  const background = dashboard.makeElement("Dashboard link behind the modal");
  dashboard.setActiveElement(background);

  dashboard.dispatchKey("Escape");
  assert.equal(dashboard.activeElement, opener, "Escape returns focus to the Create platform button");

  const view = dashboard.render();
  assert.equal(findElement(view, (element) => element.type === "section" && element.props.role === "dialog"), undefined, "the dialog closes");
  assert.equal(dashboard.listenerCount, 0, "the modal keydown listener is removed after close");
});
