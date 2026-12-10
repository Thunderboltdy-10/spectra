import "server-only";

import { tmpdir } from "os";
import { join, sep } from "path";
import { pathToFileURL } from "url";
import { Worker } from "worker_threads";
import { WIDGET_LIMITS } from "@/features/spectra/widgets/widget-document";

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
/** One figure, as base64, has to fit a visual in the thread with its tag around it. */
const MAX_FIGURE_CHARS = WIDGET_LIMITS.maxHtmlChars - 1_000;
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
      // Graphs in Spectra's look unless the code styles its own: its hues in turn, quiet axes, a light grid.
      await pyodide.runPythonAsync("import matplotlib\nmatplotlib.use('Agg')\nimport matplotlib.pyplot as _spectra_plt\nfrom cycler import cycler as _spectra_cycler\n_spectra_plt.close('all')\nmatplotlib.rcParams.update({'axes.prop_cycle': _spectra_cycler(color=['#4f9fe6','#48c997','#9176e8','#ffab4a','#ff647f','#d4b23c']),'axes.spines.top': False,'axes.spines.right': False,'axes.edgecolor': '#7A7782','axes.labelcolor': '#141318','axes.titlesize': 13,'axes.titleweight': 'semibold','axes.titlelocation': 'left','axes.labelsize': 11,'axes.grid': True,'axes.grid.axis': 'y','text.color': '#141318','grid.color': '#E6E2D9','grid.linewidth': 0.8,'xtick.color': '#4A4852','ytick.color': '#4A4852','legend.frameon': False,'lines.linewidth': 2,'figure.figsize': (6.4, 3.8),'figure.facecolor': '#FBFAF7','axes.facecolor': '#FBFAF7','savefig.facecolor': '#FBFAF7','font.size': 11})");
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
        // Each figure has to fit a visual in the thread: palette-compressed, and drawn smaller only when it still does not fit.
        "def _spectra_png(_fig, _dpi):",
        "    _b = io.BytesIO()",
        "    _fig.savefig(_b, format='png', dpi=_dpi, bbox_inches='tight')",
        "    try:",
        "        from PIL import Image",
        "        _b.seek(0)",
        "        _q = Image.open(_b).convert('RGB').quantize(colors=96)",
        "        _c = io.BytesIO()",
        "        _q.save(_c, format='PNG', optimize=True)",
        "        if _c.tell() < _b.tell(): _b = _c",
        "    except Exception:",
        "        pass",
        "    return base64.b64encode(_b.getvalue()).decode('ascii')",
        "for _n in _spectra_plt.get_fignums()[:" + workerData.maxFigures + "]:",
        "    for _dpi in (120, 96, 72, 56):",
        "        _png = _spectra_png(_spectra_plt.figure(_n), _dpi)",
        "        if len(_png) <= " + workerData.maxFigureChars + ": break",
        "    _spectra_figs.append(_png)",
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
      maxFigureChars: MAX_FIGURE_CHARS,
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
