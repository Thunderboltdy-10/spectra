import "server-only";
import { brotliDecompressSync } from "node:zlib";
import { ApartEnded, runApart } from "@/lib/apart";
import type { FileReading, ReadableKind } from "./read-file";

/*
 * Files that reach the server without their words (from mail, Drive, a school,
 * ChatGPT, or one opened again in full), read in a process of its own that is
 * ended at these limits. The largest real files we have take a fraction of them.
 */
const LIMITS = { within: 40_000, memory: 700 };

let program: Promise<string> | undefined;

function reader() {
  program ??= import("./reader.generated").then((pack) => brotliDecompressSync(Buffer.from(pack.default, "base64")).toString("utf8"));
  program.catch(() => (program = undefined));
  return program;
}

export async function readApart(kind: ReadableKind, bytes: Uint8Array, most: number): Promise<FileReading> {
  try {
    const answer = await runApart({ code: await reader(), about: { kind, most }, bytes, limits: LIMITS });
    return JSON.parse(answer.toString("utf8")) as FileReading;
  } catch (error) {
    if (error instanceof ApartEnded) throw new Error("There is too much in this file to read it here. Split it into smaller files, or save it as a PDF.");
    throw error;
  }
}
