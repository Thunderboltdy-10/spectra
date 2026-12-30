import "server-only";
import { spawn } from "node:child_process";

/*
 * Work on something a person, a page or a model made (a drawing, a PDF), done
 * in a process of its own. The programs that open such files can't be told to
 * stop, and a few KB can keep one busy for hours or fill the memory, so the
 * process is ended at its limits and only that piece of work is lost. It gets
 * nothing of this one's environment, and may read no file but those named.
 */

/** Ended at a limit. `limit` says which. */
export class ApartEnded extends Error {
  constructor(readonly limit: "time" | "memory") {
    super(limit === "time" ? "It took too long." : "It needed too much memory.");
    this.name = "ApartEnded";
  }
}

/** The work itself said no; the message is its own. */
export class ApartFailed extends Error {}

export type ApartLimits = {
  /** Milliseconds. */
  within: number;
  /** Megabytes the whole process may take. */
  memory: number;
};

/** Pieces of work going at once on one server; the others wait their turn. */
const AT_ONCE = 3;
/** The most one piece answers with. */
const MOST_ANSWER = 60_000_000;

let going = 0;
const waiting: Array<() => void> = [];

async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (going >= AT_ONCE) await new Promise<void>((resolve) => waiting.push(resolve));
  else going += 1;
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else going -= 1;
  }
}

/** Where the process looks at its own size: a thread, since the work keeps the main one busy. */
const WATCH = `
const { workerData } = require("node:worker_threads");
const { writeSync } = require("node:fs");
setInterval(() => {
  if (process.memoryUsage.rss() < workerData) return;
  try { writeSync(2, "TOO-MUCH-MEMORY"); } catch {}
  process.kill(process.pid, "SIGKILL");
}, 10);`;

const START = `
const { Worker } = require("node:worker_threads");
new Worker(${JSON.stringify(WATCH)}, { eval: true, workerData: Number(process.argv[1]) * 1e6 }).unref();
const parts = [];
process.stdin.on("data", (part) => parts.push(part)).on("end", async () => {
  try {
    const all = Buffer.concat(parts);
    parts.length = 0;
    const [code, about] = [all.readUInt32LE(0), all.readUInt32LE(4)];
    const made = { exports: {} };
    new Function("module", "exports", "require", all.toString("utf8", 8, 8 + code))(made, made.exports, require);
    const answer = await made.exports.work(JSON.parse(all.toString("utf8", 8 + code, 8 + code + about)), all.subarray(8 + code + about));
    process.stdout.write(answer, () => process.exit(0));
  } catch (error) {
    process.stderr.write("SAID:" + String(error && error.message || error).slice(0, 1000), () => process.exit(1));
  }
});`;

/** Since 22.13 Node can shut a process out of the disk and of starting others. */
const CAN_SHUT = (() => {
  const [major = 0, minor = 0] = process.versions.node.split(".").map(Number);
  return major >= 24 || (major === 22 && minor >= 13);
})();

/**
 * Runs `code` apart: a CommonJS module that exports
 * `work(about, bytes)`, answering with a string or a Buffer.
 */
export function runApart(
  { code, about, bytes, limits, reads = [], addons = false, env = {} }: {
    code: string;
    about: unknown;
    bytes: Uint8Array;
    limits: ApartLimits;
    /** Folders it may read. */
    reads?: string[];
    /** Whether it loads compiled code, as the drawing library is. */
    addons?: boolean;
    env?: Record<string, string>;
  },
): Promise<Buffer> {
  return inTurn(async () => {
    const own: Record<string, string> = { ...env };
    // What a process needs to start at all, on Windows and on the server.
    for (const name of ["SystemRoot", "LD_LIBRARY_PATH"]) if (process.env[name]) own[name] = process.env[name]!;
    const shut = CAN_SHUT ? ["--permission", "--allow-worker", ...(addons ? ["--allow-addons"] : []), ...reads.map((folder) => `--allow-fs-read=${folder}`)] : [];
    const child = spawn(process.execPath, ["--no-warnings", `--max-old-space-size=${limits.memory}`, ...shut, "-e", START, String(limits.memory)], {
      env: own as NodeJS.ProcessEnv,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    const answer: Buffer[] = [];
    let size = 0;
    let trouble = "";
    let ended: "time" | "memory" | undefined;
    const end = (limit: "time" | "memory") => {
      ended ??= limit;
      child.kill("SIGKILL");
    };
    child.stdout.on("data", (part: Buffer) => {
      size += part.length;
      if (size > MOST_ANSWER) end("memory");
      else answer.push(part);
    });
    child.stderr.on("data", (part: Buffer) => (trouble = (trouble + part).slice(0, 4_000)));
    // One that ended early has stopped listening; how it ended says why.
    child.stdin.on("error", () => undefined);
    const [program, asked] = [Buffer.from(code), Buffer.from(JSON.stringify(about))];
    const lengths = Buffer.alloc(8);
    lengths.writeUInt32LE(program.length, 0);
    lengths.writeUInt32LE(asked.length, 4);
    child.stdin.write(Buffer.concat([lengths, program, asked]));
    child.stdin.end(bytes);
    const timer = setTimeout(() => end("time"), limits.within);
    const status = await new Promise<number | null>((resolve, reject) => child.once("error", reject).once("close", resolve)).finally(() => clearTimeout(timer));
    if (ended) throw new ApartEnded(ended);
    if (status === 0) return Buffer.concat(answer);
    const said = /^SAID:([\s\S]*)/.exec(trouble)?.[1];
    if (said !== undefined) throw new ApartFailed(said);
    // Ended by itself without a word: by the watch, by Node at its heap's end, or by the system for its size.
    throw new ApartEnded("memory");
  });
}
