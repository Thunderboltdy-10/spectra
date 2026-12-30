/// <reference lib="webworker" />

import { openOfficeImport, type OfficeImport } from "./office-import";

declare const self: DedicatedWorkerGlobalScope;

export type OfficeImportRequest = { format: string; bytes: ArrayBuffer };
export type OfficeImportResponse = { opened: OfficeImport } | { failed: string };

self.onmessage = async ({ data }: MessageEvent<OfficeImportRequest>) => {
  try {
    self.postMessage({ opened: await openOfficeImport(data.format, new Uint8Array(data.bytes)) } satisfies OfficeImportResponse);
  } catch (error) {
    self.postMessage({ failed: error instanceof Error ? error.message : "" } satisfies OfficeImportResponse);
  }
};

export {};
