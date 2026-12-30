import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { missing, prodEnv, ROOT, shellCommand } from "./prod-env.mjs";

/*
 * Deploys main to production in the order that keeps every part working with
 * the others (docs/RUNBOOK.md, "Deploying"). Each part only calls the ones
 * before it:
 *   1. Convex, so the new functions exist before anything calls them
 *   2. push main, which Vercel builds. The app now live and the new Convex may
 *      not fit together, so its build begins at once and the rest goes out
 *      while it runs
 *   3. the Cloudflare workers whose folder changed (they call Convex), and the
 *      assistants worker with any change to the app, whose view it serves
 *   4. the Fly editing gateway, only when a file its image copies changed
 *      (it calls Convex and the blob worker)
 *   5. waits for Vercel when VERCEL_TOKEN is set (or on GitHub's machine, .github/workflows/deploy-production.yml), tags the commit prod-<date>-<time> and lists the one-off jobs still open
 * Only what changed since the last prod-* tag is deployed. Workers and the
 * gateway use CLOUDFLARE_API_TOKEN and FLY_API_TOKEN when set, otherwise the
 * wrangler and fly logins of this computer; both are checked before anything runs.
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
  // A worker is a folder under workers/; a file beside them (workers/.gitignore) is none.
  const workers = [...new Set(code.filter((file) => /^workers\/[^/]+\//.test(file) && !file.includes("/node_modules/")).map((file) => file.split("/")[1]))];
  const web = code.some((file) => !/^(bridge|workers|deploy|docs|scripts\/ops)\//.test(file));
  if (web && !workers.includes("assistants")) workers.push("assistants");
  return {
    convex: code.some((file) => file.startsWith("convex/") || file.startsWith("shared/")),
    web,
    workers,
    gateway: code.some((file) => inputs.has(file)),
    bridge: code.some((file) => file.startsWith("bridge/")),
  };
}

const TELEMETRY_PLACEHOLDER = "00000000-0000-0000-0000-000000000000";

/**
 * How one worker deploys: its own `npm run deploy` (telemetry's applies its D1
 * migrations first), with production's values where wrangler.jsonc holds the
 * local instance's. A worker whose Cloudflare side isn't made yet is skipped.
 */
export function workerDeploy(worker, env, root = ROOT) {
  if (worker === "telemetry") {
    const config = readFileSync(resolve(root, "workers/telemetry/wrangler.jsonc"), "utf8");
    if (config.includes(TELEMETRY_PLACEHOLDER)) return { skip: "its D1 database isn't made yet (workers/telemetry/README.md)" };
  }
  if (!existsSync(resolve(root, "workers", worker, "package.json"))) return { skip: "no package.json" };
  const args = ["run", "deploy"];
  if (worker === "events") {
    const site = env.NEXT_PUBLIC_CONVEX_SITE_URL?.trim();
    if (!site?.startsWith("https://")) return { error: "NEXT_PUBLIC_CONVEX_SITE_URL (production's https site address) is needed for the events worker" };
    // wrangler.jsonc points at a local instance; production's pings go to production's Convex.
    args.push("--", "--var", `CONVEX_SITE_URL:${site}`);
  }
  return { command: "npm", args };
}

/** Convex sends a preview or development key's deploy to a copy, and says it worked. */
export const otherConvex = (key = "") => /^(preview|dev):/.test(key.trim());

/** Whether a CLI is signed in, for a part with no token in the env files. */
function signedIn(command, commandArgs, cwd) {
  const result = spawnSync(shellCommand(command, commandArgs), { cwd, env, encoding: "utf8", shell: true });
  const text = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  return result.status === 0 && !/not (authenticated|logged in)|no access token/i.test(text);
}

/** What Vercel last said about a commit on GitHub, from the newest status down. */
export function vercelSaid(statuses) {
  return statuses.find((status) => status.context === "Vercel")?.state ?? "not started";
}

