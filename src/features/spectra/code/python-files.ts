/** The installed Python (the `pyodide` package). */
export const PYTHON_VERSION = "314.0.2";

/**
 * Where Python itself is loaded from: Spectra's own address, or the view's files inside an assistant.
 * Browsers keep these files for a year, so the version is in the address: files of two versions never meet.
 */
export const pythonFiles = { address: `/api/spectra/runtime/python/${PYTHON_VERSION}/` };
