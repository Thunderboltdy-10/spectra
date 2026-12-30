import versions from "./libraries/versions.generated.json";

/*
 * The libraries any code artifact may import, by name. They come with
 * Spectra (scripts/bundle-code-libraries.mjs), so nothing is declared and
 * nothing is fetched.
 */

export type CodeLibrary = { name: keyof typeof versions; label: string; detail: string; version: string; global: string };

const library = (name: CodeLibrary["name"], label: string, detail: string, global: string): CodeLibrary => ({ name, label, detail, global, version: versions[name] });

/** `global`: the name a page that loads it with a script tag expects. */
export const CODE_LIBRARIES: readonly CodeLibrary[] = [
  library("react", "React", "Components and state", "React"),
  library("react-dom", "React DOM", "Puts React on the page", "ReactDOM"),
  library("recharts", "Recharts", "Charts for React", "Recharts"),
  library("d3", "D3", "Custom data visualisation", "d3"),
  library("three", "Three.js", "3D scenes", "THREE"),
  library("katex", "KaTeX", "Typeset maths", "katex"),
  library("lucide-react", "Lucide", "Icons for React", "lucideReact"),
  library("date-fns", "date-fns", "Dates and times", "dateFns"),
];

const BY_NAME = new Map<string, CodeLibrary>(CODE_LIBRARIES.map((entry) => [entry.name, entry]));

export const codeLibrary = (name: string) => BY_NAME.get(name);

/** The package a specifier is from: "three/addons/x.js" → "three". */
export function packageOf(specifier: string) {
  return specifier.split("/").slice(0, specifier.startsWith("@") ? 2 : 1).join("/");
}

const CDN = /^(?:https?:)?\/\/(?:cdn\.jsdelivr\.net\/npm|unpkg\.com|esm\.sh|esm\.run|cdn\.skypack\.dev|cdnjs\.cloudflare\.com\/ajax\/libs)\/(.+)$/i;
const CDN_NAMES: Record<string, string> = { "three.js": "three", KaTeX: "katex" };

/** What an import names: a library of ours asked for from a CDN is ours all the same. */
export function librarySpecifier(specifier: string) {
  if (/^(?:https?:)?\/\/(?:www\.)?d3js\.org\//i.test(specifier)) return "d3";
  const path = CDN.exec(specifier)?.[1]?.split(/[?#]/, 1)[0];
  if (path === undefined) return specifier.replace(/^three\/examples\/jsm\//, "three/addons/");
  const [first = "", ...rest] = path.split("/");
  const name = first.split("@")[0]!;
  const found = CDN_NAMES[name] ?? name;
  const inside = rest.join("/");
  const addon = /^(?:examples\/jsm|addons)\/(.+)$/.exec(inside)?.[1];
  if (found === "three" && addon) return `three/addons/${addon}`;
  if (found === "react-dom" && /^client\b/.test(inside)) return "react-dom/client";
  return found;
}

/** A stylesheet of a library: what ours need is already there. */
export const isLibraryStylesheet = (specifier: string) => /\.css(?:[?#].*)?$/i.test(specifier);

const IMPORT = /(?:\bimport\s*(?:[\w$*{}\s,]{1,2000}?\sfrom\s*)?|\bexport\s+[\w$*{}\s,]{1,2000}?\sfrom\s*|\bimport\s*\()\s*["']([^"']+)["']/g;

/** The libraries a project's files import. */
export function librariesUsed(files: readonly { path: string; source: string }[]): Set<string> {
  const used = new Set<string>();
  for (const file of files) {
    if (!/\.(?:[cm]?[jt]sx?|html?)$/i.test(file.path)) continue;
    for (const match of file.source.matchAll(IMPORT)) {
      const name = packageOf(librarySpecifier(match[1]!));
      if (BY_NAME.has(name)) used.add(name);
    }
  }
  return used;
}
