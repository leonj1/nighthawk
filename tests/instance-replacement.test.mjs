import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { Monitor } from "../app/lib/server/monitor.ts";
import { PlatformStore } from "../app/lib/server/storage.ts";
import { DELETE, GET, POST } from "../app/api/platforms/route.ts";
import { POST as addInstanceRequest } from "../app/api/platforms/instances/route.ts";

const postJson = (pathname, body) => new Request(`http://localhost${pathname}`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

test("a saved platform accepts a replacement instance after its last instance is deleted and resumes monitoring", async () => {
  const directory = mkdtempSync(path.join(process.cwd(), ".instance-replacement-test-"));
  const previous = process.env.NIGHTHAWK_DATA_DIR;
  process.env.NIGHTHAWK_DATA_DIR = directory;
  globalThis.nighthawkMonitor = new Monitor(new PlatformStore(directory), async () => true);
  globalThis.nighthawkMonitor.start = () => {};
  try {
    const created = await POST(postJson("/api/platforms", [{
      id: "site", name: "site.example.com", instances: ["https://old.example.com"],
    }]));
    assert.equal(created.status, 200);
    await globalThis.nighthawkMonitor.tick();
    const beforeDelete = (await (await GET()).json())[0];
    assert.deepEqual(beforeDelete.stateHistory["https://old.example.com/"].map((state) => state.status), ["healthy", "unknown"]);
    const retainedPlatformHistory = beforeDelete.platformStateHistory;

    const deletion = await DELETE(new Request(
      "http://localhost/api/platforms?platformId=site&instanceUrl=https%3A%2F%2Fold.example.com%2F",
      { method: "DELETE" },
    ));
    assert.equal(deletion.status, 204);
    assert.deepEqual((await (await GET()).json())[0].instances, []);

    const response = await addInstanceRequest(postJson("/api/platforms/instances", {
      platformId: "site", instance: "new.example.com", healthPath: "/health",
    }));
    assert.equal(response.status, 200);
    const [platform] = await response.json();
    assert.equal(platform.id, "site");
    assert.equal(platform.name, "site.example.com");
    assert.deepEqual(platform.instances, ["https://new.example.com/"]);
    assert.equal(platform.healthUrls["https://new.example.com/"], "https://new.example.com/health");
    assert.deepEqual(platform.stateHistory["https://new.example.com/"].map((state) => state.status), ["unknown"]);
    assert.deepEqual(platform.platformStateHistory, retainedPlatformHistory);

    await globalThis.nighthawkMonitor.tick();
    const resumed = (await (await GET()).json())[0];
    assert.deepEqual(resumed.instances, ["https://new.example.com/"]);
    assert.deepEqual(resumed.checks["https://new.example.com/"], [true]);
    assert.equal(resumed.uptime["https://new.example.com/"].samples, 1);
    assert.deepEqual(resumed.stateHistory["https://new.example.com/"].map((state) => state.status), ["healthy", "unknown"]);

    const duplicate = await addInstanceRequest(postJson("/api/platforms/instances", {
      platformId: "site", instance: "https://new.example.com/",
    }));
    assert.equal(duplicate.status, 400);
    assert.match((await duplicate.json()).error, /already exists/);
    assert.equal((await addInstanceRequest(postJson("/api/platforms/instances", {
      platformId: "site", instance: "file:///bad",
    }))).status, 400);
    assert.equal((await addInstanceRequest(postJson("/api/platforms/instances", {
      platformId: "missing", instance: "newer.example.com",
    }))).status, 404);
  } finally {
    globalThis.nighthawkMonitor.stop();
    globalThis.nighthawkMonitor.store.close(); delete globalThis.nighthawkMonitor;
    if (previous === undefined) delete process.env.NIGHTHAWK_DATA_DIR; else process.env.NIGHTHAWK_DATA_DIR = previous;
    rmSync(directory, { recursive: true, force: true });
  }
});

test("the detail view offers adding an instance to an empty saved platform and warns before removing the last one", () => {
  const view = readFileSync(new URL("../app/instances/instances-view.tsx", import.meta.url), "utf8");
  assert.match(view, /addInstance\(platform\.id, newInstanceUrl, newHealthPath\)/);
  assert.match(view, /No instances have been added to this platform\./);
  assert.match(view, /Add instance/);
  assert.match(view, /Monitoring for \$\{platform\.name\} will stop until you add another instance/);
});
