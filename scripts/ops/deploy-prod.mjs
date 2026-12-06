import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { missing, prodEnv, ROOT, shellCommand } from "./prod-env.mjs";

/*
 * Deploys main to production in the order that keeps every part working with
 * the others (docs/RUNBOOK.md, "Deploying"):
 *   1. Convex, so the new functions exist before anything calls them
 *   2. push main, which Vercel builds; waits for it when VERCEL_TOKEN is set
 *   3. the Cloudflare workers whose folder changed
 *   4. the Fly editing gateway, only when a file its image copies changed
 *   5. tags the commit prod-<date>-<time> and lists the one-off jobs still open
 * Only what changed since the last prod-* tag is deployed.
 *
 *   node scripts/ops/deploy-prod.mjs          shows the plan
 *   node scripts/ops/deploy-prod.mjs --yes    runs it
 *   --only=convex,web,workers,gateway         limits it to some parts
 */

const args = process.argv.slice(2);
const run = args.includes("--yes");
const only = args.find((arg) => arg.startsWith("--only="))?.slice(7).split(",");
const wanted = (part) => !only || only.includes(part);
const env = prodEnv();

const git = (...parts) => execFileSync("git", parts, { cwd: ROOT, encoding: "utf8" }).trim();
const say = (text) => console.log(text);
const fail = (text) => {
  console.error(`\n✖ ${text}`);
  process.exit(1);
};
function step(title, command, commandArgs, options = {}) {
  say(`\n▶ ${title}\n  ${[command, ...commandArgs].join(" ")}`);
  const result = spawnSync(shellCommand(command, commandArgs), { cwd: options.cwd ?? ROOT, env, stdio: "inherit", shell: true });
  if (result.status !== 0) fail(`${title} failed. Nothing after it ran; fix it and run this again.`);
}

