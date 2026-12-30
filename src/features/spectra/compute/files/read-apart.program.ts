import { readFile, type ReadableKind } from "./read-file";

/* What read-apart.ts runs in a process of its own: packed with everything it needs by scripts/bundle-file-reader.mjs. */
export async function work(about: { kind: ReadableKind; most: number }, bytes: Uint8Array) {
  return JSON.stringify(await readFile(about.kind, new Uint8Array(bytes), about.most));
}
