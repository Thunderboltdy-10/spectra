import type { Plugin } from "esbuild";
import type { BuildTools } from "./build-tools";
import { CODE_LIBRARIES, codeLibrary, isLibraryStylesheet, librarySpecifier, packageOf, type CodeLibrary } from "./libraries";
import { sealedPlugin } from "./sealed-build";

const PACKS: Record<CodeLibrary["name"], () => Promise<{ default: string }>> = {
  react: () => import("./libraries/react.generated"),
  "react-dom": () => import("./libraries/react-dom.generated"),
  recharts: () => import("./libraries/recharts.generated"),
  d3: () => import("./libraries/d3.generated"),
  three: () => import("./libraries/three.generated"),
  katex: () => import("./libraries/katex.generated"),
  "lucide-react": () => import("./libraries/lucide-react.generated"),
  "date-fns": () => import("./libraries/date-fns.generated"),
};

/** A pack as it was written by scripts/bundle-code-libraries.mjs: each module's text by its path. */
export async function unpack(pack: string) {
  const packed = Uint8Array.from(atob(pack), (letter) => letter.charCodeAt(0));
  const text = await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
  return JSON.parse(text) as Record<string, string>;
}

const opened = new Map<string, Promise<Record<string, string>>>();

async function modulesOf(name: CodeLibrary["name"]) {
  let modules = opened.get(name);
  if (!modules) {
    modules = PACKS[name]().then((pack) => unpack(pack.default));
    // One that didn't load (a connection lost) is asked for again next time.
    modules.catch(() => opened.delete(name));
    opened.set(name, modules);
  }
  return modules;
}

async function resolveLibrary(asked: string) {
  const specifier = librarySpecifier(asked);
  const library = codeLibrary(packageOf(specifier));
  if (!library) return null;
  const modules = await modulesOf(library.name);
  // Some leave out a file's ending, or name a part that the whole already has.
  const found = [specifier, `${specifier}.js`].find((path) => path in modules);
  if (found) return found;
  return specifier.startsWith("three/addons/") ? null : library.name;
}

const NAMES = CODE_LIBRARIES.map((library) => library.name).join(", ");

async function unavailable(path: string) {
  if (!/three\/(?:addons|examples)/.test(path)) return `"${path}" cannot be imported here. A file can import the project's own files, @spectra/sdk, and these libraries: ${NAMES}.`;
  const addons = Object.keys(await modulesOf("three")).filter((name) => name !== "three");
  return `"${path}" is not available here. The three.js add-ons that are: ${addons.join(", ")}.`;
}

/** Imports of packages, from the files in `namespace` and between the libraries themselves. */
export function librariesPlugin(namespace: string | null, used = new Set<string>()): Plugin {
  return {
    name: "spectra-libraries",
    setup(api) {
      const resolve = async (path: string) => {
        if (isLibraryStylesheet(path)) return { path: "style", namespace: "spectra-library-style" };
        const found = await resolveLibrary(path);
        if (!found) return { errors: [{ text: await unavailable(path) }] };
        used.add(packageOf(found));
        return { path: found, namespace: "spectra-library", sideEffects: false };
      };
      api.onResolve({ filter: /^[^./@~]|^@[^/]|^\/\//, ...(namespace ? { namespace } : {}) }, (args) => resolve(args.path));
      api.onResolve({ filter: /.*/, namespace: "spectra-library" }, (args) => resolve(args.path));
      api.onLoad({ filter: /.*/, namespace: "spectra-library-style" }, () => ({ contents: "", loader: "js" }));
      api.onLoad({ filter: /.*/, namespace: "spectra-library" }, async (args) => {
        const library = codeLibrary(packageOf(args.path));
        const contents = library ? (await modulesOf(library.name))[args.path] : undefined;
        return contents === undefined ? { errors: [{ text: `${args.path} is not available here.` }] } : { contents, loader: "js" };
      });
    },
  };
}

const globals = new Map<string, Promise<string>>();

/** A library asked for with a script tag: a script that sets the name it is known by. */
export async function libraryGlobal(src: string, tools: Pick<BuildTools, "build">): Promise<string | null> {
  const asked = librarySpecifier(src);
  const library = codeLibrary(packageOf(asked));
  if (!library || asked === src) return null;
  let script = globals.get(library.name);
  if (!script) {
    const whole =
      library.name === "react-dom"
        ? 'import * as base from "react-dom"; import * as client from "react-dom/client"; const whole = { ...base, ...client };'
        : `import * as whole from ${JSON.stringify(library.name)};`;
    script = tools.build({
      stdin: { contents: `${whole}\nglobalThis[${JSON.stringify(library.global)}] = { ...whole };`, loader: "js" },
      bundle: true,
      write: false,
      platform: "browser",
      format: "iife",
      target: ["es2022"],
      minify: true,
      legalComments: "none",
      logLevel: "silent",
      plugins: [librariesPlugin(null), sealedPlugin()],
    }).then((result) => result.outputFiles[0]!.text);
    script.catch(() => globals.delete(library.name));
    globals.set(library.name, script);
  }
  return script;
}
