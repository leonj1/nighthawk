import { storageKey, type Platform } from "./status.ts";

// The saved browser copy is removed only after the server accepts it, so a
// rejected import (for example a platform name conflict) can be retried.
export async function importStoredPlatforms(
  storage: Pick<Storage, "getItem" | "removeItem">,
  save: (platforms: Platform[]) => Promise<unknown>,
): Promise<void> {
  const saved = storage.getItem(storageKey);
  if (!saved) return;
  await save(JSON.parse(saved));
  storage.removeItem(storageKey);
}
