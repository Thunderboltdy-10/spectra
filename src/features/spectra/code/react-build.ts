import type { BuildFailure, Loader, Plugin } from "esbuild";
import { BrowserArtifactBuildError, instrumentJavaScript } from "./browser-build";
import type { BuildIssue, BuildTools } from "./build-tools";
import { librariesPlugin } from "./library-packs";
import { codeLibrary } from "./libraries";
import { sealedPlugin } from "./sealed-build";
import { bytesOf, folderOf, joinPath, normalizePath } from "./source-paths";

export type ReactSourceFile = {
  id?: string;
  path: string;
  language?: string;
  source: string;
};

export type ReactBuildIssue = BuildIssue;

export type ReactArtifactBuild = {
  js: string;
  css: string;
  sourceBytes: number;
  outputBytes: number;
  lockedDependencies: Record<string, string>;
  warnings: ReactBuildIssue[];
};

export class ReactArtifactBuildError extends Error {
  readonly issues: ReactBuildIssue[];
  readonly warnings: ReactBuildIssue[];

  constructor(issues: ReactBuildIssue[], warnings: ReactBuildIssue[] = []) {
    super(issues[0]?.message || "The React source could not be bundled.");
    this.name = "ReactArtifactBuildError";
    this.issues = issues;
    this.warnings = warnings;
  }
}

export const REACT_MAX_SOURCE_BYTES = 900_000;
export const REACT_MAX_OUTPUT_BYTES = 2_500_000;
export const REACT_MAX_FILES = 300;

export function cleanReactSourcePath(value: string) {
  const normalized = normalizePath(value.replaceAll("\\", "/"))
    .replace(/^\/+/, "");
  if (
    !normalized ||
    normalized === "." ||
    normalized.startsWith("../") ||
    normalized.includes("/../")
  ) {
    throw new Error(
      "INVALID_SOURCE_PATH: Source paths must remain inside the artifact.",
    );
  }
  return normalized;
}

function loaderFor(path: string): Loader {
  if (/\.tsx$/i.test(path)) return "tsx";
  if (/\.ts$/i.test(path)) return "ts";
  if (/\.jsx$/i.test(path)) return "jsx";
  if (/\.css$/i.test(path)) return "css";
  if (/\.json$/i.test(path)) return "json";
  if (/\.txt$/i.test(path)) return "text";
  return "js";
}

