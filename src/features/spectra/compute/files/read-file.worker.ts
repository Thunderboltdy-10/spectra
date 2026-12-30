/// <reference lib="webworker" />

import { readFile, type FileReading, type ReadableKind } from "./read-file";

declare const self: DedicatedWorkerGlobalScope;

export type ReadFileRequest = { kind: ReadableKind; bytes: Uint8Array; most: number };
export type ReadFileResponse = { reading: FileReading } | { failed: true };

/* Opens an Office file for its words off the page, so a large one never stalls it. */
self.onmessage = async ({ data }: MessageEvent<ReadFileRequest>) => {
  try {
    self.postMessage({ reading: await readFile(data.kind, data.bytes, data.most) } satisfies ReadFileResponse);
  } catch {
    self.postMessage({ failed: true } satisfies ReadFileResponse);
  }
};

export {};
