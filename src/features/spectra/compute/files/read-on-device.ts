import { MESSAGE_CHARS, type FileReading, type ReadableKind } from "./read-file";
import type { ReadFileRequest, ReadFileResponse } from "./read-file.worker";

/*
 * A file's words, read in the browser of whoever sends it, so our server never
 * opens it. Undefined when this browser can't (a worker that won't start): then
 * the server reads it, in a process of its own.
 */

const READ_MS = 60_000;
const UNREADABLE = "It can't be opened. It may be damaged or locked with a password.";

async function officeWords(request: ReadFileRequest): Promise<FileReading | undefined> {
  if (typeof Worker === "undefined") return undefined;
  const worker = new Worker(new URL("./read-file.worker.ts", import.meta.url), { type: "module", name: "spectra-read-file" });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<FileReading | undefined>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error("There is too much in it to read. Split it into smaller files.")), READ_MS);
      worker.onmessage = ({ data }: MessageEvent<ReadFileResponse>) => ("reading" in data ? resolve(data.reading) : reject(new Error(UNREADABLE)));
      worker.onerror = (event) => {
        event.preventDefault();
        resolve(undefined);
      };
      worker.postMessage(request);
    });
  } finally {
    clearTimeout(timer);
    worker.terminate();
  }
}

export async function readOnDevice(kind: ReadableKind, bytes: Uint8Array): Promise<FileReading | undefined> {
  const most = MESSAGE_CHARS[kind];
  if (kind !== "pdf") return officeWords({ kind, bytes, most });
  // pdf.js brings its own worker, so the page only waits for it.
  const { readFile } = await import("./read-file");
  return readFile(kind, bytes, most).catch(() => {
    throw new Error(UNREADABLE);
  });
}
