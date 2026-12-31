import assert from "node:assert/strict";
import { test } from "node:test";
import { importStoredPlatforms } from "../app/lib/platform-import.ts";

const conflict = 'A platform named "qa-blue.test" already exists.';

function memoryStorage(initial) {
  const values = new Map(Object.entries(initial));
  return {
    getItem(key) { return values.get(key) ?? null; },
    removeItem(key) { values.delete(key); },
  };
}

test("a rejected browser import keeps the saved platforms for retry", async () => {
  const saved = JSON.stringify([{ id: "legacy-id", name: "qa-blue.test", instances: ["https://legacy.example.com"] }]);
  const storage = memoryStorage({ "nighthawk-platforms": saved });
  await assert.rejects(importStoredPlatforms(storage, async () => { throw new Error(conflict); }), /already exists/);
  assert.equal(storage.getItem("nighthawk-platforms"), saved);
});

test("a successful browser import clears the saved platforms", async () => {
  const saved = JSON.stringify([{ id: "legacy-id", name: "qa-blue.test", instances: ["https://legacy.example.com"] }]);
  const storage = memoryStorage({ "nighthawk-platforms": saved });
  let imported;
  await importStoredPlatforms(storage, async (platforms) => { imported = platforms; return []; });
  assert.deepEqual(imported, JSON.parse(saved));
  assert.equal(storage.getItem("nighthawk-platforms"), null);
});
