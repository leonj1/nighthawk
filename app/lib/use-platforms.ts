"use client";
import { useEffect, useState } from "react";
import { importStoredPlatforms } from "./platform-import.ts";
import type { Platform } from "./status";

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

export function usePlatforms() {
  const [platforms, setPlatforms] = useState<Platform[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    let busy = false;
    async function refresh() {
      if (busy) return;
      busy = true;
      let importError = "";
      try {
        try {
          await importStoredPlatforms(window.localStorage, savePlatforms);
        } catch (error) { importError = error instanceof Error ? error.message : "Unable to import platforms."; }
        const response = await fetch("/api/platforms", { cache: "no-store" });
        if (!response.ok) throw new Error("Unable to load monitoring results.");
        const data: Platform[] = await response.json();
        if (active) { setPlatforms(data); setError(importError); }
      } catch (error) { if (active) setError(error instanceof Error ? error.message : "Unable to load platforms."); }
      finally { busy = false; }
    }
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 2_000);
    return () => { active = false; clearInterval(timer); };
  }, []);
  return { platforms, setPlatforms, error };
}
