import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const isProductionBuild = process.env.VERCEL_ENV === "production";

function runNode(args) {
  const result = spawnSync(process.execPath, args, {
    cwd: root,
    env: process.env,
    stdio: "inherit",
  });

  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

if (isProductionBuild) {
  const missingDatabaseVariables = ["DATABASE_URL", "DATABASE_URL_POOLED"]
    .filter((name) => !process.env[name]?.trim());

  if (missingDatabaseVariables.length > 0) {
    throw new Error(`Production database migration requires: ${missingDatabaseVariables.join(", ")}`);
  }

  runNode(["node_modules/prisma/build/index.js", "migrate", "deploy"]);
}

runNode(["node_modules/prisma/build/index.js", "generate"]);

if (isProductionBuild) {
  runNode([
    "node_modules/tsx/dist/cli.mjs",
    "prisma/seed.ts",
    "--confirm",
    "--if-empty",
  ]);
}

runNode(["node_modules/next/dist/bin/next", "build"]);
