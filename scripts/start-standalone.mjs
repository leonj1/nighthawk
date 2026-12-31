import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const usage = "Use --hostname <address> and --port <number>.";

export function parseStartArgs(args = []) {
  const options = {};
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "--") continue;
    let name;
    let value;
    if (arg === "--hostname" || arg === "-H") {
      name = "hostname";
      value = args[++index];
    } else if (arg === "--port" || arg === "-p") {
      name = "port";
      value = args[++index];
    } else if (arg.startsWith("--hostname=")) {
      name = "hostname";
      value = arg.slice("--hostname=".length);
    } else if (arg.startsWith("--port=")) {
      name = "port";
      value = arg.slice("--port=".length);
    } else {
      throw new Error(`Unsupported start option: ${arg}. ${usage}`);
    }
    if (value === undefined || value === "") {
      throw new Error(`Missing value for --${name}. ${usage}`);
    }
    if (name === "port") {
      const port = Number(value);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error(`Invalid port: ${value}. ${usage}`);
      }
      options.port = String(port);
    } else {
      options.hostname = value;
    }
  }
  return options;
}

export function prepareStandalone(root = process.cwd()) {
  const standalone = path.join(root, ".next", "standalone");
  const server = path.join(standalone, "server.js");
  if (!existsSync(server)) {
    throw new Error(`Standalone server not found at ${server}. Run "npm run build" before starting the production server.`);
  }
  const staticSource = path.join(root, ".next", "static");
  if (!existsSync(staticSource)) {
    throw new Error(`Static assets not found at ${staticSource}. Run "npm run build" before starting the production server.`);
  }
  const staticTarget = path.join(standalone, ".next", "static");
  rmSync(staticTarget, { recursive: true, force: true });
  mkdirSync(path.dirname(staticTarget), { recursive: true });
  cpSync(staticSource, staticTarget, { recursive: true });

  const publicSource = path.join(root, "public");
  const publicTarget = path.join(standalone, "public");
  rmSync(publicTarget, { recursive: true, force: true });
  if (existsSync(publicSource)) cpSync(publicSource, publicTarget, { recursive: true });

  return { root, standalone, server, staticTarget, publicTarget };
}

export function standaloneEnvironment(options = {}, env = process.env, root = process.cwd()) {
  const nextEnv = { ...env };
  if (options.hostname !== undefined) nextEnv.HOSTNAME = options.hostname;
  if (options.port !== undefined) nextEnv.PORT = options.port;
  if (nextEnv.NIGHTHAWK_DATA_DIR) {
    nextEnv.NIGHTHAWK_DATA_DIR = path.resolve(root, nextEnv.NIGHTHAWK_DATA_DIR);
  } else if (!nextEnv.RAILWAY_ENVIRONMENT_ID && !nextEnv.RAILWAY_SERVICE_ID && !nextEnv.RAILWAY_VOLUME_MOUNT_PATH) {
    nextEnv.NIGHTHAWK_DATA_DIR = path.join(root, "data");
  }
  return nextEnv;
}

export function startStandalone({ args = process.argv.slice(2), root = process.cwd(), env = process.env } = {}) {
  const options = parseStartArgs(args);
  const prepared = prepareStandalone(root);
  return spawn(process.execPath, [prepared.server], {
    cwd: prepared.standalone,
    env: standaloneEnvironment(options, env, root),
    stdio: "inherit",
  });
}

function isDirectRun() {
  return Boolean(process.argv[1]) && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
}

if (isDirectRun()) {
  let child;
  try {
    child = startStandalone();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => child.kill(signal));
  }
  child.on("error", (error) => {
    console.error(error.message);
    process.exit(1);
  });
  child.on("exit", (code) => {
    process.exit(code ?? 1);
  });
}
