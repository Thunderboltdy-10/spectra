import { createHash } from "crypto";
import { readFile } from "fs/promises";
import { join } from "path";
import { NextRequest, NextResponse } from "next/server";
import { PYTHON_VERSION } from "@/features/spectra/code/python-files";
import { withRouteErrorHandling } from "@/lib/route-handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FOLDER = join(process.cwd(), "node_modules", "pyodide");
/** Where Pyodide's own build of each package is kept. */
const PACKAGES = `https://cdn.jsdelivr.net/pyodide/v${PYTHON_VERSION}/full/`;

const ASSETS: Record<string, string> = {
  "pyodide.js": "text/javascript; charset=utf-8",
  "pyodide.mjs": "text/javascript; charset=utf-8",
  "pyodide.asm.mjs": "text/javascript; charset=utf-8",
  "pyodide.asm.wasm": "application/wasm",
  "python_stdlib.zip": "application/zip",
  "pyodide-lock.json": "application/json; charset=utf-8",
};

let checksums: Promise<Map<string, string>> | undefined;
/** Every package file in Pyodide's list, with its checksum. */
function packageChecksums() {
  checksums ??= readFile(join(FOLDER, "pyodide-lock.json"), "utf8").then((text) => {
    const { packages } = JSON.parse(text) as { packages: Record<string, { file_name: string; sha256: string }> };
    return new Map(Object.values(packages).map(({ file_name, sha256 }) => [file_name, sha256]));
  });
  checksums.catch(() => (checksums = undefined));
  return checksums;
}

/** A package file as Pyodide built it: only one on the list, and only when its bytes are the ones the list names. */
async function packageFile(name: string) {
  const sha256 = (await packageChecksums()).get(name);
  if (!sha256) throw new Error("RUNTIME_ASSET_NOT_FOUND: This runtime asset is not available.");
  const response = await fetch(PACKAGES + encodeURIComponent(name), { signal: AbortSignal.timeout(45_000), cache: "no-store" });
  if (!response.ok) throw new Error("RUNTIME_ASSET_UNAVAILABLE: Python's packages can't be reached right now.");
  const bytes = Buffer.from(await response.arrayBuffer());
  if (createHash("sha256").update(bytes).digest("hex") !== sha256) throw new Error("RUNTIME_ASSET_UNAVAILABLE: A Python package didn't arrive whole.");
  return bytes;
}

/** The last part names the file. The version before it only makes the address new when Python is (python-files.ts). */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  return withRouteErrorHandling(async () => {
    const { path } = await context.params;
    const asset = path.length <= 2 ? path.at(-1)! : "";
    const contentType = ASSETS[asset];
    const data = contentType ? await readFile(join(FOLDER, asset)) : await packageFile(asset);
    return new NextResponse(new Uint8Array(data), {
      headers: {
        "Content-Type": contentType ?? "application/octet-stream",
        "Cache-Control": "public, max-age=31536000, s-maxage=31536000, immutable",
        "Cross-Origin-Resource-Policy": "same-origin",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }, request);
}
