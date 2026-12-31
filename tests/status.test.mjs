import assert from "node:assert/strict";
import { test } from "node:test";
import { dashboardDetails, healthSummary, dashboardStatus, instanceStatus, platformStatus, defaultPlatforms, platformStateHistory, sortDashboardPlatforms } from "../app/lib/status.ts";

function platform(a, b) {
  return { id: "test", name: "test.example.com", instances: ["a", "b"], checks: { a, b } };
}

test("dashboard sorts alphabetically regardless of status without mutating the source", () => {
  const data = [
    { ...platform([false], [false]), name: "Zulu.example.com" },
    { ...platform([true], [true]), name: "alpha.example.com" },
    { ...platform([], []), name: "Bravo.example.com" },
  ];
  const original = [...data];
  assert.deepEqual(sortDashboardPlatforms(data, "alphabetical").map((item) => item.name), [
    "alpha.example.com", "Bravo.example.com", "Zulu.example.com",
  ]);
  assert.deepEqual(data, original);
});

test("dashboard sorts outages, recovered outages, unchecked, then healthy with alphabetical ties", () => {
  const data = [
    { ...platform([true], [true]), name: "healthy" },
    { ...platform([], []), name: "unchecked" },
    { ...platform([true, false, false, false], [true, false, false, false]), name: "recovered" },
    { ...platform([false, false, false], [false, false, false]), name: "z-outage" },
    { ...platform([false, false, false], [false, false, false]), name: "a-outage" },
  ];
  assert.deepEqual(sortDashboardPlatforms(data, "status").map((item) => item.name), [
    "a-outage", "z-outage", "recovered", "unchecked", "healthy",
  ]);
  data[3].checks = { a: [true], b: [true] };
  assert.deepEqual(sortDashboardPlatforms(data, "status").map((item) => item.name), [
    "a-outage", "recovered", "unchecked", "healthy", "z-outage",
  ]);
  assert.deepEqual(sortDashboardPlatforms([], "status"), []);
});

test("dashboard sorts by platform SLA in both directions, with alphabetical ties and missing data last", () => {
  const sample = (good, samples) => ({ good, samples, firstSampleAt: "2026-09-01T00:00:00Z", lastSampleAt: "2026-09-30T00:00:00Z" });
  const data = [
    { ...platform([false], [false]), name: "perfect", platformUptime: sample(100, 100) },
    { ...platform([true], [true]), name: "low", platformUptime: sample(5, 10) },
    { ...platform([true], [true]), name: "z-tie", platformUptime: sample(995, 1000) },
    { ...platform([false], [false]), name: "Alpha-tie", platformUptime: sample(199, 200) },
    { ...platform([true], [true]), name: "zero", platformUptime: sample(0, 100) },
    { ...platform([], []), name: "z-missing" },
    { ...platform([], []), name: "a-empty", platformUptime: sample(0, 0) },
  ];
  const original = structuredClone(data);
  assert.deepEqual(sortDashboardPlatforms(data, "sla-ascending").map((item) => item.name), [
    "zero", "low", "Alpha-tie", "z-tie", "perfect", "a-empty", "z-missing",
  ]);
  assert.deepEqual(sortDashboardPlatforms(data, "sla-descending").map((item) => item.name), [
    "perfect", "Alpha-tie", "z-tie", "low", "zero", "a-empty", "z-missing",
  ]);
  assert.deepEqual(data, original);
  assert.deepEqual(sortDashboardPlatforms([], "sla-ascending"), []);
  assert.deepEqual(sortDashboardPlatforms([], "sla-descending"), []);
  // A polling update reorders the cards using the newly received uptime.
  data[1].platformUptime = sample(100, 100);
  assert.deepEqual(sortDashboardPlatforms(data, "sla-descending").slice(0, 2).map((item) => item.name), ["low", "perfect"]);
});

test("SLA sorts use the displayed percentage and platform totals rather than instance uptime", () => {
  const sample = (good) => ({ good, samples: 100000, firstSampleAt: "2026-09-01T00:00:00Z", lastSampleAt: "2026-09-30T00:00:00Z" });
  const data = [
    { ...platform([true], [true]), name: "zulu", platformUptime: sample(99999), uptime: { a: sample(0) } },
    { ...platform([false], [false]), name: "alpha", platformUptime: sample(99991), uptime: { a: sample(100000) } },
  ];
  for (const sort of ["sla-ascending", "sla-descending"]) {
    assert.deepEqual(sortDashboardPlatforms(data, sort).map((item) => item.name), ["alpha", "zulu"]);
  }
});

test("a working instance keeps a partial failure available", () => {
  const data = platform([true], [false, false, false]);
  assert.equal(instanceStatus(data, "a"), "healthy");
  assert.equal(instanceStatus(data, "b"), "critical");
  assert.equal(platformStatus(data), "healthy");
  assert.equal(dashboardStatus(data), "partial");
  assert.deepEqual(dashboardDetails(data), { status: "partial", online: 1, unchecked: 0 });
});

test("summary counts each platform once, including recovered, pending and empty platforms", () => {
  const recovered = platform([true, false, false], [true, false, false]);
  const partial = platform([true, false, false], [false, false, false]);
  const down = platform([false, false], [false, false]);
  const pending = platform([true], [false]);
  const healthy = platform([true], [false, true]);
  assert.equal(dashboardStatus(recovered), "warning");
  assert.deepEqual(dashboardDetails(pending), { status: "unknown", online: 1, unchecked: 1 });
  assert.equal(dashboardStatus(platform([false, false], [])), "unknown");
  assert.deepEqual(healthSummary([healthy, pending, partial, down, recovered, { instances: [] }]),
    { healthy: 2, partial: 1, critical: 1, unknown: 2 });
  assert.deepEqual(sortDashboardPlatforms([healthy, pending, recovered, partial, down], "status").map(dashboardStatus),
    ["critical", "partial", "warning", "unknown", "healthy"]);
  assert.deepEqual(healthSummary([]), { healthy: 0, partial: 0, critical: 0, unknown: 0 });
});

