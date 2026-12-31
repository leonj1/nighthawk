// Remove local environment files that Next.js copies into the standalone output.
// Deployment secrets must come from the runtime environment, not the image.
import { readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const standalone = path.join(root, ".next", "standalone");

function clean(directory) {
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }

  for (const entry of entries) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") clean(target);
    } else if (entry.name.startsWith(".env")) {
      rmSync(target, { force: true });
    }
  }
}

clean(standalone);
