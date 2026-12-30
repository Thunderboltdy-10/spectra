import type { BuildOptions, BuildResult } from "esbuild";

export type BuildIssue = { message: string; file?: string; line?: number; column?: number; sourceLine?: string };

/**
 * What a build works with. A browser brings esbuild's WebAssembly and a worker
 * (build.worker.ts), the server its own esbuild and a thread
 * (build-server.ts). All the rest is the same code, so the program is too.
 */
export type BuildTools = {
  build: (options: BuildOptions & { write: false }) => Promise<BuildResult<{ write: false }>>;
  /** What the types show is wrong; nothing when that can't be told in time. */
  checkTypes: (files: readonly { path: string; source: string }[]) => Promise<BuildIssue[]>;
};
