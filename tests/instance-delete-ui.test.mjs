import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadBindings, transform } from "next/dist/build/swc/index.js";
import * as checkTime from "../app/lib/check-time.ts";
import * as status from "../app/lib/status.ts";
import * as uptime from "../app/lib/uptime.ts";

const require = createRequire(import.meta.url);
await loadBindings();
const source = readFileSync(new URL("../app/instances/instances-view.tsx", import.meta.url), "utf8");
const { code } = await transform(source, {
  filename: "instances-view.tsx",
  jsc: { parser: { syntax: "typescript", tsx: true }, transform: { react: { runtime: "automatic" } } },
  module: { type: "commonjs" },
});
const runtime = require("react/jsx-runtime");

test("concurrent instance deletions keep each row pending and prevent duplicate requests", async () => {
  const hooks = [];
  let cursor = 0;
  let buttons = [];
  let platforms = [{
    id: "platform-1",
    name: "Platform 1",
    instances: ["https://one.example.com", "https://two.example.com"],
  }];
  const pendingDeletes = [];
  const setPlatforms = (update) => {
    platforms = typeof update === "function" ? update(platforms) : update;
  };
  const deleteInstance = (platformId, url) => {
    const request = { platformId, url };
    request.promise = new Promise((resolve, reject) => {
      request.resolve = resolve;
      request.reject = reject;
    });
    pendingDeletes.push(request);
    return request.promise;
  };
  const capture = (factory) => (type, props, key) => {
    if (type === "button") buttons.push(props);
    return factory(type, props, key);
  };
  const interactive = {};
  runInNewContext(code, {
    exports: interactive,
    window: { confirm: () => true },
    require(name) {
      if (name === "react") return {
        ...React,
        useState(initial) {
          const index = cursor++;
          if (!(index in hooks)) hooks[index] = typeof initial === "function" ? initial() : initial;
          return [hooks[index], (update) => {
            hooks[index] = typeof update === "function" ? update(hooks[index]) : update;
          }];
        },
        useRef(initial) {
          const index = cursor++;
          if (!(index in hooks)) hooks[index] = { current: initial };
          return hooks[index];
        },
        useEffect() { cursor++; },
      };
      if (name === "react/jsx-runtime") return {
        ...runtime,
        jsx: capture(runtime.jsx),
        jsxs: capture(runtime.jsxs),
      };
      if (name === "next/link") return ({ children, ...props }) => React.createElement("a", props, children);
      if (name === "next/navigation") return { useRouter: () => ({ push() {} }) };
      if (name === "../lib/use-platforms") return {
        deleteInstance,
        deletePlatform: async () => {},
        usePlatforms: () => ({ platforms, setPlatforms, error: "" }),
      };
      if (name === "../lib/check-time") return checkTime;
      if (name === "../lib/status") return status;
      if (name === "../lib/uptime") return uptime;
      return require(name);
    },
  });

  let deleteButtons = [];
  const draw = () => {
    cursor = 0;
    buttons = [];
    deleteButtons = [];
    const html = renderToStaticMarkup(React.createElement(interactive.default, { platformId: "platform-1" }));
    deleteButtons = buttons.filter((props) => props.className === "delete-instance-button");
    return html;
  };
  const clickDelete = (index) => {
    const button = deleteButtons[index];
    assert.ok(button, `delete button ${index} should be rendered`);
    if (!button.disabled) button.onClick();
    return draw();
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  draw();
  assert.equal(deleteButtons.length, 2);
  clickDelete(0);
  assert.equal(pendingDeletes.length, 1, "first confirmation starts one DELETE");

  clickDelete(1);
  assert.equal(pendingDeletes.length, 2, "second confirmation starts its own DELETE");
  assert.equal(deleteButtons[0].disabled, true, "the first instance stays disabled while its DELETE is pending");
  assert.equal(deleteButtons[0].children, "Deleting…");
  assert.equal(deleteButtons[1].disabled, true, "the second instance is disabled while its DELETE is pending");
  assert.equal(deleteButtons[1].children, "Deleting…");

  clickDelete(0);
  assert.equal(pendingDeletes.length, 2, "a pending instance cannot submit a duplicate DELETE");
  assert.deepEqual(pendingDeletes.map(({ url }) => url), ["https://one.example.com", "https://two.example.com"]);

  pendingDeletes[0].resolve();
  await settle();
  let html = draw();
  assert.equal(deleteButtons.length, 1, "the deleted instance is removed from the platform");
  assert.equal(deleteButtons[0].disabled, true, "the remaining instance keeps its pending state after the first request finishes");
  assert.equal(deleteButtons[0].children, "Deleting…");
  assert.ok(html.includes("https://two.example.com"));
  assert.ok(!html.includes("https://one.example.com"));

  pendingDeletes[1].resolve();
  await settle();
  html = draw();
  assert.equal(deleteButtons.length, 0);
  assert.doesNotMatch(html, /Instance not found\./);
  assert.deepEqual(pendingDeletes.map(({ platformId, url }) => [platformId, url]), [
    ["platform-1", "https://one.example.com"],
    ["platform-1", "https://two.example.com"],
  ]);
});