/** On GitHub's own machine: Vercel writes how its build went on the commit, so no Vercel key is needed. */
async function waitForStatus(sha) {
  const deadline = Date.now() + 25 * 60_000;
  let last = "";
  while (Date.now() < deadline) {
    const response = await fetch(`https://api.github.com/repos/${env.GITHUB_REPOSITORY}/commits/${sha}/statuses?per_page=100`, {
      headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: "application/vnd.github+json" },
    });
    if (!response.ok) fail(`GitHub said ${response.status} when asked about the Vercel build.`);
    const state = vercelSaid(await response.json());
    if (state !== last) say(`  Vercel: ${state}`);
    last = state;
    if (state === "success") return;
    if (state === "failure" || state === "error") fail("The Vercel build failed. Its log is at vercel.com.");
    await new Promise((done) => setTimeout(done, 15_000));
  }
  fail("Vercel hadn't finished after 25 minutes.");
}

async function waitForVercel(sha) {
  const token = env.VERCEL_TOKEN;
  if (!token && env.GITHUB_ACTIONS && env.GITHUB_TOKEN) return waitForStatus(sha);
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
  // New files count too: Convex and the gateway take them from this folder, Vercel only from the commit.
  if (git("status", "--porcelain")) fail("Commit first: production gets exactly what main holds.");
  git("fetch", "--quiet", "origin", "main", "--tags");
  if (Number(git("rev-list", "--count", "HEAD..origin/main"))) fail("origin/main has commits this checkout doesn't. Pull first.");

  const sha = git("rev-parse", "HEAD");
  const tags = git("tag", "--list", "prod-*", "--sort=-creatordate").split(/\r?\n/).filter(Boolean);
  const since = tags[0];
  const files = since ? git("diff", "--name-only", `${since}..HEAD`).split(/\r?\n/).filter(Boolean) : git("ls-files").split(/\r?\n/);
  const plan = planFor(files, gatewayInputs());

  const workers = wanted("workers") ? plan.workers.map((worker) => ({ worker, ...workerDeploy(worker, env) })) : [];
  const deployable = workers.filter((item) => item.command);
  say(`Deploying ${sha.slice(0, 8)}${since ? `, ${files.length} files changed since ${since}` : ", no prod-* tag yet so everything"}:`);
  say(`  Convex     ${plan.convex && wanted("convex") ? "deploy" : "unchanged"}`);
  say(`  Workers    ${workers.length ? workers.map((item) => (item.command ? item.worker : `${item.worker} (${item.skip ? `skipped: ${item.skip}` : item.error})`)).join(", ") : "unchanged"}`);
  say(`  Gateway    ${plan.gateway && wanted("gateway") ? "deploy" : "unchanged"}`);
  say(`  Vercel     ${wanted("web") ? (plan.web ? "push and wait" : "push (no app change)") : "skipped"}`);
  if (plan.bridge) say("  Bridge     changed: it ships by its own release tag, never from here.");
  if (!run) {
    say("\nNothing ran. Add --yes to deploy.");
    return;
  }

  const absent = missing(env, plan.convex && wanted("convex") ? ["CONVEX_DEPLOY_KEY"] : []);
  if (absent.length) fail(`Missing in .env.deploy.production: ${absent.join(", ")}`);
  if (otherConvex(env.CONVEX_DEPLOY_KEY)) fail("CONVEX_DEPLOY_KEY is a preview or development key. Make one on the Production deployment in the Convex dashboard.");
  const broken = workers.find((item) => item.error);
  if (broken) fail(`Worker ${broken.worker}: ${broken.error}.`);
  if (deployable.length && missing(env, ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"]).length &&
    !signedIn("npx", ["wrangler", "whoami"], resolve(ROOT, "workers", deployable[0].worker)))
    fail("Cloudflare: set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in .env.deploy.tools, or run `npx wrangler login`.");
  if (plan.gateway && wanted("gateway") && missing(env, ["FLY_API_TOKEN"]).length && !signedIn("fly", ["auth", "whoami"], ROOT))
    fail("Fly: set FLY_API_TOKEN in .env.deploy.tools, or run `fly auth login`.");

  if (plan.convex && wanted("convex")) step("Convex", "npx", ["convex", "deploy", "--yes"]);
  if (wanted("web")) step("Push main", "git", ["push", "origin", "main"]);
  for (const item of deployable) step(`Worker ${item.worker}`, item.command, item.args, { cwd: resolve(ROOT, "workers", item.worker) });
  if (plan.gateway && wanted("gateway"))
    step("Gateway", "fly", ["deploy", ".", "-c", "deploy/collaboration-gateway/fly.toml", "--ha=false"]);
  if (wanted("web") && plan.web) await waitForVercel(sha);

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