/** The files the gateway's image copies: a change to any of them needs a new image. */
function gatewayInputs() {
  const dockerfile = readFileSync(resolve(ROOT, "deploy/collaboration-gateway/Dockerfile"), "utf8").replace(/\\\r?\n/g, " ");
  const inputs = new Set(["deploy/collaboration-gateway/Dockerfile", "deploy/collaboration-gateway/fly.toml"]);
  for (const line of dockerfile.split(/\r?\n/)) {
    const match = line.match(/^\s*COPY\s+(?!--from)(.+)$/i);
    if (!match) continue;
    const parts = match[1].trim().split(/\s+/);
    for (const part of parts.slice(0, -1)) inputs.add(part.replace(/^\.\//, ""));
  }
  return inputs;
}

export function planFor(files, inputs) {
  const code = files.filter((file) => !/\.test\.(ts|tsx|mjs)$/.test(file) && !file.endsWith(".md"));
  const workers = [...new Set(code.filter((file) => file.startsWith("workers/") && !file.includes("/node_modules/")).map((file) => file.split("/")[1]))];
  return {
    convex: code.some((file) => file.startsWith("convex/") || file.startsWith("shared/")),
    web: code.some((file) => !/^(bridge|workers|deploy|docs|scripts\/ops)\//.test(file)),
    workers,
    gateway: code.some((file) => inputs.has(file)),
    bridge: code.some((file) => file.startsWith("bridge/")),
  };
}

async function waitForVercel(sha) {
  const token = env.VERCEL_TOKEN;
  if (!token) {
    say("  VERCEL_TOKEN is not set: watch the build at vercel.com before going on.");
    return;
  }
  const team = env.VERCEL_TEAM_ID ? `&teamId=${encodeURIComponent(env.VERCEL_TEAM_ID)}` : "";
  const deadline = Date.now() + 25 * 60_000;
  let last = "";
  while (Date.now() < deadline) {
    const response = await fetch(`https://api.vercel.com/v6/deployments?limit=10&target=production${team}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) fail(`Vercel said ${response.status} when asked about the build. Check VERCEL_TOKEN (and VERCEL_TEAM_ID for a team).`);
    const { deployments = [] } = await response.json();
    const build = deployments.find((deployment) => deployment.meta?.githubCommitSha === sha);
    const state = build?.readyState ?? build?.state ?? "not started";
    if (state !== last) say(`  Vercel: ${state}`);
    last = state;
    if (state === "READY") return;
    if (state === "ERROR" || state === "CANCELED") fail(`The Vercel build ended ${state}. Its log is at https://${build.url}`);
    await new Promise((done) => setTimeout(done, 15_000));
  }
  fail("Vercel hadn't finished after 25 minutes.");
}

/** Unticked entries under "One-off jobs" in the runbook. */
function openJobs() {
  const runbook = readFileSync(resolve(ROOT, "docs/RUNBOOK.md"), "utf8");
  const section = runbook.split(/^## /m).find((part) => part.startsWith("One-off jobs")) ?? "";
  return section.split(/\r?\n/).filter((line) => line.trim().startsWith("- [ ]"));
}

async function main() {
  if (git("rev-parse", "--abbrev-ref", "HEAD") !== "main") fail("Deploy from main.");
  if (git("status", "--porcelain", "--untracked-files=no")) fail("Commit first: production gets exactly what main holds.");
  git("fetch", "--quiet", "origin", "main", "--tags");
  if (Number(git("rev-list", "--count", "HEAD..origin/main"))) fail("origin/main has commits this checkout doesn't. Pull first.");

  const sha = git("rev-parse", "HEAD");
  const tags = git("tag", "--list", "prod-*", "--sort=-creatordate").split(/\r?\n/).filter(Boolean);
  const since = tags[0];
  const files = since ? git("diff", "--name-only", `${since}..HEAD`).split(/\r?\n/).filter(Boolean) : git("ls-files").split(/\r?\n/);
  const plan = planFor(files, gatewayInputs());

  say(`Deploying ${sha.slice(0, 8)}${since ? `, ${files.length} files changed since ${since}` : ", no prod-* tag yet so everything"}:`);
  say(`  Convex     ${plan.convex && wanted("convex") ? "deploy" : "unchanged"}`);
  say(`  Vercel     ${wanted("web") ? (plan.web ? "push and wait" : "push (no app change)") : "skipped"}`);
  say(`  Workers    ${plan.workers.length && wanted("workers") ? plan.workers.join(", ") : "unchanged"}`);
  say(`  Gateway    ${plan.gateway && wanted("gateway") ? "deploy" : "unchanged"}`);
  if (plan.bridge) say("  Bridge     changed: it ships by its own release tag, never from here.");
  if (!run) {
    say("\nNothing ran. Add --yes to deploy.");
    return;
  }

  const needs = [
    ...(plan.convex && wanted("convex") ? ["CONVEX_DEPLOY_KEY"] : []),
    ...(plan.workers.length && wanted("workers") ? ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"] : []),
    ...(plan.gateway && wanted("gateway") ? ["FLY_API_TOKEN"] : []),
  ];
  const absent = missing(env, needs);
  if (absent.length) fail(`Missing in .env.deploy.production or .env.deploy.tools: ${absent.join(", ")}`);

  if (plan.convex && wanted("convex")) step("Convex", "npx", ["convex", "deploy", "--yes"]);
  if (wanted("web")) {
    step("Push main", "git", ["push", "origin", "main"]);
    if (plan.web) await waitForVercel(sha);
  }
  if (wanted("workers"))
    for (const worker of plan.workers) step(`Worker ${worker}`, "npx", ["wrangler", "deploy"], { cwd: resolve(ROOT, "workers", worker) });
  if (plan.gateway && wanted("gateway"))
    step("Gateway", "fly", ["deploy", ".", "-c", "deploy/collaboration-gateway/fly.toml", "--ha=false"]);

  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-");
  const tag = `prod-${stamp}`;
  git("tag", tag, sha);
  git("push", "--quiet", "origin", tag);
  say(`\n✔ Production is ${sha.slice(0, 8)}, tagged ${tag}.`);
  const jobs = openJobs();
  if (jobs.length) say(`\nOne-off jobs still open in docs/RUNBOOK.md:\n${jobs.join("\n")}`);
}

if (process.argv[1]?.endsWith("deploy-prod.mjs"))
  main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
