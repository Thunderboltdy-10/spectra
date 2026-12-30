import { pythonFiles } from "../../code/python-files";

/*
 * Python's own files and packages, brought by the page: the sealed Python can
 * reach no address, so it is handed the bytes. They come from Spectra's own
 * address (app/api/spectra/runtime/python), are held to the checksums of
 * Pyodide's list, and stay in the browser's cache.
 */

type Listed = { name: string; file_name: string; sha256: string; depends: string[]; imports: string[] };
export type PackageList = Record<string, Listed>;
type Lock = { info: unknown; packages: PackageList };

/** What a package wants beside it for things people do with it, which its own list doesn't say. */
const BESIDE: Array<{ has: string; when: RegExp; adds: string[] }> = [
  { has: "pandas", when: /\.(?:plot|hist|boxplot)\b/, adds: ["matplotlib"] },
  { has: "pandas", when: /\.style\b|to_latex/, adds: ["jinja2"] },
  { has: "pandas", when: /\.(?:xlsx|xlsm|xlsb|xls|ods)\b|read_excel|ExcelFile/i, adds: ["python-calamine"] },
  { has: "pandas", when: /read_html/, adds: ["lxml", "beautifulsoup4"] },
  { has: "sympy", when: /\bplot/, adds: ["matplotlib"] },
  { has: "sympy", when: /lambdify/, adds: ["numpy"] },
];

const base64 = (hex: string) => btoa(String.fromCharCode(...hex.match(/../g)!.map((byte) => parseInt(byte, 16))));

async function bring(name: string, signal: AbortSignal, sha256?: string): Promise<ArrayBuffer> {
  let response: Response;
  try {
    response = await fetch(pythonFiles.address + encodeURIComponent(name), { signal, credentials: "omit", ...(sha256 ? { integrity: `sha256-${base64(sha256)}` } : {}) });
  } catch (error) {
    signal.throwIfAborted();
    throw new Error("Python couldn't be loaded on this device: the connection failed.", { cause: error });
  }
  if (!response.ok) throw new Error("Python couldn't be loaded on this device.");
  return response.arrayBuffer();
}

let list: Promise<Lock> | undefined;
/** Pyodide's list of packages. */
export function packageList(signal: AbortSignal) {
  list ??= bring("pyodide-lock.json", signal).then((bytes) => JSON.parse(new TextDecoder().decode(bytes)) as Lock);
  list.catch(() => (list = undefined));
  return list;
}

export type PythonBase = { loader: ArrayBuffer; module: ArrayBuffer; wasm: ArrayBuffer; library: ArrayBuffer; lock: string; fonts: ArrayBuffer[] };

/** Python itself, and the typeface its graphs are lettered in. */
export async function pythonBase(signal: AbortSignal): Promise<PythonBase> {
  const font = async (weight: number) => {
    const response = await fetch(`/vendor/figtree/figtree-${weight}.ttf`, { signal }).catch(() => null);
    return response?.ok ? response.arrayBuffer() : null;
  };
  const [loader, module, wasm, library, lock, ...fonts] = await Promise.all([
    bring("pyodide.mjs", signal),
    bring("pyodide.asm.mjs", signal),
    bring("pyodide.asm.wasm", signal),
    bring("python_stdlib.zip", signal),
    packageList(signal),
    font(400),
    font(600),
  ]);
  // Without the typeface a graph is still right: Python letters it in its own.
  return { loader, module, wasm, library, lock: JSON.stringify(lock), fonts: fonts.filter((bytes) => bytes !== null) };
}

/** The packages these imports need, with what those need, by their name in the list. */
export function packagesFor(imports: string[], code: string, files: string[], packages: PackageList): string[] {
  const byImport = new Map<string, string>();
  for (const [key, entry] of Object.entries(packages)) for (const name of entry.imports) if (!byImport.has(name)) byImport.set(name, key);
  const wanted = new Set<string>();
  const add = (key: string) => {
    if (wanted.has(key) || !packages[key]) return;
    wanted.add(key);
    packages[key].depends.forEach(add);
  };
  for (const name of imports) add(byImport.get(name) ?? "");
  const said = `${code}\n${files.join("\n")}`;
  for (const { has, when, adds } of BESIDE) if (wanted.has(has) && when.test(said)) adds.forEach(add);
  return [...wanted];
}

export async function bringPackages(names: string[], signal: AbortSignal) {
  const { packages } = await packageList(signal);
  return Promise.all(names.map(async (name) => ({ name, file: packages[name]!.file_name, bytes: await bring(packages[name]!.file_name, signal, packages[name]!.sha256) })));
}
