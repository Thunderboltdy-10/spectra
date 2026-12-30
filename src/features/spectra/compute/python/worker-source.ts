import { PYTHON_OUTPUT_CHARS } from "../../../../../shared/python";
import { PYTHON_AROUND } from "./look";

/*
 * The worker the program runs in. It is made inside a sealed frame (sealed.ts),
 * so it has no network, no storage and no way to the page; what it needs comes
 * through one port, and what it made goes back through it.
 */

export type ToWorker =
  | { base: import("./packages").PythonBase }
  | { ask: { code: string; files: Array<{ name: string; bytes: ArrayBuffer }> } }
  | { packages: Array<{ name: string; file: string; bytes: ArrayBuffer }> };

export type MadeFile = { name: string; bytes: ArrayBuffer };
export type FromWorker =
  | { ready: true }
  | { imports: string[] }
  | { running: true }
  | { done: { stdout: string; stderr: string; value?: string; error?: string; figures: number; moreFigures: number; left: string[]; drawn: MadeFile[]; files: MadeFile[] } }
  | { failed: string };

export const PYTHON_WORKER = String.raw`
const HERE = "https://python.invalid/";
const MOST = ${PYTHON_OUTPUT_CHARS};
const AROUND = ${JSON.stringify(PYTHON_AROUND)};
self.onmessage = ({ data: port }) => {
  self.onmessage = null;
  const held = new Map();
  const reads = (bytes, type) => new Response(bytes, { headers: { "Content-Type": type } });
  // Python loads its parts by address; the only ones there are were handed in.
  self.fetch = async (address) => {
    const name = decodeURIComponent(new URL(String(address && address.url || address), HERE).pathname.slice(1));
    const bytes = held.get(name);
    if (!bytes) throw new TypeError("There is no internet here.");
    return reads(bytes, name.endsWith(".wasm") ? "application/wasm" : "application/octet-stream");
  };
  const script = (bytes) => URL.createObjectURL(new Blob([bytes], { type: "text/javascript" }));
  let python, around, answer, runs = 0;
  let said = { stdout: "", stderr: "" };
  const keep = (which) => ({ batched: (line) => { if (said[which].length < MOST) said[which] = (said[which] + line + "\n").slice(0, MOST); } });
  const start = async (base) => {
    held.set("pyodide.asm.wasm", base.wasm);
    held.set("python_stdlib.zip", base.library);
    const { loadPyodide } = await import(script(base.loader));
    const createPyodideModule = (await import(script(base.module))).default;
    python = await loadPyodide({ indexURL: HERE, packageBaseUrl: HERE, lockFileContents: base.lock, createPyodideModule, stdout() {}, stderr() {} });
    held.clear();
    python.FS.mkdirTree("/spectra/fonts");
    base.fonts.forEach((bytes, at) => python.FS.writeFile("/spectra/fonts/" + at + ".ttf", new Uint8Array(bytes)));
    around = python.toPy({ __name__: "spectra_around" });
    python.runPython(AROUND, { globals: around });
  };
  const call = (name, ...args) => {
    const work = around.get(name);
    const given = args.map((value) => python.toPy(value));
    try {
      const out = work(...given);
      if (!out || typeof out.toJs !== "function") return out;
      const value = out.toJs();
      out.destroy();
      return value;
    } finally {
      work.destroy();
    }
  };
  const bytesOf = (path) => {
    const bytes = python.FS.readFile(path);
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  };
  const run = async ({ code, files }) => {
    let imports = [];
    // Code that can't be read says so itself when it runs.
    try { const found = python.pyodide_py.code.find_imports(code); imports = found.toJs(); found.destroy(); } catch {}
    const packages = await new Promise((resolve) => { answer = resolve; port.postMessage({ imports }); });
    if (packages.length) {
      for (const { file, bytes } of packages) held.set(file, bytes);
      const problems = [];
      await python.loadPackage(packages.map(({ name }) => name), { messageCallback() {}, errorCallback: (words) => problems.push(words) });
      held.clear();
      if (problems.length) throw new Error("Python's packages couldn't be opened on this device.");
    }
    const has = (name) => python.runPython("import importlib.util as u; u.find_spec('" + name + "') is not None");
    if (has("matplotlib")) call("settle_matplotlib", python.FS.readdir("/spectra/fonts").filter((name) => name.endsWith(".ttf")).map((name) => "/spectra/fonts/" + name));
    if (has("pandas")) call("settle_pandas");
    const room = "/work/" + (runs += 1), out = "/spectra/out" + runs;
    python.FS.mkdirTree(room);
    python.FS.mkdirTree(out);
    for (const { name, bytes } of files) python.FS.writeFile(room + "/" + name, new Uint8Array(bytes));
    python.FS.chdir(room);
    said = { stdout: "", stderr: "" };
    python.setStdout(keep("stdout"));
    python.setStderr(keep("stderr"));
    port.postMessage({ running: true });
    const names = files.map(({ name }) => name);
    const came = JSON.parse(call("run", code, names));
    let figures = 0, moreFigures = 0;
    if (!came.error) {
      try { [figures, moreFigures] = call("take_figures", out); }
      catch (error) { came.error = "The figure couldn't be drawn:\n" + String(error.message).trim().split("\n").slice(-3).join("\n"); }
    }
    const [found, left] = call("take_files", room, names, figures > 0);
    const drawn = came.error ? [] : python.FS.readdir(out).filter((name) => name.startsWith("figure-")).map((name) => ({ name, bytes: bytesOf(out + "/" + name) }));
    const made = found.map((path) => ({ name: path.slice(path.lastIndexOf("/") + 1), bytes: bytesOf(path) }));
    python.FS.chdir("/");
    port.postMessage({ done: { ...said, ...came, figures: came.error ? 0 : figures, moreFigures, left: [...left], drawn, files: made } }, [...drawn, ...made].map(({ bytes }) => bytes));
  };
  port.onmessage = ({ data }) => {
    if (data.packages) return answer && answer(data.packages);
    const work = data.base ? start(data.base).then(() => port.postMessage({ ready: true })) : data.ask ? run(data.ask) : null;
    if (work) work.catch((error) => port.postMessage({ failed: String(error && error.message || error).slice(-2000) }));
  };
};
`;
