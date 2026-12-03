// Runs a command with DATABASE_URL / DIRECT_URL pointed at TEST_DATABASE_URL
// from .env, without printing it. Used by `pnpm perf:seed` and `pnpm perf:start`.
//
//   node scripts/with-test-db.mjs <command> [args…]
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";

const env = { ...process.env };
for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Z_]+)=["']?(.*?)["']?\s*$/);
  if (m && !(m[1] in process.env)) env[m[1]] = m[2];
}
if (!env.TEST_DATABASE_URL) {
  console.error("TEST_DATABASE_URL is not set in .env");
  process.exit(1);
}
env.DATABASE_URL = env.TEST_DATABASE_URL;
env.DIRECT_URL = env.TEST_DATABASE_URL;
// Builds go to the E2E folder, never .next (your `pnpm dev`).
env.NEXT_DIST_DIR ??= ".next-e2e";

const [command, ...args] = process.argv.slice(2);
const child = spawn(command, args, { env, stdio: "inherit", shell: process.platform === "win32" });
child.on("exit", (code) => process.exit(code ?? 1));
