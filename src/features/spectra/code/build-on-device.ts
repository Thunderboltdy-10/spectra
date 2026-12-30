"use client";

import type { BuildIssue } from "./build-tools";
import { bundlerFile } from "./bundler-file";
import type { CodeCheck } from "./check";
import type { CodeContent, CodeFile } from "./model";
import type { ProgramResult } from "./program-build";

/*
 * Building a code artifact in the browser (docs/ai/HARNESS.md, "Where
 * code is built"): the editor, every preview, publishing, and what a run asks
 * an open page to check. One worker builds and one reads types; both end when
 * nothing was asked of them for a while, or when they take too long.
 */

type Source = Pick<CodeContent, "entryFileId" | "files"> & { runtime: "browser" | "react" };
type Program = Pick<CodeContent, "entryFileId" | "files" | "runtime">;
type Sources = { path: string; source: string }[];

export type ToBuilder =
  | { bundler: string }
  | { types: number; issues: BuildIssue[] }
  | ({ id: number; do: "build"; check: boolean } & Source)
  | { id: number; do: "check"; content: unknown }
  | { id: number; do: "publish"; content: Program };
export type FromBuilder = { id: number; made: unknown } | { id: number; error: string } | { types: number; files: Sources };

export type DeviceBuild =
  | { ok: true; files?: CodeFile[]; js?: string; css?: string; sourceBytes: number; outputBytes: number; warnings: BuildIssue[] }
  | { ok: false; errors: BuildIssue[]; warnings: BuildIssue[] };

/** The first one also brings the builder in. */
const BUILD_MS = 45_000;
const TYPES_MS = 10_000;
const IDLE_MS = 90_000;
const KEPT_BUILDS = 6;
const SLOW = "The build took too long and was stopped.";

/** One worker at its work, started when it is needed. */
function place(make: () => Worker, hear: (worker: Worker, message: unknown) => void, onEnd: (why: string) => void) {
  let worker: Worker | null = null;
  let idle: ReturnType<typeof setTimeout> | undefined;
  const end = (why = "") => {
    clearTimeout(idle);
    worker?.terminate();
    worker = null;
    onEnd(why);
  };
  return {
    end,
    send(message: unknown, first?: unknown) {
      clearTimeout(idle);
      if (!worker) {
        const made = make();
        made.onmessage = ({ data }) => worker === made && hear(made, data);
        made.onerror = () => worker === made && end("The builder couldn't load. Check your connection, then try again.");
        worker = made;
        if (first) made.postMessage(first);
      }
      worker.postMessage(message);
    },
    rest() {
      clearTimeout(idle);
      idle = setTimeout(end, IDLE_MS);
    },
  };
}

let typesAsked: { resolve: (issues: BuildIssue[]) => void; late: ReturnType<typeof setTimeout> } | null = null;
let typesBefore: Promise<unknown> = Promise.resolve();
const typesPlace = place(
  () => new Worker(new URL("./types.worker.ts", import.meta.url), { type: "module", name: "spectra-code-types" }),
  (_worker, issues) => settleTypes(issues as BuildIssue[]),
  () => settleTypes([]),
);
function settleTypes(issues: BuildIssue[]) {
  if (!typesAsked) return;
  clearTimeout(typesAsked.late);
  typesAsked.resolve(issues);
  typesAsked = null;
}
/** What the types show is wrong; nothing when that can't be told in time. */
function checkTypes(files: Sources) {
  const mine = typesBefore.then(() => new Promise<BuildIssue[]>((resolve) => {
    typesAsked = { resolve, late: setTimeout(() => typesPlace.end(), TYPES_MS) };
    typesPlace.send(files);
  }).finally(() => typesPlace.rest()));
  typesBefore = mine;
  return mine;
}

