import "server-only";

import { build } from "esbuild";
import { Worker } from "worker_threads";
import { packageFolder } from "@/lib/package-folder";
import type { BuildIssue, BuildTools } from "./build-tools";
import { checkCode, type CodeCheck } from "./check";
import type { CodeContent } from "./model";
import { buildProgram } from "./program-build";
import { CHECKER, CHECKER_SETUP } from "./type-checker";

/*
 * Building someone's code on the server, the last resort: a browser does it
 * (build-on-device.ts), and here only what no device of the person can take
 * (a run nobody watches, ChatGPT and Claude). esbuild reads the project it is
 * given and nothing else (sealed-build.ts). One build at a time, each only for
 * so long.
 *
 * Types are read in a thread of their own. A few lines of them can keep a
 * checker busy for minutes and nothing inside it can be told to stop, so the
 * thread is ended when it takes too long. It is given no environment and
 * opens no file but TypeScript's own program. What runs in it is TypeScript
 * and type-checker.ts, never the code being checked.
 */

const CHECK_MS = 10_000;
const BUILD_MS = 20_000;

const THREAD = `
const { parentPort, workerData } = require("worker_threads");
const { gunzipSync } = require("zlib");
const make = new Function("ts", "types", "setup", workerData.checker);
const check = make(require(workerData.typescript), JSON.parse(gunzipSync(Buffer.from(workerData.types, "base64")).toString("utf8")), workerData.setup);
parentPort.on("message", (files) => {
  let issues = [];
  try { issues = check(files); } catch { /* A checker that gives up has nothing to say. */ }
  parentPort.postMessage(issues);
});
`;

/** Kept between checks with TypeScript loaded; it holds nothing of the code it checked. */
let kept: Worker | null = null;
/** One check at a time, so a rush of them takes one processor and not all. */
let before: Promise<unknown> = Promise.resolve();

async function thread() {
  if (kept) return kept;
  const { default: types } = await import("./libraries/types.generated");
  const worker = new Worker(THREAD, {
    eval: true,
    env: {},
    // Types that grow without end end this thread, not the server.
    resourceLimits: { maxOldGenerationSizeMb: 768 },
    workerData: { typescript: packageFolder("typescript", "lib", "typescript.js"), types, checker: CHECKER, setup: CHECKER_SETUP },
  });
  const gone = () => {
    if (kept === worker) kept = null;
  };
  worker.on("exit", gone);
  worker.on("error", gone);
  worker.unref();
  kept = worker;
  return worker;
}

/** What the types show is wrong; nothing when that can't be told in time. */
function checkTypes(files: readonly { path: string; source: string }[]): Promise<BuildIssue[]> {
  const until = Date.now() + CHECK_MS;
  const mine = before.then(
    async () => {
      const worker = await thread();
      return new Promise<BuildIssue[]>((resolve) => {
        const left = until - Date.now();
        if (left <= 0) return resolve([]);
        const finish = (issues: BuildIssue[], end: boolean) => {
          clearTimeout(timer);
          worker.off("message", onMessage);
          worker.off("exit", onExit);
          if (end) {
            if (kept === worker) kept = null;
            void worker.terminate();
          }
          resolve(issues);
        };
        const onMessage = (issues: BuildIssue[]) => finish(issues, false);
        const onExit = () => finish([], false);
        const timer = setTimeout(() => finish([], true), left);
        worker.on("message", onMessage);
        worker.on("exit", onExit);
        worker.postMessage(files);
      });
    },
  );
  before = mine.catch(() => undefined);
  return mine;
}

export const SERVER_TOOLS: BuildTools = { build: (options) => build(options), checkTypes };

/** One at a time and each for so long: a rush of builds takes one processor and not all. */
let last: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const mine = last.then(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("BUILD_TIMEOUT: The build took too long and was given up.")), BUILD_MS);
    });
    return Promise.race([work(), late]).finally(() => clearTimeout(timer));
  });
  last = mine.catch(() => undefined);
  return mine;
}

export const checkCodeHere = (content: unknown): Promise<CodeCheck | null> => inTurn(() => checkCode(content, SERVER_TOOLS));
export const buildProgramHere = (content: CodeContent) => inTurn(() => buildProgram(content, SERVER_TOOLS));