test("all instances offline now takes precedence over window history", () => {
  const data = platform([false, false, false, true], [false, false, false, true]);
  assert.equal(platformStatus(data), "critical");
  assert.equal(dashboardStatus(data), "critical");
});

test("a recovered total outage is marked on the dashboard", () => {
  const data = platform([true, false, false, false, true], [true, false, false, false, true]);
  assert.equal(dashboardStatus(data), "warning");
  assert.equal(platformStatus(data), "healthy");
  assert.equal(platformStatus(data, 1), "critical");
  assert.equal(instanceStatus(data, "a", 1), "critical");
});

test("failures at different times do not count as a total outage", () => {
  assert.equal(dashboardStatus(platform([true, false, true], [true, true, false])), "healthy");
});

test("missing checks and empty platforms cannot imply success or total outage", () => {
  for (const data of [platform([], []), platform([false], [null]), { id: "empty", name: "empty", instances: [] }]) {
    assert.equal(platformStatus(data), "unknown");
    assert.equal(dashboardStatus(data), "unknown");
  }
  const legacy = { id: "old", name: "old", instances: ["a"], status: "healthy" };
  assert.equal(instanceStatus(legacy, "a"), "unknown");
  assert.equal(dashboardStatus(legacy), "unknown");
});

test("outages outside the displayed window do not show as recently recovered", () => {
  assert.equal(dashboardStatus(platform([true, true, true, false], [true, true, true, false])), "healthy");
});

test("sample dashboard colors are derived from the same checks as details", () => {
  assert.deepEqual(defaultPlatforms.slice(0, 4).map(dashboardStatus), ["critical", "warning", "warning", "healthy"]);
});

test("platform transitions collapse repeated aggregate results across instances", () => {
  const data = platform([true, false, false, false, false, true], [false, true, false, false, false, false]);
  data.createdAt = "2026-09-30T00:00:00.000Z";
  data.checkTimes = [6, 5, 4, 3, 2, 1].map((second) => `2026-09-30T00:00:0${second}.000Z`);
  assert.deepEqual(platformStateHistory(data), [
    { status: "healthy", timestamp: data.checkTimes[1] },
    { status: "critical", timestamp: data.checkTimes[3] },
    { status: "healthy", timestamp: data.checkTimes[5] },
    { status: "unknown", timestamp: data.createdAt },
  ]);
  data.platformStateHistory = platformStateHistory(data);
  data.checks = { a: [true, true, true], b: [false, false, false] };
  assert.deepEqual(platformStateHistory(data), data.platformStateHistory);
});

test("two consecutive failures are required, while one success resets health and the streak", () => {
  assert.equal(instanceStatus(platform([false], []), "a"), "unknown");
  assert.equal(instanceStatus(platform([false, true], []), "a"), "healthy");
  assert.equal(instanceStatus(platform([false, false], []), "a"), "critical");
  assert.equal(instanceStatus(platform([false, false, true], []), "a"), "critical");
  assert.equal(instanceStatus(platform([true, false, false], []), "a"), "healthy");
  assert.equal(instanceStatus(platform([false, true, false], []), "a"), "healthy");
  assert.equal(instanceStatus(platform([false, null, false], []), "a"), "unknown");
});

test("saved confirmed checks preserve historical status when earlier raw checks are pruned", () => {
  const data = platform([true, false, false], [true, false, false]);
  data.checkStatuses = { a: ["healthy", "critical", "healthy"], b: ["healthy", "critical", "healthy"] };
  assert.equal(instanceStatus(data, "a", 1), "critical");
  assert.equal(platformStatus(data, 1), "critical");
  assert.equal(dashboardStatus(data), "warning");
});

test("removing an instance does not create a platform recovery from another instance's isolated failure", () => {
  const data = {
    id: "test", name: "test.example.com", instances: ["a"],
    checks: { a: [true, false, false] },
    checkStatuses: { a: ["healthy", "critical", "unknown"] },
    checkTimes: ["2026-09-30T00:00:30.000Z", "2026-09-30T00:00:20.000Z", "2026-09-30T00:00:10.000Z"],
    createdAt: "2026-09-30T00:00:00.000Z",
    platformStateHistory: [
      { status: "healthy", timestamp: "2026-09-30T00:00:10.000Z" },
      { status: "unknown", timestamp: "2026-09-30T00:00:00.000Z" },
    ],
  };
  assert.equal(platformStatus(data, 1), "critical");
  assert.equal(dashboardStatus(data), "healthy");
});

test("persisted platform history still reports a genuine recent recovery", () => {
  const data = {
    id: "test", name: "test.example.com", instances: ["a"],
    checks: { a: [true, false, false] },
    checkStatuses: { a: ["healthy", "critical", "unknown"] },
    checkTimes: ["2026-09-30T00:00:30.000Z", "2026-09-30T00:00:20.000Z", "2026-09-30T00:00:10.000Z"],
    createdAt: "2026-09-30T00:00:00.000Z",
    platformStateHistory: [
      { status: "healthy", timestamp: "2026-09-30T00:00:30.000Z" },
      { status: "critical", timestamp: "2026-09-30T00:00:20.000Z" },
      { status: "unknown", timestamp: "2026-09-30T00:00:00.000Z" },
    ],
  };
  assert.equal(dashboardStatus(data), "warning");
});
