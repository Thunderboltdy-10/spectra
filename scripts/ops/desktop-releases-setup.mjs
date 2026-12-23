/*
 * Sets the public releases repository up to build Spectra for desktop, once
 * (docs/LAUNCH.md, section 5). Needs `gh auth login -s workflow` as the owner of both.
 *
 *   node scripts/ops/desktop-releases-setup.mjs                        says what it would do
 *   node scripts/ops/desktop-releases-setup.mjs --apply --key <file>   does it
 *
 * `--key` is the updater signing key's file; without it the key already there
 * stays. Its password, if it has one, is TAURI_SIGNING_PRIVATE_KEY_PASSWORD in
 * the environment. Both go to GitHub through stdin and are never printed. The
 * addresses are the ones the source repository's own variables hold. Safe to
 * run again: it replaces the deploy key and the workflow, and starts no build.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const KEY_TITLE = "Spectra for desktop builds (read only)";
const WORKFLOW = ".github/workflows/release.yml";
const root = resolve(import.meta.dirname, "../..");

/** A minisign secret key as `tauri signer generate` writes it, so a public key or another file is never sent by mistake. */
export function signingKey(text) {
  const key = text.trim();
  if (!Buffer.from(key, "base64").toString("utf8").startsWith("untrusted comment:") || !/secret key/.test(Buffer.from(key, "base64").toString("utf8").split("\n")[0]))
    throw new Error("That file is not the updater's private signing key.");
  return key;
}

function gh(args, input) {
  return execFileSync("gh", args, { encoding: "utf8", input, stdio: ["pipe", "pipe", "inherit"] }).trim();
}

/** `gh` prints nothing at all, not `[]`, for an empty list. */
function list(args) {
  return JSON.parse(gh(args) || "[]");
}

function main() {
  const source = process.env.SPECTRA_SOURCE_REPO || "Thunderboltdy-10/spectra";
  const releases = process.env.BRIDGE_RELEASES_REPO || "Thunderboltdy-10/spectra-desktop";
  const { values } = parseArgs({ options: { apply: { type: "boolean" }, key: { type: "string" } } });
  const signing = values.key ? signingKey(readFileSync(values.key, "utf8")) : null;
  console.log(`${releases} will build ${source}:
  - a new read-only deploy key on ${source}, its private half as the secret SPECTRA_SOURCE_KEY of ${releases}
  - ${signing ? `the updater signing key as a secret of ${releases}` : "no signing key: give it with --key <file>, or the one already there stays"}
  - the variables SPECTRA_SOURCE_REPO, SPECTRA_CONVEX_URL and SPECTRA_ORIGINS there
  - the workflow ${WORKFLOW} there`);
  if (!values.apply) return console.log("Nothing was changed. Add --apply to do it.");

  if (gh(["repo", "view", source, "--json", "visibility", "--jq", ".visibility"]) !== "PRIVATE") throw new Error(`${source} should be private.`);
  if (gh(["repo", "view", releases, "--json", "visibility", "--jq", ".visibility"]) !== "PUBLIC") throw new Error(`${releases} should be public: only there are the machines free.`);

  const folder = mkdtempSync(join(tmpdir(), "spectra-key-"));
  try {
    const key = join(folder, "key");
    execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "spectra-desktop-builds", "-f", key]);
    const old = list(["repo", "deploy-key", "list", "--repo", source, "--json", "id,title"]);
    gh(["repo", "deploy-key", "add", `${key}.pub`, "--repo", source, "--title", KEY_TITLE]);
    gh(["secret", "set", "SPECTRA_SOURCE_KEY", "--repo", releases], readFileSync(key, "utf8"));
    for (const { id, title } of old) if (title === KEY_TITLE) gh(["repo", "deploy-key", "delete", String(id), "--repo", source]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  if (signing) {
    gh(["secret", "set", "TAURI_SIGNING_PRIVATE_KEY", "--repo", releases], signing);
    const password = process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD;
    if (password) gh(["secret", "set", "TAURI_SIGNING_PRIVATE_KEY_PASSWORD", "--repo", releases], password);
  }
  gh(["variable", "set", "SPECTRA_SOURCE_REPO", "--repo", releases, "--body", source]);
  for (const name of ["SPECTRA_CONVEX_URL", "SPECTRA_ORIGINS"])
    gh(["variable", "set", name, "--repo", releases, "--body", gh(["variable", "get", name, "--repo", source])]);

  const files = JSON.parse(gh(["api", `repos/${releases}/git/trees/HEAD?recursive=1`])).tree;
  const sha = files.find((file) => file.path === WORKFLOW)?.sha;
  // The commit is public: it names the account, never its email address.
  const { id, login } = JSON.parse(gh(["api", "user"]));
  const author = { name: login, email: `${id}+${login}@users.noreply.github.com` };
  const content = readFileSync(join(root, "bridge/releases-repo/release.yml")).toString("base64");
  gh(["api", "-X", "PUT", `repos/${releases}/contents/${WORKFLOW}`, "--input", "-", "--silent"], JSON.stringify({ message: "Build Spectra for desktop here", content, sha, author, committer: author }));
  const secrets = list(["secret", "list", "--repo", releases, "--json", "name"]).map(({ name }) => name);
  if (!secrets.includes("TAURI_SIGNING_PRIVATE_KEY")) return console.log("Everything is set but the updater signing key. Run this again with --key <file>: no release is built without it.");
  console.log(`Done. The next desktop-v tag builds at https://github.com/${releases}/actions`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
