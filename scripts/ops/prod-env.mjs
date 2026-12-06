import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/*
 * Production keys for the commands that touch production, read from the
 * git-ignored files at the repository root and never printed:
 *   .env.deploy.production  the app's keys, including CONVEX_DEPLOY_KEY
 *   .env.deploy.tools       VERCEL_TOKEN, FLY_API_TOKEN,
 *                           CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID
 */

export const ROOT = resolve(import.meta.dirname, "..", "..");
const FILES = [".env.deploy.production", ".env.deploy.tools"];
// With a deploy key the Convex CLI picks production by itself; this one
// would point it at a development deployment instead.
const DROPPED = new Set(["CONVEX_DEPLOYMENT"]);

export function parseEnv(text) {
  const values = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const at = line.indexOf("=");
    if (at <= 0) continue;
    const key = line.slice(0, at).trim().replace(/^export\s+/, "");
    let value = line.slice(at + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    values[key] = value;
  }
  return values;
}

/** The environment for a production command: these files under what is already set. */
export function prodEnv(base = process.env) {
  const env = { ...base };
  for (const file of FILES) {
    const path = resolve(ROOT, file);
    if (!existsSync(path)) continue;
    for (const [key, value] of Object.entries(parseEnv(readFileSync(path, "utf8")))) {
      if (DROPPED.has(key) || env[key]) continue;
      env[key] = value;
    }
  }
  return env;
}

/** The keys a step needs that are missing, by name only. */
export function missing(env, keys) {
  return keys.filter((key) => !env[key]?.trim());
}

/** One command for a shell, each argument quoted where cmd.exe or sh would split it. */
export function shellCommand(command, args) {
  const quote = (value) => (/^[\w@%+=:,./\\-]+$/.test(value) ? value : `"${value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1")}"`);
  return [command, ...args].map(quote).join(" ");
}
