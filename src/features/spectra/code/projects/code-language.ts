import type { Extension } from "@codemirror/state";
import type { StreamParser } from "@codemirror/language";

/* One language is fetched when a file in it opens, and no other. */

type Load = () => Promise<Extension>;
type Mode = Promise<StreamParser<unknown>>;
const older = (load: () => Mode): Load => async () => {
  const [{ StreamLanguage }, mode] = await Promise.all([import("@codemirror/language"), load()]);
  return StreamLanguage.define(mode);
};
const clike = (kind: "c" | "cpp" | "java" | "csharp" | "kotlin" | "scala" | "dart") => older(() => import("@codemirror/legacy-modes/mode/clike").then((mode) => mode[kind] as StreamParser<unknown>));
const script = (options: { jsx?: boolean; typescript?: boolean }): Load => () => import("@codemirror/lang-javascript").then(({ javascript }) => javascript(options));
const xml = older(() => import("@codemirror/legacy-modes/mode/xml").then((mode) => mode.xml as StreamParser<unknown>));
const shell = older(() => import("@codemirror/legacy-modes/mode/shell").then((mode) => mode.shell as StreamParser<unknown>));
const css: Load = () => import("@codemirror/lang-css").then((mode) => mode.css());
const html: Load = () => import("@codemirror/lang-html").then((mode) => mode.html());
const ini = older(() => import("@codemirror/legacy-modes/mode/properties").then((mode) => mode.properties as StreamParser<unknown>));

const LANGUAGES: ReadonlyArray<[endings: string, load: Load]> = [
  ["js mjs cjs jsx", script({ jsx: true })],
  ["ts mts cts", script({ typescript: true })],
  ["tsx", script({ jsx: true, typescript: true })],
  ["json jsonc webmanifest", () => import("@codemirror/lang-json").then((mode) => mode.json())],
  ["html htm vue svelte astro", html],
  ["css scss less", css],
  ["md mdx markdown", () => import("@codemirror/lang-markdown").then((mode) => mode.markdown())],
  ["py pyi pyw", () => import("@codemirror/lang-python").then((mode) => mode.python())],
  ["xml svg plist csproj xaml", xml],
  ["sh bash zsh env", shell],
  ["ini cfg conf properties editorconfig", ini],
  ["c h", clike("c")],
  ["cpp cc cxx hpp hh ino", clike("cpp")],
  ["java", clike("java")],
  ["cs", clike("csharp")],
  ["kt kts gradle", clike("kotlin")],
  ["scala", clike("scala")],
  ["dart", clike("dart")],
  ["rs", older(() => import("@codemirror/legacy-modes/mode/rust").then((mode) => mode.rust as StreamParser<unknown>))],
  ["go", older(() => import("@codemirror/legacy-modes/mode/go").then((mode) => mode.go as StreamParser<unknown>))],
  ["rb rake gemspec", older(() => import("@codemirror/legacy-modes/mode/ruby").then((mode) => mode.ruby as StreamParser<unknown>))],
  ["swift", older(() => import("@codemirror/legacy-modes/mode/swift").then((mode) => mode.swift as StreamParser<unknown>))],
  ["lua", older(() => import("@codemirror/legacy-modes/mode/lua").then((mode) => mode.lua as StreamParser<unknown>))],
  ["r", older(() => import("@codemirror/legacy-modes/mode/r").then((mode) => mode.r as StreamParser<unknown>))],
  ["hs", older(() => import("@codemirror/legacy-modes/mode/haskell").then((mode) => mode.haskell as StreamParser<unknown>))],
  ["sql", older(() => import("@codemirror/legacy-modes/mode/sql").then((mode) => mode.standardSQL as StreamParser<unknown>))],
  ["yaml yml", older(() => import("@codemirror/legacy-modes/mode/yaml").then((mode) => mode.yaml as StreamParser<unknown>))],
  ["toml", older(() => import("@codemirror/legacy-modes/mode/toml").then((mode) => mode.toml as StreamParser<unknown>))],
  ["ps1 psm1 psd1", older(() => import("@codemirror/legacy-modes/mode/powershell").then((mode) => mode.powerShell as StreamParser<unknown>))],
  ["tex sty cls", older(() => import("@codemirror/legacy-modes/mode/stex").then((mode) => mode.stex as StreamParser<unknown>))],
  ["diff patch", older(() => import("@codemirror/legacy-modes/mode/diff").then((mode) => mode.diff as StreamParser<unknown>))],
];
const NAMES = new Map<string, Load>([
  ["dockerfile", older(() => import("@codemirror/legacy-modes/mode/dockerfile").then((mode) => mode.dockerFile as StreamParser<unknown>))],
  ["cmakelists.txt", older(() => import("@codemirror/legacy-modes/mode/cmake").then((mode) => mode.cmake as StreamParser<unknown>))],
  ["cargo.lock", older(() => import("@codemirror/legacy-modes/mode/toml").then((mode) => mode.toml as StreamParser<unknown>))],
  ["makefile", shell],
  [".gitconfig", ini],
]);

export function languageOf(path: string): Load | undefined {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  const ending = name.slice(name.lastIndexOf(".") + 1);
  return NAMES.get(name) ?? (name.startsWith(".env") ? shell : LANGUAGES.find(([endings]) => endings.split(" ").includes(ending))?.[1]);
}
