import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const dashboard = readFileSync(new URL("../app/dashboard/page.tsx", import.meta.url), "utf8");

function declarations(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const blocks = [...css.matchAll(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, "g"))];
  const result = {};

  for (const [, block] of blocks) {
    for (const declaration of block.split(";")) {
      const separator = declaration.indexOf(":");
      if (separator === -1) continue;
      result[declaration.slice(0, separator).trim()] = declaration.slice(separator + 1).trim();
    }
  }

  return result;
}

test("instance rows keep both inputs in the flexible column when a remove button is shown", () => {
  const row = declarations(".instance-field");
  const removableRow = declarations(".instance-field:has(.remove-instance-button)");
  const input = declarations(".instance-field input");
  const remove = declarations(".remove-instance-button");

  assert.equal(row["grid-template-columns"], "minmax(0, 1fr)");
  assert.equal(removableRow["grid-template-columns"], "minmax(0, 1fr) 28px");
  assert.equal(input["grid-column"], "1");
  assert.equal(remove["grid-column"], "2");
  assert.equal(remove["grid-row"], "1 / span 2");
});

test("dashboard instance rows render both inputs and the optional remove control", () => {
  assert.ok(dashboard.includes('className="instance-field"'));
  assert.ok(dashboard.includes("aria-label={`Instance ${index + 1} URL`}"));
  assert.ok(dashboard.includes("aria-label={`Instance ${index + 1} health-check URL or path`}"));
  assert.ok(dashboard.includes('className="remove-instance-button"'));
});
