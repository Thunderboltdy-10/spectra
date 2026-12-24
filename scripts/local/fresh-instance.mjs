/**
 * Makes a local instance on a machine that has none and no Convex login: a
 * cloud session, or a new computer. `stack.mjs start` then runs it as any other.
 *
 *   node scripts/local/fresh-instance.mjs --instance 1
 *
 * - `.env.local` is written once from `.env.example`: the values this shell
 *   already has (Clerk, models), and new random ones for Spectra's own keys.
 *   An existing `.env.local` is never touched.
 * - Convex runs as a deployment of this folder alone, with no Convex account.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  convexEnvFrom,
  normalizeInstanceId,
  parseEnv,
  portsForInstance,
  savedBackendArguments,
  serializeEnv,
  upsertEnv,
  validateRequiredEnv,
} from "./stack-config.mjs";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const convexCli = resolve(repositoryRoot, "node_modules", "convex", "bin", "main.js");
const stack = resolve(repositoryRoot, "scripts", "local", "stack.mjs");
const rootEnv = resolve(repositoryRoot, ".env.local");

/** Spectra's own keys: only this instance's parts use them with each other, so any value does. */
const OWN_KEYS = [
  "SPECTRA_MASTER_ENCRYPTION_KEY",
  "SPECTRA_SECRET_BRIDGE_KEY",
  "SPECTRA_CONNECTOR_BRIDGE_KEY",
  "SPECTRA_COLLAB_BRIDGE_KEY",
  "SPECTRA_COLLAB_TOKEN_SECRET",
];

/** `.env.local` for a machine without one. AI runs need a real OpenRouter key; everything else works without. */
export function freshEnv(example, environment, makeKey = () => randomBytes(32).toString("base64")) {
  const known = parseEnv(example);
  const given = Object.fromEntries(
    Object.keys(known).flatMap((key) => (environment[key]?.trim() ? [[key, environment[key].trim()]] : [])),
  );
  const own = Object.fromEntries(OWN_KEYS.filter((key) => !given[key]).map((key) => [key, makeKey()]));
  return upsertEnv(example, {
    ...given,
    ...own,
    OPENROUTER_API_KEY: given.OPENROUTER_API_KEY ?? "not-set-on-this-machine",
  });
}

function run(args, options) {
  return new Promise((done, failed) => {
    const child = spawn(process.execPath, args, { stdio: "inherit", windowsHide: true, ...options });
    child.once("error", failed);
    child.once("exit", (code) => done(code ?? 1));
  });
}

async function answers(url, tries = 120) {
  for (let count = 0; count < tries; count += 1) {
    const text = await fetch(url).then((response) => (response.ok ? response.text() : null)).catch(() => null);
    if (text) return true;
    await new Promise((wait) => setTimeout(wait, 500));
  }
  return false;
}

async function main() {
  const at = process.argv.indexOf("--instance");
  const id = normalizeInstanceId(at < 0 ? "1" : process.argv[at + 1]);
  const instance = resolve(repositoryRoot, process.env.SPECTRA_LOCAL_ROOT ?? ".spectra-local", "instances", String(id));
  const project = resolve(instance, "project");
  const state = resolve(project, ".convex", "local", "default");
  if (existsSync(resolve(state, "config.json"))) {
    process.stdout.write(`Instance ${id} is already made. Start it with: node scripts/local/stack.mjs start --instance ${id}\n`);
    return;
  }
  if (!existsSync(rootEnv)) {
    const example = await readFile(resolve(repositoryRoot, ".env.example"), "utf8");
    await writeFile(rootEnv, freshEnv(example, process.env), { encoding: "utf8", mode: 0o600 });
  }
  const problems = validateRequiredEnv(parseEnv(await readFile(rootEnv, "utf8")));
  if (problems.length) throw new Error(`Fill .env.local first:\n- ${problems.join("\n- ")}`);
  if (await run([stack, "add-instance", "--instance", String(id)], { cwd: repositoryRoot }))
    throw new Error("The instance could not be added.");

  // Convex makes the deployment, then refuses the first push: sign-in names a
  // setting it has only once it runs. So the settings go in, and `start` pushes.
  const ports = portsForInstance(id);
  const environment = { ...process.env, CONVEX_AGENT_MODE: "anonymous" };
  for (const key of ["CONVEX_DEPLOYMENT", "CONVEX_DEPLOY_KEY", "CONVEX_SELF_HOSTED_URL", "CONVEX_SELF_HOSTED_ADMIN_KEY"]) delete environment[key];
  await run([convexCli, "dev", "--once", "--local-cloud-port", String(ports.convexCloud), "--local-site-port", String(ports.convexSite),
    "--codegen", "disable", "--typecheck", "disable", "--tail-logs", "disable"], { cwd: project, env: environment });
  if (!existsSync(resolve(state, "config.json"))) throw new Error("Convex did not make a local deployment (its message is above).");

  const config = JSON.parse(await readFile(resolve(state, "config.json"), "utf8"));
  const cache = process.platform === "win32"
    ? resolve(process.env.LOCALAPPDATA ?? resolve(homedir(), "AppData", "Local"), "convex")
    : resolve(homedir(), ".cache", "convex");
  const binary = resolve(cache, "binaries", config.backendVersion, process.platform === "win32" ? "convex-local-backend.exe" : "convex-local-backend");
  const backend = spawn(binary, savedBackendArguments(config, state), { cwd: project, stdio: "ignore", windowsHide: true });
  const target = resolve(project, ".fresh-instance.env");
  const settings = resolve(instance, "convex.env");
  try {
    const url = `http://127.0.0.1:${ports.convexCloud}`;
    if (!(await answers(`${url}/instance_name`))) throw new Error("The local Convex backend did not start.");
    await writeFile(target, `CONVEX_SELF_HOSTED_URL=${url}\nCONVEX_SELF_HOSTED_ADMIN_KEY=${config.adminKey}\n`, { mode: 0o600 });
    await writeFile(settings, serializeEnv(convexEnvFrom(parseEnv(await readFile(resolve(instance, "env.local"), "utf8")))), { mode: 0o600 });
    delete environment.CONVEX_AGENT_MODE;
    if (await run([convexCli, "env", "set", "--force", "--env-file", target, "--from-file", settings], { cwd: project, env: environment }))
      throw new Error("The settings could not be given to Convex.");
  } finally {
    await rm(target, { force: true });
    backend.kill();
  }
  process.stdout.write(`Instance ${id} is made. Start it with: node scripts/local/stack.mjs start --instance ${id}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