let nextId = 1;
const asked = new Map<number, { resolve: (made: unknown) => void; reject: (error: Error) => void; late: ReturnType<typeof setTimeout> }>();
const builder = place(
  () => new Worker(new URL("./build.worker.ts", import.meta.url), { type: "module", name: "spectra-code-build" }),
  (worker, data) => {
    const message = data as FromBuilder;
    if ("types" in message) return void checkTypes(message.files).then((issues) => worker.postMessage({ types: message.types, issues } satisfies ToBuilder));
    const one = asked.get(message.id);
    if (!one) return;
    asked.delete(message.id);
    clearTimeout(one.late);
    if ("error" in message) one.reject(new Error(message.error.replace(/^[A-Z_]+: /, "")));
    else one.resolve(message.made);
    if (!asked.size) builder.rest();
  },
  (why) => {
    for (const one of asked.values()) {
      clearTimeout(one.late);
      one.reject(new Error(why || SLOW));
    }
    asked.clear();
  },
);

type Ask = { do: "build"; check: boolean } & Source | { do: "check"; content: unknown } | { do: "publish"; content: Program };
function ask<T>(what: Ask, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  const id = nextId++;
  const made = new Promise<T>((resolve, reject) => {
    // A build is one long step: the only way to stop it is to end the worker.
    asked.set(id, { resolve: resolve as (made: unknown) => void, reject, late: setTimeout(() => builder.end(SLOW), BUILD_MS) });
    builder.send({ id, ...what }, { bundler: bundlerFile() } satisfies ToBuilder);
  });
  if (!signal) return made;
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener("abort", stop, { once: true });
    made.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

/** The last few builds, so what was just shown is shown again at once. */
const kept = new Map<string, DeviceBuild>();

/** Told what to say instead of building: the story on the landing page brings its own programs. */
let told: ((source: Source) => DeviceBuild | null) | null = null;
export const answerBuildsWith = (answer: typeof told) => {
  told = answer;
  return () => {
    if (told === answer) told = null;
  };
};

export async function buildCode(source: Source, options: { check?: boolean; signal?: AbortSignal } = {}): Promise<DeviceBuild> {
  const story = told?.(source);
  if (story) return story;
  const { runtime, entryFileId } = source;
  const check = options.check ?? false;
  const files = source.files.map(({ id, path, language, source: text }) => ({ id, path, language, source: text }));
  const key = JSON.stringify([runtime, entryFileId, check, files]);
  const before = kept.get(key);
  if (before) return before;
  const made = await ask<DeviceBuild>({ do: "build", runtime, entryFileId, files, check }, options.signal);
  if (made.ok) {
    if (kept.size >= KEPT_BUILDS) kept.delete(kept.keys().next().value!);
    kept.set(key, made);
  }
  return made;
}

export const checkCodeOnDevice = (content: unknown, signal?: AbortSignal) => ask<CodeCheck | null>({ do: "check", content }, signal);
export const buildProgramOnDevice = ({ runtime, entryFileId, files }: Program, signal?: AbortSignal) => ask<ProgramResult>({ do: "publish", content: { runtime, entryFileId, files } }, signal);

/** The files a code artifact's page runs from: its own for a plain page, the bundle for a built one. */
export async function buildCodePreview(content: Pick<CodeContent, "runtime" | "entryFileId" | "files">, signal?: AbortSignal): Promise<CodeFile[]> {
  if (content.runtime !== "browser" && content.runtime !== "react") throw new Error("This code has no page to show.");
  const built = await buildCode({ ...content, runtime: content.runtime }, { signal });
  if (!built.ok) throw new Error(built.errors[0]?.message ?? "This couldn't be built.");
  return pageFiles(built);
}

/** A finished build as the files its frame is given. */
export const pageFiles = (built: Extract<DeviceBuild, { ok: true }>): CodeFile[] =>
  built.files ?? [
    { id: "spectra-live-root", path: "index.html", language: "html", source: '<main id="root"></main>' },
    { id: "spectra-live-css", path: "spectra-build.css", language: "css", source: built.css ?? "" },
    { id: "spectra-live-js", path: "spectra-build.js", language: "javascript", source: built.js ?? "" },
  ];
