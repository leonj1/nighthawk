import assert from "node:assert/strict";
import { test } from "node:test";
import nextConfig from "../next.config.ts";

test("management pages deny browser framing", async () => {
  assert.equal(typeof nextConfig.headers, "function", "next.config.ts configures response headers");
  const rules = await nextConfig.headers();
  const rule = rules.find(({ source }) => source === "/:path*");
  assert.ok(rule, "the framing policy applies to every application path, including /dashboard and /instances");

  const headers = new Map(rule.headers.map(({ key, value }) => [key.toLowerCase(), value]));
  assert.equal(headers.get("x-frame-options"), "DENY");
  assert.match(
    headers.get("content-security-policy") ?? "",
    /(?:^|;\s*)frame-ancestors 'none'(?:;|$)/,
  );
});
