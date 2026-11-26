/**
 * pdf.js for the browser and the server. In a browser pdf.js needs a worker
 * script; without one every getDocument() fails with "No
 * GlobalWorkerOptions.workerSrc specified". The worker is vendored in
 * public/vendor under the library's exact version, so the two never drift
 * (a test checks the file for the installed version exists).
 */
export function pdfWorkerUrl(version: string) {
  return `/vendor/pdf.worker-${version}.min.mjs`;
}

/**
 * A server reads the words of a PDF and draws nothing, so it needs neither the
 * native canvas pdf.js looks for nor its worker file. Without the canvas pdf.js
 * stops while loading ("DOMMatrix is not defined"), and it opens its worker by
 * a path no build tool sees, so neither reaches a deployment by itself: the
 * drawing classes stand in empty and the worker is imported like any module.
 */
async function prepareServer() {
  const scope = globalThis as Record<string, unknown>;
  for (const name of ["DOMMatrix", "Path2D", "ImageData"]) scope[name] ??= class {};
  scope.pdfjsWorker ??= await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
}

export async function loadPdfjs() {
  if (typeof window === "undefined") await prepareServer();
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  if (typeof window !== "undefined" && !pdfjs.GlobalWorkerOptions.workerSrc)
    pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl(pdfjs.version);
  return pdfjs;
}
