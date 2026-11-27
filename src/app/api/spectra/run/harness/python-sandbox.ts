import "server-only";

import { tmpdir } from "os";
import { join, sep } from "path";
import { pathToFileURL } from "url";
import { Worker } from "worker_threads";

/*
 * Python for the assistant, on the server: Pyodide (CPython in WebAssembly) in
 * a worker thread of its own. Nothing it runs reaches the host: Pyodide has no
 * file system of the machine, no processes and no sockets, and the thread is
 * ended when it takes too long. Packages come from Pyodide's own index, checked
 * against its lock file, and are kept on disk for the next run.
 */

export type PythonFigure = { mime: "image/png"; base64: string };

export type PythonRunResult = {
  stdout: string;
  stderr: string;
  /** The value of the last expression, as Python prints it. */
  result?: string;
  /** Matplotlib figures the code left open, in order. */
  figures: PythonFigure[];
  error?: string;
  timedOut?: boolean;
  durationMs: number;
};

export const PYTHON_PACKAGES = ["numpy", "pandas", "matplotlib", "scipy", "sympy", "scikit-learn"] as const;

const PYODIDE_DIR = join(process.cwd(), "node_modules", "pyodide");
const TIMEOUT_MS = 30_000;
/** The first run also loads Pyodide and its packages. */
const FIRST_RUN_EXTRA_MS = 60_000;
const MAX_OUTPUT_CHARS = 40_000;
const MAX_FIGURES = 6;
const MAX_CODE_CHARS = 60_000;

const WORKER_SOURCE = String.raw`
const { parentPort, workerData } = require("worker_threads");
const MAX_OUTPUT = workerData.maxOutput;
const APPROVED = new Set(workerData.packages);
// Import names that are not the package's own name.
const IMPORT_TO_PACKAGE = { sklearn: "scikit-learn" };
let pyodidePromise;
async function load() {
  const { loadPyodide } = await import(workerData.pyodideUrl);
  return loadPyodide({ indexURL: workerData.indexDir, packageCacheDir: workerData.cacheDir, stdout: () => {}, stderr: () => {} });
}
parentPort.on("message", async ({ code }) => {
  let stdout = "";
  let stderr = "";
  const clip = (text, add) => (text.length >= MAX_OUTPUT ? text : (text + add).slice(0, MAX_OUTPUT));
  try {
    pyodidePromise ||= load();
    const pyodide = await pyodidePromise;
    pyodide.setStdout({ batched: (line) => { stdout = clip(stdout, line + "\n"); } });
    pyodide.setStderr({ batched: (line) => { stderr = clip(stderr, line + "\n"); } });
    // Only the packages Spectra offers, and only those this code imports.
    const imports = pyodide.pyodide_py.code.find_imports(code).toJs();
    const wanted = [...new Set(imports.map((name) => IMPORT_TO_PACKAGE[name] || name))].filter((name) => APPROVED.has(name));
    if (wanted.length) await pyodide.loadPackage(wanted, { messageCallback: () => {}, errorCallback: () => {} });
    if (wanted.includes("matplotlib")) {
      await pyodide.runPythonAsync("import matplotlib\nmatplotlib.use('Agg')\nimport matplotlib.pyplot as _spectra_plt\n_spectra_plt.close('all')");
    }
    let result;
    let error;
    try {
      const value = await pyodide.runPythonAsync(code);
      if (value !== undefined && value !== null) {
        result = String(value && typeof value.toString === "function" ? value.toString() : value).slice(0, 4000);
        if (value && typeof value.destroy === "function") value.destroy();
      }
    } catch (failure) {
      error = String(failure && failure.message ? failure.message : failure).slice(-6000);
    }
    let figures = [];
    if (wanted.includes("matplotlib")) {
      const shown = await pyodide.runPythonAsync([
        "import base64, io",
        "_spectra_figs = []",
        "for _n in _spectra_plt.get_fignums()[:" + workerData.maxFigures + "]:",
        "    _b = io.BytesIO()",
        "    _spectra_plt.figure(_n).savefig(_b, format='png', dpi=110, bbox_inches='tight')",
        "    _spectra_figs.append(base64.b64encode(_b.getvalue()).decode('ascii'))",
        "_spectra_plt.close('all')",
        "_spectra_figs",
      ].join("\n"));
      figures = shown.toJs().map((base64) => ({ mime: "image/png", base64 }));
      shown.destroy();
    }
    parentPort.postMessage({ stdout, stderr, result, error, figures });
  } catch (failure) {
    parentPort.postMessage({ stdout, stderr, figures: [], error: String(failure && failure.message ? failure.message : failure).slice(-6000) });
  }
});
`;

type Slot = { worker: Worker; warm: boolean; alive: boolean };
/** A thread kept between runs, so Pyodide and its packages load once. */
let idle: Slot | null = null;

function startWorker(): Slot {
  const worker = new Worker(WORKER_SOURCE, {
    eval: true,
    workerData: {
      pyodideUrl: pathToFileURL(join(PYODIDE_DIR, "pyodide.mjs")).href,
      // Read from here: code given to a thread as text has no folder of its own.
      indexDir: PYODIDE_DIR + sep,
      cacheDir: join(tmpdir(), "spectra-pyodide"),
      packages: [...PYTHON_PACKAGES],
      maxOutput: MAX_OUTPUT_CHARS,
      maxFigures: MAX_FIGURES,
    },
    // A runaway allocation ends this thread, not the server.
    resourceLimits: { maxOldGenerationSizeMb: 1024 },
  });
  const created: Slot = { worker, warm: false, alive: true };
  worker.on("exit", () => {
    created.alive = false;
    if (idle === created) idle = null;
  });
  return created;
}

/** Runs one piece of Python. A run that takes too long ends its thread; the next starts afresh. */
export async function runPython(code: string, signal?: AbortSignal): Promise<PythonRunResult> {
  if (code.length > MAX_CODE_CHARS) throw new Error(`The code is ${code.length.toLocaleString("en")} characters; keep it under ${MAX_CODE_CHARS.toLocaleString("en")}.`);
  // Runs at the same moment each get a thread; one is kept afterwards.
  const current = idle?.alive ? idle : startWorker();
  idle = null;
  const startedAt = Date.now();
  const limit = TIMEOUT_MS + (current.warm ? 0 : FIRST_RUN_EXTRA_MS);
  const answer = await new Promise<Omit<PythonRunResult, "durationMs">>((resolve) => {
    let settled = false;
    const finish = (value: Omit<PythonRunResult, "durationMs">, end: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      current.worker.off("message", onMessage);
      current.worker.off("error", onError);
      if (end) {
        current.alive = false;
        void current.worker.terminate();
      }
      resolve(value);
    };
    const stopped = (error: string, timedOut = false) => ({ stdout: "", stderr: "", figures: [], error, ...(timedOut ? { timedOut } : {}) });
    const timer = setTimeout(() => finish(stopped(`Stopped after ${Math.round(limit / 1000)} seconds.`, true), true), limit);
    const onAbort = () => finish(stopped("Stopped."), true);
    const onMessage = (message: Omit<PythonRunResult, "durationMs">) => finish(message, false);
    const onError = (error: unknown) => finish(stopped(error instanceof Error ? error.message : String(error)), true);
    if (signal?.aborted) return onAbort();
    signal?.addEventListener("abort", onAbort, { once: true });
    current.worker.on("message", onMessage);
    current.worker.on("error", onError);
    current.worker.postMessage({ code });
  });
  current.warm = true;
  if (current.alive) {
    if (idle) void current.worker.terminate();
    else idle = current;
  }
  return { ...answer, durationMs: Date.now() - startedAt };
}
