import "server-only";

import { createHash } from "crypto";
import { build, type BuildFailure, type Loader, type Plugin } from "esbuild";
import { join, posix, relative, resolve } from "path";
import ts from "typescript";
import { BrowserArtifactBuildError, instrumentJavaScript } from "./browser-build-server";
import { librariesPlugin } from "./libraries-server";
import { CODE_LIBRARIES, codeLibrary } from "./libraries";

export type ReactSourceFile = {
  id?: string;
  path: string;
  language?: string;
  source: string;
};

export type ReactBuildIssue = {
  message: string;
  file?: string;
  line?: number;
  column?: number;
  sourceLine?: string;
};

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
const TYPECHECK_CACHE = new Map<string, ReactBuildIssue[]>();

export function cleanReactSourcePath(value: string) {
  const normalized = posix
    .normalize(value.replaceAll("\\", "/"))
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
          const candidate = rooted !== null
            ? (resolveSource(cleanReactSourcePath(rooted)) ?? cleanReactSourcePath(`src/${rooted}`))
            : args.path.startsWith("/")
            ? cleanReactSourcePath(reference)
            : cleanReactSourcePath(
                posix.join(posix.dirname(args.importer), reference),
              );
          const resolved = resolveSource(candidate);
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
          resolveDir: posix.dirname(file.path),
        };
      });
    },
  };
}

/** What a slip looks like, as against a type not spelled out: names, members, arguments and values that are not there. */
const SLIPS = new Set([2300, 2304, 2305, 2307, 2339, 2349, 2451, 2454, 2551, 2552, 2554, 2555, 2588, 2614, 2724, 2741]);
/* A file written in TypeScript asked for its types to be checked: a value of
   the wrong type is a slip there too. JavaScript's inferred types stay quiet. */
const TYPED_SLIPS = new Set([2322, 2345, 2353, 2367]);
const LIBRARY_TYPES = CODE_LIBRARIES.filter((library) => !library.name.startsWith("react")).flatMap((library) => [library.name, `${library.name}/*`]);

/**
 * Slips the types show. The program runs without them being mended, as
 * any bundler runs it, so they are said rather than stop it.
 */
