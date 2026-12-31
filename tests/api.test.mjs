import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Monitor } from "../app/lib/server/monitor.ts";
import { PlatformStore } from "../app/lib/server/storage.ts";
import { DELETE, GET, POST } from "../app/api/platforms/route.ts";

test("API creates, imports and lists durable entities with the existing response shape; unsaved writes fail", async () => {
  const directory = mkdtempSync(path.join(process.cwd(), ".api-test-"));
  const previous = process.env.NIGHTHAWK_DATA_DIR;
  process.env.NIGHTHAWK_DATA_DIR = directory;
  globalThis.nighthawkMonitor = new Monitor(new PlatformStore(directory), async () => false);
  globalThis.nighthawkMonitor.start = () => {};
  const request = (inputs) => new Request("http://localhost/api/platforms", { method: "POST", body: JSON.stringify(inputs) });
  let db;
  try {
    const input = { id: "api", name: "API", instances: ["https://example.com"], healthUrls: { "https://example.com": "/health" } };
    const response = await POST(request([input]));
    assert.equal(response.status, 200);
    globalThis.nighthawkMonitor.stop();
    const saved = await response.json();
    assert.equal(saved[0].uptime, undefined);
    assert.equal(saved[0].platformUptime, undefined);
    assert.equal(saved[0].healthUrls["https://example.com/"], "https://example.com/health");
    assert.deepEqual(saved[0].stateHistory["https://example.com/"].map((s) => s.status), ["unknown"]);
    const result = await GET(); globalThis.nighthawkMonitor.stop();
    assert.equal(result.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await result.json(), saved);
    await globalThis.nighthawkMonitor.tick();
    const checked = await (await GET()).json(); globalThis.nighthawkMonitor.stop();
    assert.deepEqual(Object.keys(checked[0].uptime), ["https://example.com/"]);
    assert.equal(checked[0].uptime["https://example.com/"].good, 0);
    assert.equal(checked[0].uptime["https://example.com/"].samples, 1);
    assert.equal(checked[0].platformUptime.samples, 1);
    assert.equal((await POST(request([{ ...input, instances: ["file:///bad"] }]))).status, 400);
    const duplicate = await POST(request([input])); globalThis.nighthawkMonitor.stop();
    assert.equal((await duplicate.json()).length, 1);
    db = new DatabaseSync(path.join(directory, "nighthawk.sqlite"));
    db.exec("CREATE TRIGGER fail_api BEFORE INSERT ON platforms BEGIN SELECT RAISE(ABORT, 'write rejected'); END");
    const failed = await POST(request([{ ...input, id: "new", name: "New" }]));
    assert.equal(failed.status, 400);
    assert.match((await failed.json()).error, /write rejected/);
    assert.equal(globalThis.nighthawkMonitor.store.list().length, 1);
  } finally {
    globalThis.nighthawkMonitor.stop();
    // The test installs a no-op scheduler below; there are no in-flight probes.
    globalThis.nighthawkMonitor.store.close(); delete globalThis.nighthawkMonitor;
    db?.close();
    if (previous === undefined) delete process.env.NIGHTHAWK_DATA_DIR; else process.env.NIGHTHAWK_DATA_DIR = previous;
    rmSync(directory, { recursive: true, force: true });
  }
});

test("legacy browser import preserves creation, check timestamps and recorded state history", async () => {
  const directory = mkdtempSync(path.join(process.cwd(), ".api-legacy-import-test-"));
  const previous = process.env.NIGHTHAWK_DATA_DIR;
  process.env.NIGHTHAWK_DATA_DIR = directory;
  globalThis.nighthawkMonitor = new Monitor(new PlatformStore(directory), async () => false);
  globalThis.nighthawkMonitor.start = () => {};
  try {
    const createdAt = "2026-08-01T10:00:00.000Z";
    const outageAt = "2026-08-27T10:00:00.000Z";
    const recoveredAt = "2026-08-28T10:00:00.000Z";
    const instance = "https://legacy.example.com";
    const stateHistory = [
      { status: "healthy", timestamp: recoveredAt },
      { status: "warning", timestamp: outageAt },
      { status: "unknown", timestamp: createdAt },
    ];
    const platformStateHistory = [
      { status: "healthy", timestamp: recoveredAt },
      { status: "critical", timestamp: outageAt },
      { status: "unknown", timestamp: createdAt },
    ];
    const input = {
      id: "legacy-browser", name: "legacy.example.com", instances: [instance],
      healthUrls: { [instance]: "/health" }, createdAt, checkedAt: recoveredAt,
      stateHistory: { [instance]: stateHistory }, platformStateHistory,
    };
    const response = await POST(new Request("http://localhost/api/platforms", {
      method: "POST", body: JSON.stringify([input]),
    }));
    assert.equal(response.status, 200);
    const [saved] = await (await GET()).json();
    assert.equal(saved.createdAt, createdAt);
    assert.equal(saved.checkedAt, recoveredAt);
    assert.deepEqual(saved.stateHistory["https://legacy.example.com/"], stateHistory);
    assert.deepEqual(saved.platformStateHistory, platformStateHistory);
  } finally {
    globalThis.nighthawkMonitor.stop();
    globalThis.nighthawkMonitor.store.close(); delete globalThis.nighthawkMonitor;
    if (previous === undefined) delete process.env.NIGHTHAWK_DATA_DIR; else process.env.NIGHTHAWK_DATA_DIR = previous;
    rmSync(directory, { recursive: true, force: true });
  }
});

test("API deletes instances and cascades platform deletion", async () => {
  const directory = mkdtempSync(path.join(process.cwd(), ".api-delete-test-"));
  const previous = process.env.NIGHTHAWK_DATA_DIR;
  process.env.NIGHTHAWK_DATA_DIR = directory;
  globalThis.nighthawkMonitor = new Monitor(new PlatformStore(directory), async () => false);
  globalThis.nighthawkMonitor.start = () => {};
  try {
    const input = { id: "api", name: "API", instances: ["https://one.example.com", "https://two.example.com"] };
    await POST(new Request("http://localhost/api/platforms", { method: "POST", body: JSON.stringify([input]) }));
    const instanceResponse = await DELETE(new Request("http://localhost/api/platforms?platformId=api&instanceUrl=https%3A%2F%2Fone.example.com%2F", { method: "DELETE" }));
    assert.equal(instanceResponse.status, 204);
    assert.deepEqual((await (await GET()).json())[0].instances, ["https://two.example.com/"]);
    assert.equal((await DELETE(new Request("http://localhost/api/platforms?platformId=api&instanceUrl=missing", { method: "DELETE" }))).status, 404);
    assert.equal((await DELETE(new Request("http://localhost/api/platforms?platformId=api", { method: "DELETE" }))).status, 204);
    assert.deepEqual(await (await GET()).json(), []);
    assert.equal((await DELETE(new Request("http://localhost/api/platforms?platformId=api", { method: "DELETE" }))).status, 404);
    assert.equal((await DELETE(new Request("http://localhost/api/platforms", { method: "DELETE" }))).status, 400);
  } finally {
    globalThis.nighthawkMonitor.stop();
    globalThis.nighthawkMonitor.store.close(); delete globalThis.nighthawkMonitor;
    if (previous === undefined) delete process.env.NIGHTHAWK_DATA_DIR; else process.env.NIGHTHAWK_DATA_DIR = previous;
    rmSync(directory, { recursive: true, force: true });
  }
});
