/*
 * Sealed Python (docs/ai/HARNESS.md, "Python"): what goes to the person's device
 * and what comes back. It runs in src/features/spectra/compute/python, never here
 * and never on our servers.
 */

/** Packages the AI is told of, by the name it imports. Others in Pyodide's own list load too when the code imports them. */
export const PYTHON_OFFERS = "numpy, pandas, scipy, sympy, matplotlib, statsmodels, sklearn, uncertainties, networkx, PIL";

/** The program's own time. Loading Python and its packages comes on top, and isn't counted against it. */
export const PYTHON_RUN_MS = 60_000;
export const PYTHON_CODE_CHARS = 60_000;
export const PYTHON_OUTPUT_CHARS = 40_000;
export const PYTHON_FIGURES = 6;
export const PYTHON_FILES_OUT = 10;
export const PYTHON_FILE_OUT_BYTES = 10 * 1024 * 1024;
/** A figure's drawing fits a visual in the thread, a document, a slide and a board. */
export const PYTHON_SVG_CHARS = 56_000;

export type PythonInput = {
  code: string;
  /** Runs of one reply share a warm Python; nothing else of it is kept. */
  run: string;
};

/** The figures come as files `figure-1.svg` (follows light and dark) and `figure-1.png` (sharp, on paper). */
export type PythonAnswer = {
  stdout: string;
  stderr: string;
  /** What the last line came to, as Python writes it. */
  value?: string;
  /** Python's own error, with the lines of the code it came from. */
  error?: string;
  tookTooLong?: true;
  figures: number;
  /** Figures and files past the limits, said and not sent. */
  leftOut?: string[];
};

const words = (value: unknown, most: number) => (typeof value === "string" ? value.slice(0, most) : "");

/** The answer as read on the server: it was made on a device, so nothing in it is taken for granted. */
export function readPythonAnswer(value: unknown): PythonAnswer {
  const from = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  return {
    stdout: words(from.stdout, PYTHON_OUTPUT_CHARS),
    stderr: words(from.stderr, 8_000),
    ...(typeof from.value === "string" && from.value ? { value: words(from.value, 6_000) } : {}),
    ...(typeof from.error === "string" && from.error ? { error: words(from.error, 6_000) } : {}),
    ...(from.tookTooLong === true ? { tookTooLong: true as const } : {}),
    figures: Math.max(0, Math.min(PYTHON_FIGURES, Math.floor(Number(from.figures) || 0))),
    ...(Array.isArray(from.leftOut) ? { leftOut: from.leftOut.filter((entry): entry is string => typeof entry === "string").slice(0, 12).map((entry) => entry.slice(0, 160)) } : {}),
  };
}