export function typecheckSource(files: readonly ReactSourceFile[]) {
  if (!files.some((file) => /\.(?:tsx?|jsx?)$/i.test(file.path))) return [];
  const cacheKey = createHash("sha256")
    .update(
      JSON.stringify(
        files.map((file) => [file.path, file.language ?? "", file.source]),
      ),
    )
    .digest("hex");
  const cached = TYPECHECK_CACHE.get(cacheKey);
  if (cached) return cached;
  const virtualRoot = resolve(process.cwd(), ".spectra-code-typecheck");
  const sdkPath = join(virtualRoot, "spectra-sdk.d.ts");
  const virtualFiles = new Map<string, string>();
  const key = (value: string) => resolve(value).toLowerCase();
  for (const file of files) {
    if (!/\.(?:tsx?|jsx?|json)$/i.test(file.path)) continue;
    virtualFiles.set(key(join(virtualRoot, file.path)), file.source);
  }
  virtualFiles.set(
    key(sdkPath),
    `declare module "@spectra/sdk" {
      export const version: string;
      export const tokens: Readonly<Record<string, string>>;
      export function getResource(id: string): unknown;
      export function listResources(): string[];
      export function getAsset(id: string): { id: string; path: string; mediaType: string; url: string } | undefined;
      export function listAssets(): string[];
      export function getParameter(key: string): string | number | boolean | undefined;
      export function listParameters(): string[];
      export function emit(name: string, detail?: unknown): void;
      export function onHostChange(listener: (message: unknown) => void): () => void;
    }
    declare module "*.css";
    declare module "*.txt" { const text: string; export default text; }
    ${[...LIBRARY_TYPES, "react-dom/*", "http*"].map((name) => `declare module ${JSON.stringify(name)};`).join("\n    ")}
    declare const SpectraEmbed: any;`,
  );
  const options: ts.CompilerOptions = {
    allowJs: true,
    allowSyntheticDefaultImports: true,
    checkJs: true,
    esModuleInterop: true,
    forceConsistentCasingInFileNames: true,
    isolatedModules: true,
    jsx: ts.JsxEmit.ReactJSX,
    lib: ["lib.es2022.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    noEmit: true,
    resolveJsonModule: true,
    skipLibCheck: true,
    strict: false,
    strictBindCallApply: true,
    noImplicitAny: false,
    types: [],
    target: ts.ScriptTarget.ES2022,
  };
  const baseHost = ts.createCompilerHost(options, true);
  const host: ts.CompilerHost = {
    ...baseHost,
    getCurrentDirectory: () => virtualRoot,
    fileExists: (fileName) =>
      virtualFiles.has(key(fileName)) || baseHost.fileExists(fileName),
    readFile: (fileName) =>
      virtualFiles.get(key(fileName)) ?? baseHost.readFile(fileName),
    getSourceFile: (fileName, languageVersion, onError, shouldCreateNew) => {
      const source = virtualFiles.get(key(fileName));
      return source !== undefined
        ? ts.createSourceFile(fileName, source, languageVersion, true)
        : baseHost.getSourceFile(
            fileName,
            languageVersion,
            onError,
            shouldCreateNew,
          );
    },
  };
  const roots = [
    ...files
      .filter((file) => /\.(?:tsx?|jsx?)$/i.test(file.path))
      .map((file) => join(virtualRoot, file.path)),
    sdkPath,
  ];
  const program = ts.createProgram({ rootNames: roots, options, host });
  const diagnostics = ts.getPreEmitDiagnostics(program);
  const payload = (diagnostic: ts.Diagnostic): ReactBuildIssue => {
    const message = ts
      .flattenDiagnosticMessageText(diagnostic.messageText, "\n")
      .slice(0, 1_600);
    if (!diagnostic.file || diagnostic.start === undefined) return { message };
    const position = diagnostic.file.getLineAndCharacterOfPosition(
      diagnostic.start,
    );
    const file = relative(virtualRoot, diagnostic.file.fileName).replaceAll(
      "\\",
      "/",
    );
    const sourceLine = diagnostic.file.text.split(/\r?\n/)[position.line];
    return {
      message,
      ...(file && !file.startsWith("..") ? { file } : {}),
      line: position.line + 1,
      column: position.character,
      ...(sourceLine ? { sourceLine: sourceLine.slice(0, 500) } : {}),
    };
  };
  // Without its own library files the checker knows nothing: it has nothing to say.
  const blind = diagnostics.some((diagnostic) => diagnostic.code === 2318 || diagnostic.code === 6053);
  const result = blind
    ? []
    : diagnostics
        .filter(
          (diagnostic) =>
            diagnostic.category === ts.DiagnosticCategory.Error &&
            diagnostic.file &&
            virtualFiles.has(key(diagnostic.file.fileName)) &&
            (SLIPS.has(diagnostic.code) || (TYPED_SLIPS.has(diagnostic.code) && /\.tsx?$/i.test(diagnostic.file.fileName))),
        )
        .map(payload);
  if (TYPECHECK_CACHE.size >= 80)
    TYPECHECK_CACHE.delete(TYPECHECK_CACHE.keys().next().value!);
  TYPECHECK_CACHE.set(cacheKey, result);
  return result;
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
}): Promise<ReactArtifactBuild> {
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
    (total, file) => total + Buffer.byteLength(file.source, "utf8"),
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
  const typeWarnings = check ? typecheckSource(files) : [];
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
    result = await build({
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
      plugins: [sourcePlugin(guardedFiles), librariesPlugin("spectra-source", used)],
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
    Buffer.byteLength(js, "utf8") + Buffer.byteLength(css, "utf8");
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
