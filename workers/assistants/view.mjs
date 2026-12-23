import { spawnSync } from "node:child_process";
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/*
 * Puts the view this Worker serves into public/: a fresh build, and the files
 * of the builds before it that are still live, because a chat opened last week
 * goes on asking for them.
 */

const KEEP_DAYS = 30;
const DAY = 86_400_000;
const here = fileURLToPath(new URL(".", import.meta.url));

/** The builds to go on serving: this one, and those live within the last month. */
export function buildsToKeep(files, live, now) {
  const before = (live?.builds ?? []).filter((build) => now - build.lastLive < KEEP_DAYS * DAY);
  const last = live?.builds?.[0];
  // The one live until now was in use up to this moment, however long ago it was made.
  const kept = last ? [{ ...last, lastLive: now }, ...before.filter((build) => build !== last)] : before;
  return [{ files, lastLive: now }, ...kept];
}

async function main() {
  const { PUBLIC_ORIGIN } = JSON.parse((await readFile(resolve(here, "wrangler.jsonc"), "utf8")).replace(/^\s*\/\/.*$/gm, "")).vars;
  const out = resolve(here, "public/view");
  await rm(resolve(here, "public"), { recursive: true, force: true });
  await mkdir(resolve(out, "assets"), { recursive: true });
  const root = resolve(here, "../..");
  const built = spawnSync(process.execPath, [resolve(root, "scripts/local/build-assistant-view.mjs"), `--out=${out}`], { cwd: root, stdio: "inherit" });
  if (built.status !== 0) process.exit(1);
  await copyFile(resolve(here, "headers.txt"), resolve(here, "public/_headers"));

  const files = await readdir(resolve(out, "assets"));
  const manifest = JSON.parse(await readFile(resolve(out, "manifest.json"), "utf8"));
  // Not there before the first deploy. Any other failure stops here: going on would drop files chats still use.
  let live = null;
  if (!process.argv.includes("--first")) {
    const answer = await fetch(`${PUBLIC_ORIGIN}/view/manifest.json`, { signal: AbortSignal.timeout(15_000) }).catch((error) => error);
    if (!(answer instanceof Response) || !answer.ok) {
      console.error(`The live view at ${PUBLIC_ORIGIN} couldn't be read. Try again, or run \`node view.mjs --first\` if nothing is live yet.`);
      process.exit(1);
    }
    live = await answer.json();
  }
  const builds = buildsToKeep(files, live, Date.now());
  const have = new Set(files);
  const earlier = [...new Set(builds.flatMap((build) => build.files))].filter((name) => !have.has(name) && name === basename(name));
  for (let at = 0; at < earlier.length; at += 12)
    await Promise.all(
      earlier.slice(at, at + 12).map(async (name) => {
        const answer = await fetch(`${PUBLIC_ORIGIN}/view/assets/${name}`, { signal: AbortSignal.timeout(30_000) });
        if (!answer.ok) throw new Error(`${name} of an earlier view couldn't be kept (${answer.status}).`);
        await writeFile(resolve(out, "assets", name), Buffer.from(await answer.arrayBuffer()));
      }),
    );
  await writeFile(resolve(out, "manifest.json"), JSON.stringify({ ...manifest, builds }));
  console.log(`The view is ready: ${files.length} files, and ${earlier.length} from earlier ones.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
