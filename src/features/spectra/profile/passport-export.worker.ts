/// <reference lib="webworker" />

import { readExportFile } from "../../../../shared/passport/exports";

declare const self: DedicatedWorkerGlobalScope;

/** Unzips and parses an export off the page, so a large one never freezes Profile. */
self.onmessage = (event: MessageEvent<{ name: string; bytes: ArrayBuffer }>) => {
  try {
    self.postMessage({ ok: true, parsed: readExportFile(event.data.name, new Uint8Array(event.data.bytes)) });
  } catch (error) {
    self.postMessage({ ok: false, syntax: error instanceof SyntaxError, message: error instanceof Error ? error.message : "" });
  }
};
