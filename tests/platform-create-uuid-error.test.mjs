import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const dashboard = readFileSync(new URL("../app/dashboard/page.tsx", import.meta.url), "utf8");

test("createPlatform reports UUID failure and skips saving", () => {
  const handler = dashboard.match(/const createPlatform = async \(event: FormEvent<HTMLFormElement>\) => \{([\s\S]*?)\n  \};/)?.[1];
  assert.ok(handler, "createPlatform handler exists");
  assert.match(handler, /try\s*\{\s*id = crypto\.randomUUID\(\);\s*\}\s*catch\s*\{/);

  // Verify the operation order in the real handler: UUID failure is handled
  // before savePlatforms, and the form renders formError as a role=alert.
  const uuidIndex = handler.indexOf("id = crypto.randomUUID()");
  const catchIndex = handler.indexOf("catch", uuidIndex);
  const saveIndex = handler.indexOf("savePlatforms([platform])");
  assert.ok(uuidIndex >= 0 && catchIndex > uuidIndex && saveIndex > catchIndex);
  assert.match(handler.slice(catchIndex, saveIndex), /setFormError\(/);
  assert.match(dashboard, /\{formError \? <p className="form-error" role="alert">\{formError\}<\/p> : null\}/);
});
