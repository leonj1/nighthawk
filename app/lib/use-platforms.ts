"use client";
import { useEffect, useState } from "react";
import { storageKey, type Platform } from "./status";

const unreadableBrowserImport = "The saved browser import is unreadable and could not be loaded. Server platforms are shown instead.";

export async function savePlatforms(platforms: Platform[]): Promise<Platform[]> {
  const response = await fetch("/api/platforms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(platforms) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Unable to save platforms.");
  return data;
}

export async function deletePlatform(platformId: string): Promise<void> {
  const response = await fetch(`/api/platforms?platformId=${encodeURIComponent(platformId)}`, { method: "DELETE" });
  if (!response.ok) throw new Error((await response.json()).error || "Unable to delete platform.");
}

export async function deleteInstance(platformId: string, instanceUrl: string): Promise<void> {
  const query = new URLSearchParams({ platformId, instanceUrl });
  const response = await fetch(`/api/platforms?${query}`, { method: "DELETE" });
  if (!response.ok) throw new Error((await response.json()).error || "Unable to delete instance.");
}

async function importSavedPlatforms(): Promise<string> {
  const saved = window.localStorage.getItem(storageKey);
  if (!saved) return "";
  let platforms: Platform[];
  try {
    const parsed: unknown = JSON.parse(saved);
    if (!Array.isArray(parsed)) throw new Error("Saved browser platforms must be an array.");
    platforms = parsed as Platform[];
  } catch {
    window.localStorage.removeItem(storageKey);
    return unreadableBrowserImport;
  }
  await savePlatforms(platforms);
  window.localStorage.removeItem(storageKey);
  return "";
}

export function usePlatforms() {
  const [platforms, setPlatforms] = useState<Platform[]>([]);
  const [error, setError] = useState("");
  const [importError, setImportError] = useState("");
  useEffect(() => {
    let active = true;
    let busy = false;
    async function refresh() {
      if (busy) return;
      busy = true;
      try {
        let importMessage = "";
        try {
          importMessage = await importSavedPlatforms();
        } catch {
          importMessage = "Unable to import platforms saved in this browser.";
        }
        if (active && importMessage) setImportError(importMessage);

        const response = await fetch("/api/platforms", { cache: "no-store" });
        if (!response.ok) throw new Error("Unable to load monitoring results.");
        const data: Platform[] = await response.json();
        if (active) { setPlatforms(data); setError(""); }
      } catch (error) { if (active) setError(error instanceof Error ? error.message : "Unable to load platforms."); }
      finally { busy = false; }
    }
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 2_000);
    return () => { active = false; clearInterval(timer); };
  }, []);
  return { platforms, setPlatforms, error, importError };
}
