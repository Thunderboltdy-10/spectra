import { build, initialize } from "esbuild-wasm";
import type { BuildTools } from "./build-tools";
import type { FromBuilder, ToBuilder } from "./build-on-device";
import { compileBrowserArtifact, BrowserArtifactBuildError } from "./browser-build";
import { checkCode } from "./check";
import { buildProgram } from "./program-build";
import { compileReactArtifact, ReactArtifactBuildError } from "./react-build";

/*
 * Builds and checks code artifacts on this device (build-on-device.ts). It
 * reads the project it is given and nothing else, as on the server. Types are
 * read in a worker of their own, which the page starts and can end.
 */

const page = self as unknown as { postMessage(message: FromBuilder): void; onmessage: ((event: MessageEvent<ToBuilder>) => void) | null };
let bundler = "";
let started: Promise<void> | null = null;
let asked = 0;
const waiting = new Map<number, (issues: Awaited<ReturnType<BuildTools["checkTypes"]>>) => void>();

const tools: BuildTools = {
  // A plain page needs no bundler, so it is only brought in when there is something to bundle.
  build: async (options) => {
    started ??= initialize({ wasmURL: bundler, worker: false });
    await started.catch((error: unknown) => {
      started = null;
      throw new Error(`BUILDER_NOT_LOADED: The builder couldn't load. Check your connection, then try again. (${error instanceof Error ? error.message.slice(0, 120) : "no answer"})`);
    });
    return (build as unknown as BuildTools["build"])(options);
  },
  checkTypes: (files) =>
    new Promise((resolve) => {
      asked += 1;
      waiting.set(asked, resolve);
      page.postMessage({ types: asked, files: [...files] });
    }),
};

async function answer(ask: Extract<ToBuilder, { id: number }>) {
  if (ask.do === "check") return checkCode(ask.content, tools);
  if (ask.do === "publish") return buildProgram(ask.content, tools);
  const { runtime, files, entryFileId, check } = ask;
  try {
    if (runtime === "browser") {
      const { files: built, sourceBytes, outputBytes } = await compileBrowserArtifact(files, entryFileId, tools);
      return { ok: true, files: built, sourceBytes, outputBytes, warnings: [] };
    }
    const { js, css, sourceBytes, outputBytes, warnings } = await compileReactArtifact({ files, entryFileId, check }, tools);
    return { ok: true, js, css, sourceBytes, outputBytes, warnings };
  } catch (error) {
    if (error instanceof ReactArtifactBuildError) return { ok: false, errors: error.issues, warnings: error.warnings };
    if (error instanceof BrowserArtifactBuildError) return { ok: false, errors: error.issues, warnings: [] };
    throw error;
  }
}

page.onmessage = ({ data }) => {
  if ("bundler" in data) bundler = data.bundler;
  else if ("types" in data) {
    waiting.get(data.types)?.(data.issues);
    waiting.delete(data.types);
  } else
    void answer(data).then(
      (made) => page.postMessage({ id: data.id, made }),
      (error: unknown) => page.postMessage({ id: data.id, error: error instanceof Error ? error.message : "The build failed." }),
    );
};
