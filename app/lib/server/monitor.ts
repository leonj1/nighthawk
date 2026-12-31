import type { Platform } from "../status.ts";
import { healthUrl } from "../health-url.ts";
import { probe } from "./probe.ts";
import { PlatformStore } from "./storage.ts";

const interval = 2_000;

export class Monitor {
  private running = false;
  private timer?: ReturnType<typeof setInterval>;
  readonly store: PlatformStore;
  private check: typeof probe;
  private now: () => string;
  private timeout: number;

  constructor(store: PlatformStore, check: typeof probe = probe,
    now: () => string = () => new Date().toISOString(), timeout = 8_000) {
    this.store = store;
    this.check = check;
    this.now = now;
    this.timeout = timeout;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.tick().catch(console.error); }, interval);
    this.timer.unref();
    void this.tick().catch(console.error);
  }

  stop() { clearInterval(this.timer); this.timer = undefined; }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      // Wait for every platform even if one database write fails, so a new tick
      // cannot overlap requests still in flight from this cycle.
      const completed = await Promise.allSettled(this.store.list().map(async (platform) => {
        const revision = this.store.revision(platform.id);
        const results = await Promise.all(platform.instances.map(async (instance) => {
          const controller = new AbortController();
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            return await Promise.race([
              this.check(healthUrl(instance, platform.healthUrls?.[instance]), controller.signal),
              new Promise<boolean>((resolve) => { timer = setTimeout(() => { controller.abort(); resolve(false); }, this.timeout); }),
            ]);
          } catch { return false; }
          finally { clearTimeout(timer); }
        }));
        this.store.recordCycle(platform.id, Object.fromEntries(platform.instances.map((url, i) => [url, results[i]])), this.now(), revision);
      }));
      const failures = completed.filter((result) => result.status === "rejected");
      if (failures.length) throw new AggregateError(failures.map((result) => result.reason), "Unable to persist monitoring cycle.");
    } finally { this.running = false; }
  }
}

const globalMonitor = globalThis as typeof globalThis & { nighthawkMonitor?: Monitor };
function monitor() {
  if (!globalMonitor.nighthawkMonitor) {
    const store = new PlatformStore();
    console.info(`Nighthawk SQLite: ${store.filename}; Railway volume: ${process.env.RAILWAY_VOLUME_MOUNT_PATH || "not reported (local runtime)"}`);
    globalMonitor.nighthawkMonitor = new Monitor(store);
  }
  return globalMonitor.nighthawkMonitor;
}
export async function startMonitor() { monitor().start(); }
export async function tick() { await monitor().tick(); }
export async function getPlatforms() { await startMonitor(); return monitor().store.list(); }

function validTimestamp(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && Number.isFinite(Date.parse(value)));
}

function parseTimestamp(value: unknown, message: string): string | null {
  if (!validTimestamp(value)) throw new Error(message);
  return value;
}

function parseHistory<T extends string>(value: unknown, statuses: readonly T[], label: string): { status: T; timestamp: string | null }[] {
  if (!Array.isArray(value) || value.some((entry) => !entry || typeof entry !== "object" || Array.isArray(entry) ||
      !statuses.includes((entry as { status?: T }).status as T) ||
      !validTimestamp((entry as { timestamp?: unknown }).timestamp))) {
    throw new Error(`Invalid ${label}.`);
  }
  return value.map((entry) => {
    const state = entry as { status: T; timestamp: string | null };
    return { status: state.status, timestamp: state.timestamp };
  });
}

function parseCheckTimes(value: unknown): (string | null)[] {
  if (!Array.isArray(value) || !value.every(validTimestamp)) throw new Error("Invalid imported check times.");
  return [...value];
}

function parseCheckResults(value: unknown): (boolean | null)[] {
  if (!Array.isArray(value) || value.some((result) => result !== null && typeof result !== "boolean")) {
    throw new Error("Invalid imported checks.");
  }
  return [...value];
}

function parseStatuses<T extends string>(value: unknown, statuses: readonly T[], label: string): T[] {
  if (!Array.isArray(value) || value.some((status) => !statuses.includes(status as T))) throw new Error(`Invalid ${label}.`);
  return [...value] as T[];
}

function mapLegacy<T>(value: unknown, originalInstances: string[], instances: string[], label: string,
  parse: (entry: unknown) => T): Record<string, T> | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`Invalid ${label}.`);
  const aliases = new Map<string, string>();
  originalInstances.forEach((instance, index) => {
    aliases.set(instance, instances[index]);
    aliases.set(instances[index], instances[index]);
  });
  const result: Record<string, T> = {};
  for (const [key, entry] of Object.entries(value)) {
    const instance = aliases.get(key);
    if (!instance) throw new Error(`Invalid ${label}.`);
    result[instance] = parse(entry);
  }
  return result;
}

