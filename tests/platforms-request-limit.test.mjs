import assert from "node:assert/strict";
import { test } from "node:test";
import { POST } from "../app/api/platforms/route.ts";

const MAX_REQUEST_BYTES = 200_000;

test("platform POST stops reading an oversized body stream and rejects it", async () => {
  const chunk = new Uint8Array(16 * 1024).fill(120);
  let pulledBytes = 0;
  let cancelled = false;
  const body = new ReadableStream({
    pull(controller) {
      pulledBytes += chunk.byteLength;
      controller.enqueue(chunk);
      if (pulledBytes >= 1_000_000) controller.close();
    },
    cancel() { cancelled = true; },
  });

  const response = await POST(new Request("http://localhost/api/platforms", {
    method: "POST",
    body,
    duplex: "half",
  }));

  assert.equal(response.status, 413);
  assert.deepEqual(await response.json(), { error: "Request too large." });
  assert.ok(pulledBytes <= MAX_REQUEST_BYTES + 4 * chunk.byteLength, `read ${pulledBytes} bytes before rejecting`);
  assert.ok(pulledBytes < 1_000_000, "handler consumed the entire oversized stream");
  assert.equal(cancelled, true);
});

test("platform POST applies the request limit to UTF-8 bytes rather than string length", async () => {
  const body = JSON.stringify([{
    id: "api",
    name: "\u00e9".repeat(100_001),
    instances: ["https://example.com"],
  }]);
  assert.ok(body.length < MAX_REQUEST_BYTES);
  assert.ok(new TextEncoder().encode(body).byteLength > MAX_REQUEST_BYTES);

  const response = await POST(new Request("http://localhost/api/platforms", {
    method: "POST",
    body,
  }));

  assert.equal(response.status, 413);
  assert.deepEqual(await response.json(), { error: "Request too large." });
});
