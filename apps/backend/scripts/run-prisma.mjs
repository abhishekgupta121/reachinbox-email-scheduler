import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const here = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(here, "..");
const rootDir = path.resolve(backendDir, "../..");

dotenv.config({ path: path.join(backendDir, ".env") });
dotenv.config({ path: path.join(rootDir, ".env") });

const require = createRequire(import.meta.url);
const prismaCli = require.resolve("prisma/build/index.js", {
  paths: [backendDir, rootDir],
});

const result = spawnSync(process.execPath, [prismaCli, ...process.argv.slice(2)], {
  cwd: backendDir,
  stdio: "inherit",
  env: process.env,
});

process.exit(result.status ?? 1);