export function validatePlatform(value: unknown): Platform {
  const input = value as Platform;
  if (!input || typeof input.id !== "string" || !input.id || input.id.length > 100 ||
      typeof input.name !== "string" || !input.name.trim() || input.name.length > 253 ||
      !Array.isArray(input.instances) || !input.instances.length || input.instances.length > 50) {
    throw new Error("Provide a platform name and 1–50 instances.");
  }
  const originalInstances = input.instances;
  const instances = originalInstances.map((instance) => {
    if (typeof instance !== "string" || instance.length > 2048) throw new Error("Invalid instance URL.");
    return healthUrl(instance);
  });
  if (new Set(instances).size !== instances.length) throw new Error("Each instance URL must be unique.");
  const healthUrls = Object.fromEntries(instances.map((instance, index) => {
    const healthUrlMap = input.healthUrls;
    const endpoint = healthUrlMap === undefined ? ""
      : Object.hasOwn(healthUrlMap, originalInstances[index]) ? healthUrlMap[originalInstances[index]]
      : Object.hasOwn(healthUrlMap, instance) ? healthUrlMap[instance] : "";
    if (typeof endpoint !== "string" || endpoint.length > 2048) throw new Error("Invalid health-check URL.");
    return [instance, healthUrl(instance, endpoint)];
  }));
  const importedCreatedAt = input.createdAt === undefined ? undefined
    : parseTimestamp(input.createdAt, "Invalid imported creation time.");
  const createdAt = importedCreatedAt === undefined ? new Date().toISOString() : importedCreatedAt;
  const importedCheckedAt = input.checkedAt === undefined ? undefined
    : parseTimestamp(input.checkedAt, "Invalid imported check time.");
  // Ignore stray checks on brand-new platform posts, but preserve the complete
  // historical payload sent by the legacy browser import.
  const preserveChecks = input.createdAt !== undefined || input.checkedAt !== undefined ||
    input.checkTimes !== undefined || input.stateHistory !== undefined || input.platformStateHistory !== undefined;
  const checkTimes = preserveChecks && input.checkTimes !== undefined ? parseCheckTimes(input.checkTimes) : undefined;
  const checks = preserveChecks && input.checks !== undefined
    ? mapLegacy(input.checks, originalInstances, instances, "imported checks", parseCheckResults) : undefined;
  const checkStatuses = preserveChecks && input.checkStatuses !== undefined
    ? mapLegacy(input.checkStatuses, originalInstances, instances, "imported check statuses",
      (entry) => parseStatuses(entry, ["unknown", "healthy", "critical"] as const, "imported check statuses"))
    : undefined;
  const importedStateHistory = mapLegacy(input.stateHistory, originalInstances, instances,
    "imported instance state history",
    (entry) => parseHistory(entry, ["unknown", "healthy", "warning"] as const, "imported instance state history"));
  const importedPlatformHistory = input.platformStateHistory === undefined ? undefined
    : parseHistory(input.platformStateHistory, ["unknown", "healthy", "critical"] as const,
      "imported platform state history");
  const defaultState = () => [{ status: "unknown" as const, timestamp: createdAt }];
  const stateHistory = Object.fromEntries(instances.map((instance) => [
    instance, importedStateHistory?.[instance] ?? defaultState(),
  ]));
  return {
    id: input.id, name: input.name.trim(), instances, healthUrls,
    ...(createdAt === null ? {} : { createdAt }),
    ...(importedCheckedAt ? { checkedAt: importedCheckedAt } : {}),
    ...(checkTimes ? { checkTimes } : {}),
    ...(checks ? { checks } : {}),
    ...(checkStatuses ? { checkStatuses } : {}),
    platformStateHistory: importedPlatformHistory ?? defaultState(),
    stateHistory,
  };
}

export async function addPlatforms(inputs: unknown[]) {
  const additions = inputs.map(validatePlatform);
  await startMonitor();
  monitor().store.add(additions);
  return monitor().store.list();
}

export async function deletePlatform(platformId: string) {
  await startMonitor();
  return monitor().store.deletePlatform(platformId);
}

export async function deleteInstance(platformId: string, instanceUrl: string) {
  await startMonitor();
  return monitor().store.deleteInstance(platformId, instanceUrl);
}
