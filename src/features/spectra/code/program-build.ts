import { BrowserArtifactBuildError, compileBrowserArtifact } from "./browser-build";
import type { BuildIssue, BuildTools } from "./build-tools";
import { CODE_LIBRARIES } from "./libraries";
import type { CodeContent, CodeFile } from "./model";
import { cleanReactSourcePath, compileReactArtifact, REACT_MAX_OUTPUT_BYTES, ReactArtifactBuildError } from "./react-build";
import { bytesOf } from "./source-paths";

/*
 * A code artifact built to be published: what a device sends the server, and
 * how the server reads it. The program is the author's own and runs in a
 * sealed frame, so what matters here is its size and its shape, not trust.
 */

export type ProgramBuild = { files: CodeFile[]; /** Names; the versions are the server's own to say. */ libraries: string[]; ms: number };
export type ProgramFailure = { message: string; issues: BuildIssue[]; warnings: BuildIssue[] };
export type ProgramResult = { ok: true; build: ProgramBuild } | ({ ok: false } & ProgramFailure);

const MOST_FILES = 301;

const pageOf = (js: string, css: string): CodeFile[] => [
  { id: "spectra-build-document", path: "index.html", language: "html", source: '<main id="root"></main>', generated: true },
  ...(css ? [{ id: "spectra-build-styles", path: "styles.css", language: "css", source: css, generated: true }] : []),
  { id: "spectra-build-script", path: "bundle.js", language: "javascript", source: js, generated: true },
];

export async function buildProgram(content: Pick<CodeContent, "runtime" | "files" | "entryFileId">, tools: BuildTools): Promise<ProgramResult> {
  const started = performance.now();
  const took = () => Math.max(1, Math.round(performance.now() - started));
  try {
    if (content.runtime === "react") {
      const { js, css, lockedDependencies } = await compileReactArtifact({ files: content.files, entryFileId: content.entryFileId }, tools);
      return { ok: true, build: { files: pageOf(js, css), libraries: Object.keys(lockedDependencies), ms: took() } };
    }
    const { files } = await compileBrowserArtifact(content.files, content.entryFileId, tools);
    return { ok: true, build: { files, libraries: [], ms: took() } };
  } catch (error) {
    if (error instanceof ReactArtifactBuildError || error instanceof BrowserArtifactBuildError)
      return { ok: false, message: error.message, issues: error.issues, warnings: error instanceof ReactArtifactBuildError ? error.warnings : [] };
    throw error;
  }
}

const text = (value: unknown, most: number) => (typeof value === "string" ? value.slice(0, most) : undefined);

/** A build that came from a device, read field by field. Null when it isn't one. */
export function readProgramBuild(value: unknown): ProgramBuild | null {
  const row = value as Partial<ProgramBuild> | null;
  if (!row || typeof row !== "object" || !Array.isArray(row.files) || !row.files.length || row.files.length > MOST_FILES) return null;
  let bytes = 0;
  const files: CodeFile[] = [];
  for (const file of row.files as Array<Partial<CodeFile> | null>) {
    if (typeof file?.path !== "string" || typeof file.source !== "string" || typeof file.id !== "string") return null;
    bytes += bytesOf(file.source);
    if (bytes > REACT_MAX_OUTPUT_BYTES) throw new Error("BUILD_OUTPUT_LIMIT: The built program is over the 2.5 MB limit.");
    files.push({
      id: file.id.slice(0, 200), path: cleanReactSourcePath(file.path.slice(0, 500)), language: text(file.language, 40) ?? "text", source: file.source,
      ...(text(file.mediaType, 120) ? { mediaType: text(file.mediaType, 120) } : {}),
      ...(file.generated === true ? { generated: true } : {}),
    });
  }
  const known = new Set<string>(CODE_LIBRARIES.map(({ name }) => name));
  const libraries = Array.isArray(row.libraries) ? row.libraries.filter((name) => known.has(name)) : [];
  return { files, libraries, ms: typeof row.ms === "number" && row.ms > 0 && row.ms < 600_000 ? Math.round(row.ms) : 0 };
}

/** The versions Spectra's own libraries have, for what a build says it used. */
export const versionsOf = (libraries: readonly string[]) =>
  Object.fromEntries(CODE_LIBRARIES.filter(({ name }) => libraries.includes(name)).map(({ name, version }) => [name, version]).sort());
