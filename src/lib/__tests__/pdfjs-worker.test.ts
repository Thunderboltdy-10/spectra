import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import pdfjsPackage from "pdfjs-dist/package.json";
import { pdfParts, pdfWorkerUrl } from "../pdfjs";

describe("pdf.js worker", () => {
  it("is vendored for the installed pdf.js version", () => {
    expect(existsSync(path.join(process.cwd(), "public", pdfWorkerUrl(pdfjsPackage.version)))).toBe(true);
  });

  it("has its picture decoders, letters, fonts and colours vendored beside it", () => {
    vi.stubGlobal("window", { location: { origin: "https://spectra.test" } });
    const { wasmUrl, cMapUrl, standardFontDataUrl, iccUrl } = pdfParts(pdfjsPackage.version);
    vi.unstubAllGlobals();
    for (const [folder, from] of [[wasmUrl, "wasm"], [cMapUrl, "cmaps"], [standardFontDataUrl, "standard_fonts"], [iccUrl, "iccs"]] as const) {
      const kept = readdirSync(path.join(process.cwd(), "public", new URL(folder!).pathname));
      const wanted = readdirSync(path.join(process.cwd(), "node_modules/pdfjs-dist", from)).filter((name) => !name.startsWith("quickjs"));
      expect(kept).toEqual(wanted);
    }
  });
});
