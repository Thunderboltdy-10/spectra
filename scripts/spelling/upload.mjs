/*
 * Puts the lists built by build.mjs into R2 (bucket spectra-blobs, keys
 * spelling/<name>), gzipped, where the blobs Worker serves them. Run after a
 * build, before shipping the new names in shared/spelling-files.ts:
 *
 *   node scripts/spelling/upload.mjs
 *
 * Wrangler signs in with the Cloudflare login or CLOUDFLARE_API_TOKEN (docs/CLOUDFLARE.md).
 * A name is never overwritten: its content is in its name.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { SPELLING_FILES } from "../../shared/spelling-files.ts";
import { SPELLING_DIR } from "./lists.mjs";

const wrangler = join("workers", "blobs", "node_modules", ".bin", process.platform === "win32" ? "wrangler.cmd" : "wrangler");
const scratch = mkdtempSync(join(tmpdir(), "spelling-"));
const names = [...Object.values(SPELLING_FILES), ...Object.keys(SPELLING_FILES).map((language) => `${language}-LICENSE.txt`)];
for (const name of names) {
  const file = join(SPELLING_DIR, name);
  if (!existsSync(file)) throw new Error(`missing ${file}: run scripts/spelling/build.mjs first`);
  const packed = join(scratch, `${name}.gz`);
  writeFileSync(packed, gzipSync(readFileSync(file), { level: 9 }));
  const args = [
    "r2", "object", "put", `spectra-blobs/spelling/${name}`, "--remote",
    "--file", packed, "--content-type", "text/plain; charset=utf-8", "--content-encoding", "gzip",
    "--cache-control", "public, max-age=31536000, immutable",
  ];
  // Windows runs wrangler.cmd through a shell, which splits on spaces unless quoted.
  const quoted = process.platform === "win32" ? args.map((arg) => (/\s/.test(arg) ? `"${arg}"` : arg)) : args;
  execFileSync(wrangler, quoted, { stdio: "inherit", shell: process.platform === "win32" });
}
console.log(`uploaded ${names.length} files`);
