import { spawnSync } from "node:child_process";
import { prodEnv, ROOT, shellCommand } from "./prod-env.mjs";

/*
 * Runs one command with production's keys loaded, so nothing has to be pasted
 * into a terminal:
 *   node scripts/ops/with-prod.mjs npx convex run ops:health
 *   node scripts/ops/with-prod.mjs npx convex logs
 */

const command = process.argv.slice(2);
if (!command.length) {
  console.error("Usage: node scripts/ops/with-prod.mjs <command> [args...]");
  process.exit(2);
}
const result = spawnSync(shellCommand(command[0], command.slice(1)), { cwd: ROOT, env: prodEnv(), stdio: "inherit", shell: true });
process.exit(result.status ?? 1);
