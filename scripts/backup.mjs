import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { dataDirectory, restrictFilePermissions, withPrivateUmask } from "./data-directory.mjs";

const destination = process.argv[2];
if (!destination) throw new Error("Usage: node scripts/backup.mjs <new-backup-file.sqlite>");
const source = path.join(dataDirectory(), "nighthawk.sqlite");
const target = path.resolve(destination);
// Opening read-only refuses a missing source instead of creating an empty backup.
const database = withPrivateUmask(() => new DatabaseSync(source, { readOnly: true }));
try {
  database.exec("PRAGMA busy_timeout = 1000");
  withPrivateUmask(() => database.prepare("VACUUM INTO ?").run(target));
  restrictFilePermissions(target);
  console.log(`SQLite backup saved to ${target}`);
} finally { database.close(); }
