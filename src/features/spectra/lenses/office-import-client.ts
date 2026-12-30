import type { OfficeImport } from "./office-import";
import type { OfficeImportRequest, OfficeImportResponse } from "./office-import.worker";

/** Past this something in the file keeps it busy for ever; the largest real ones take a few seconds. */
const OPEN_MS = 120_000;

/** Why an Office file didn't open, in words for the person who chose it. */
export class OfficeFileError extends Error {}

/** Our own sentences are for people; a reader's code ("DOCX_PARSE_FAILED: …") is not. */
const said = (message: string) => (/^[A-Z][a-z' ]/.test(message) ? message : "Spectra couldn't read this Office file. It may be damaged or locked with a password.");

async function openHere({ format, bytes }: OfficeImportRequest) {
  const { openOfficeImport } = await import("./office-import");
  return openOfficeImport(format, new Uint8Array(bytes)).catch((error: unknown) => {
    throw new OfficeFileError(said(error instanceof Error ? error.message : ""));
  });
}

/** Opens an Office file in the browser, off the page where a worker can run. */
export async function openOfficeFile(request: OfficeImportRequest): Promise<OfficeImport> {
  if (typeof Worker === "undefined") return openHere(request);
  const worker = new Worker(new URL("./office-import.worker.ts", import.meta.url), { type: "module", name: "spectra-office-import" });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<OfficeImport>((resolve, reject) => {
      timer = setTimeout(() => reject(new OfficeFileError("This file takes too long to open. Split it into smaller files.")), OPEN_MS);
      worker.onmessage = ({ data }: MessageEvent<OfficeImportResponse>) => ("opened" in data ? resolve(data.opened) : reject(new OfficeFileError(said(data.failed))));
      // One that can't start is not the file's fault. Its bytes were copied, so they are still here.
      worker.onerror = (event) => {
        event.preventDefault();
        openHere(request).then(resolve, reject);
      };
      worker.postMessage(request);
    });
  } finally {
    clearTimeout(timer);
    worker.terminate();
  }
}