function sourceReference(value: string) {
  return value.split(/[?#]/, 1)[0] ?? "";
}

function sourcePlugin(files: readonly ReactSourceFile[]): Plugin {
  const byPath = new Map(
    files.map((file) => [cleanReactSourcePath(file.path), file]),
  );
  const resolveSource = (candidate: string) => {
    const options = [
      candidate,
      `${candidate}.tsx`,
      `${candidate}.ts`,
      `${candidate}.jsx`,
      `${candidate}.js`,
      `${candidate}.json`,
      `${candidate}.css`,
      `${candidate}/index.tsx`,
      `${candidate}/index.ts`,
      `${candidate}/index.jsx`,
      `${candidate}/index.js`,
    ];
    return options.find((path) => byPath.has(path));
  };
  return {
    name: "spectra-artifact-source",
    setup(api) {
      api.onResolve({ filter: /^@spectra\/sdk$/ }, () => ({
        path: "@spectra/sdk",
        namespace: "spectra-sdk",
      }));
      api.onLoad({ filter: /.*/, namespace: "spectra-sdk" }, () => ({
        loader: "js",
        contents: `
          const bridge = window.SpectraEmbed;
          export const version = bridge?.version ?? "1.2";
          export const tokens = bridge?.tokens ?? Object.freeze({});
          export const getResource = (id) => bridge?.getResource(id);
          export const listResources = () => bridge?.listResources() ?? [];
          export const getAsset = (id) => bridge?.getAsset(id);
          export const listAssets = () => bridge?.listAssets() ?? [];
          export const getParameter = (key) => bridge?.getParameter(key);
          export const listParameters = () => bridge?.listParameters() ?? [];
          export const emit = (name, detail) => bridge?.emit(name, detail);
          export const onHostChange = (listener) => bridge?.onHostChange(listener) ?? (() => {});
        `,
      }));
      api.onResolve({ filter: /.*/ }, (args) => {
        if (args.kind !== "entry-point") return null;
        const direct = resolveSource(cleanReactSourcePath(args.path));
        return direct ? { path: direct, namespace: "spectra-source" } : null;
      });
      api.onResolve(
        { filter: /^(?:\.|\/[^/]|@\/|~\/)/, namespace: "spectra-source" },
        (args) => {
          const reference = sourceReference(args.path);
          const rooted = /^[@~]\//.test(reference) ? reference.slice(2) : null;
          const candidates = rooted !== null
            ? [rooted, `src/${rooted}`]
            : [args.path.startsWith("/") ? reference : joinPath(folderOf(args.importer), reference)];
          let resolved: string | undefined;
          try {
            for (const candidate of candidates) resolved ??= resolveSource(cleanReactSourcePath(candidate));
          } catch {
            // A thrown refusal would come back with our own paths in its trace.
            resolved = undefined;
          }
          return resolved
            ? { path: resolved, namespace: "spectra-source" }
            : {
                errors: [
                  {
                    text: `Local module not found: ${args.path} (from ${args.importer})`,
                  },
                ],
              };
        },
      );
      api.onLoad({ filter: /.*/, namespace: "spectra-source" }, (args) => {
        const file = byPath.get(args.path);
        if (!file)
          return { errors: [{ text: `Source file not found: ${args.path}` }] };
        return {
          contents: file.source,
          loader: loaderFor(file.path),
        };
      });
    },
  };
}

/**
 * Slips the types show. The program runs without them being mended, as
 * any bundler runs it, so they are said rather than stop it.
 */
export async function typecheckSource(files: readonly ReactSourceFile[], tools: BuildTools): Promise<ReactBuildIssue[]> {
  if (!files.some((file) => /\.(?:tsx?|jsx?)$/i.test(file.path))) return [];
  return tools.checkTypes(files.map((file) => ({ path: cleanReactSourcePath(file.path), source: file.source })));
}

function issuePayload(issue: {
  text: string;
  location?: {
    file?: string;
    line?: number;
    column?: number;
    lineText?: string;
  } | null;
}): ReactBuildIssue {
  return {
    message: issue.text.slice(0, 1_600),
    ...(issue.location?.file ? { file: issue.location.file } : {}),
    ...(issue.location?.line ? { line: issue.location.line } : {}),
    ...(typeof issue.location?.column === "number"
      ? { column: issue.location.column }
      : {}),
    ...(issue.location?.lineText
      ? { sourceLine: issue.location.lineText.slice(0, 500) }
      : {}),
  };
}

const MOUNTS = /\b(?:createRoot|hydrateRoot)\s*\(|\bReactDOM\s*\.\s*render\s*\(/;

/** Places the program asks for by id that the preview's page does not have. */
function placeSource(files: readonly ReactSourceFile[]) {
  const ids = new Set<string>();
  for (const file of files) {
    if (!/\.(?:tsx?|jsx?|mjs)$/i.test(file.path) || !MOUNTS.test(file.source)) continue;
    for (const match of file.source.matchAll(/getElementById\(\s*["'`]([\w-]+)["'`]|querySelector\(\s*["'`]#([\w-]+)["'`]/g)) ids.add(match[1] ?? match[2]!);
  }
  return `for (const id of ${JSON.stringify([...ids])}) if (!document.getElementById(id)) { const place = document.createElement("main"); place.id = id; document.body.append(place); }`;
}

/** Starts the program: an entry that only exports its component is put on the page for it. */
function entrySource(entry: ReactSourceFile, files: readonly ReactSourceFile[]) {
  const parts = [`import "./__spectra_place.js";`];
  // Styles nothing imports still belong to the project.
  const styles = files.filter((file) => /\.css$/i.test(file.path));
  if (!files.some((file) => /\.(?:tsx?|jsx?|mjs)$/i.test(file.path) && /["'][^"']+\.css["']/.test(file.source)))
    parts.push(...styles.map((file) => `import ${JSON.stringify(`./${file.path}`)};`));
  if (files.some((file) => MOUNTS.test(file.source)) || !/\bexport\s+default\b|\bas\s+default\b/.test(entry.source)) parts.push(`import ${JSON.stringify(`./${entry.path}`)};`);
  else
    parts.push(
      `import { createElement } from "react"; import { createRoot } from "react-dom/client"; import Entry from ${JSON.stringify(`./${entry.path}`)};`,
      `createRoot(document.getElementById("root") ?? document.body.appendChild(document.createElement("main"))).render(createElement(Entry));`,
    );
  return parts.join("\n");
}

export async function compileReactArtifact({
  files: inputFiles,
  entryFileId,
  check = true,
}: {
  files: readonly ReactSourceFile[];
  entryFileId?: unknown;
  /** Also says what the types show is wrong; slower. */
  check?: boolean;
}, tools: BuildTools): Promise<ReactArtifactBuild> {
  if (inputFiles.length < 1 || inputFiles.length > REACT_MAX_FILES) {
    throw new Error("INVALID_FILES: Provide between 1 and 300 source files.");
  }
  const files = inputFiles.map((file) => ({
    ...(file.id ? { id: file.id } : {}),
    path: cleanReactSourcePath(file.path),
    ...(file.language ? { language: file.language } : {}),
    source: file.source,
  }));
  const uniquePaths = new Set(files.map((file) => file.path.toLowerCase()));
  if (uniquePaths.size !== files.length) {
    throw new Error(
      "DUPLICATE_SOURCE_PATH: React source paths must be unique.",
    );
  }
  const sourceBytes = files.reduce(
    (total, file) => total + bytesOf(file.source),
    0,
  );
  if (sourceBytes > REACT_MAX_SOURCE_BYTES) {
    throw new Error(
      "SOURCE_LIMIT: React preview source exceeds the 900 KB build limit.",
    );
  }
  const entry =
    files.find((file) => file.id === entryFileId) ??
    files.find((file) =>
      /^(?:src\/)?(?:main|index|app)\.(?:tsx|jsx|ts|js)$/i.test(file.path),
    );
  if (!entry) {
    throw new Error(
      "ENTRY_FILE_REQUIRED: Choose a JavaScript, TypeScript, JSX, or TSX entry file.",
    );
  }
  const typeWarnings = check ? await typecheckSource(files, tools) : [];
  let guardedFiles: ReactSourceFile[];
  try {
    guardedFiles = files.map((file) =>
      /\.(?:tsx?|jsx?|mjs)$/i.test(file.path)
        ? { ...file, source: instrumentJavaScript(file.source, file.path) }
        : file,
    );
  } catch (error) {
    if (error instanceof BrowserArtifactBuildError) throw new ReactArtifactBuildError(error.issues, typeWarnings);
    throw error;
  }
  const entryPath = "__spectra_entry.js";
  guardedFiles.push({ path: "__spectra_place.js", source: placeSource(files) }, { path: entryPath, source: entrySource(entry, files) });
  const used = new Set<string>();
  let result;
  try {
    result = await tools.build({
      entryPoints: [entryPath],
      bundle: true,
      write: false,
      platform: "browser",
      format: "iife",
      target: ["es2022"],
      jsx: "automatic",
      legalComments: "none",
      treeShaking: true,
      minifyWhitespace: true,
      minifySyntax: true,
      outdir: "spectra-build",
      plugins: [sourcePlugin(guardedFiles), librariesPlugin("spectra-source", used), sealedPlugin()],
      define: { "process.env.NODE_ENV": '"production"' },
      logLevel: "silent",
    });
  } catch (error) {
    if (!Array.isArray((error as Partial<BuildFailure>).errors)) throw error;
    const failure = error as Partial<BuildFailure>;
    throw new ReactArtifactBuildError(
      Array.isArray(failure.errors)
        ? failure.errors.map(issuePayload)
        : [{ message: "The React source could not be bundled." }],
      Array.isArray(failure.warnings) ? failure.warnings.map(issuePayload) : [],
    );
  }
  const js =
    result.outputFiles.find((file) => file.path.endsWith(".js"))?.text ?? "";
  const css =
    result.outputFiles.find((file) => file.path.endsWith(".css"))?.text ?? "";
  const outputBytes =
    bytesOf(js) + bytesOf(css);
  if (!js) {
    throw new Error(
      "BUILD_OUTPUT_MISSING: The React build did not produce browser JavaScript.",
    );
  }
  if (outputBytes > REACT_MAX_OUTPUT_BYTES) {
    throw new Error(
      "BUILD_OUTPUT_LIMIT: The browser bundle exceeds Spectra's 2.5 MB preview limit.",
    );
  }
  return {
    js,
    css,
    sourceBytes,
    outputBytes,
    lockedDependencies: Object.fromEntries([...used].sort().map((name) => [name, codeLibrary(name)!.version])),
    warnings: [...typeWarnings, ...result.warnings.map(issuePayload)],
  };
}
