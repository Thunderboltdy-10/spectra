/*
 * TypeScript over someone's code, the same in a browser's worker
 * (types.worker.ts) as in the server's thread (build-server.ts). The type
 * files it knows come packed with Spectra (scripts/bundle-code-libraries.mjs):
 * it opens no disk and no address, and whatever it isn't given isn't there.
 *
 * It is text because the server's thread is started from text; it is never
 * mixed with the code being checked.
 */

import { CODE_LIBRARIES } from "./libraries";

/** What a slip looks like, as against a type not spelled out: names, members, arguments and values that are not there. */
const SLIPS = [2300, 2304, 2305, 2307, 2339, 2349, 2451, 2454, 2551, 2552, 2554, 2555, 2588, 2614, 2724, 2741];
/* A file written in TypeScript asked for its types to be checked: a value of
   the wrong type is a slip there too. JavaScript's inferred types stay quiet. */
const TYPED_SLIPS = [2322, 2345, 2353, 2367];
const LIBRARY_TYPES = CODE_LIBRARIES.filter((library) => !library.name.startsWith("react")).flatMap((library) => [library.name, `${library.name}/*`]);

const SDK_TYPES = `declare module "@spectra/sdk" {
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
${[...LIBRARY_TYPES, "react-dom/*", "http*"].map((name) => `declare module ${JSON.stringify(name)};`).join("\n")}
declare const SpectraEmbed: any;`;

/** What the checker is started with, beside TypeScript and the packed type files. */
export const CHECKER_SETUP = { sdkTypes: SDK_TYPES, slips: SLIPS, typedSlips: TYPED_SLIPS };

/** The body of a function of `ts`, `types` (each type file's text by its path) and `setup`. It returns the checker: files in, slips out. */
export const CHECKER = String.raw`
const slips = new Set(setup.slips), typedSlips = new Set(setup.typedSlips);
const root = "/project";
const options = {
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
/** The type files stay read between checks: they are most of the work. */
const read = new Map();
const typeFile = (name, version) => {
  if (!read.has(name)) read.set(name, ts.createSourceFile(name, types[name], version, true));
  return read.get(name);
};
return (files) => {
  const own = new Map([[root + "/spectra-sdk.d.ts", setup.sdkTypes]]);
  for (const file of files) if (/\.(?:tsx?|jsx?|json)$/i.test(file.path)) own.set(root + "/" + file.path, file.source);
  const folders = new Set();
  for (const name of [...own.keys(), ...Object.keys(types)])
    for (let at = name.lastIndexOf("/"); at > 0; at = name.lastIndexOf("/", at - 1)) folders.add(name.slice(0, at));
  const has = (name) => own.has(name) || Object.hasOwn(types, name);
  const host = {
    fileExists: has,
    readFile: (name) => own.get(name) ?? (has(name) ? types[name] : undefined),
    directoryExists: (name) => folders.has(name.replace(/(.)\/$/, "$1")),
    getDirectories: () => [],
    readDirectory: () => [],
    realpath: (name) => name,
    getSourceFile: (name, version) => own.has(name) ? ts.createSourceFile(name, own.get(name), version, true) : has(name) ? typeFile(name, version) : undefined,
    getDefaultLibFileName: () => "/lib/lib.es2022.d.ts",
    getDefaultLibLocation: () => "/lib",
    getCurrentDirectory: () => root,
    getCanonicalFileName: (name) => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    writeFile: () => undefined,
  };
  const rootNames = [...own.keys()].filter((name) => /\.(?:tsx?|jsx?)$/i.test(name));
  const diagnostics = ts.getPreEmitDiagnostics(ts.createProgram({ rootNames, options, host }));
  // Without its own library files the checker knows nothing: it has nothing to say.
  if (diagnostics.some((diagnostic) => diagnostic.code === 2318 || diagnostic.code === 6053)) return [];
  return diagnostics
    .filter((diagnostic) =>
      diagnostic.category === ts.DiagnosticCategory.Error &&
      diagnostic.file &&
      own.has(diagnostic.file.fileName) &&
      (slips.has(diagnostic.code) || (typedSlips.has(diagnostic.code) && /\.tsx?$/i.test(diagnostic.file.fileName))))
    .map((diagnostic) => {
      const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n").slice(0, 1600);
      if (diagnostic.start === undefined) return { message };
      const position = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
      const starts = diagnostic.file.getLineStarts();
      const sourceLine = diagnostic.file.text.slice(starts[position.line], starts[position.line + 1]).replace(/\r?\n$/, "");
      return {
        message,
        file: diagnostic.file.fileName.slice(root.length + 1),
        line: position.line + 1,
        column: position.character,
        ...(sourceLine ? { sourceLine: sourceLine.slice(0, 500) } : {}),
      };
    });
};
`;
