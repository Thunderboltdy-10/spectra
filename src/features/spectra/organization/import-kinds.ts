import type { ArtifactTypeKey } from "../artifacts/types";

/** Native Spectra work types that Import projects into editable studios. */
const WORK_EXTENSIONS: Record<string, ArtifactTypeKey> = {
  pptx: "presentation",
  xlsx: "sheets",
  csv: "sheets",
  tsv: "sheets",
  /* Old .doc, .xls and .ppt files aren't what the Office lens reads, and
     would come in as an empty artifact. They stay files, as a PDF does. */
  docx: "document",
  txt: "document",
  md: "document",
  markdown: "document",
  html: "code",
  htm: "code",
  js: "code",
  jsx: "code",
  ts: "code",
  tsx: "code",
  py: "code",
  css: "code",
  json: "code",
};

/**
 * Ordinary files (PDFs, images, unknown types) are Library resource citizens
 * (CANON D29) — not hollow Document JSON. Office/text/code stay as work.
 */
export function classifyLibraryImport(file: { name: string; type: string }): {
  kind: "portable" | "work" | "resource";
  blueprintKey?: ArtifactTypeKey;
  nativeFormat: string;
} {
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  const nativeFormat =
    extension && /^[a-z0-9][a-z0-9._-]{0,31}$/.test(extension)
      ? extension
      : file.type.startsWith("image/")
        ? file.type.slice("image/".length) || "img"
        : file.type === "application/pdf"
          ? "pdf"
          : "bin";
  if (extension === "spectra-pkg") {
    return { kind: "portable", nativeFormat: "spectra-pkg" };
  }
  const blueprintKey = WORK_EXTENSIONS[extension];
  if (blueprintKey) {
    return { kind: "work", blueprintKey, nativeFormat };
  }
  return { kind: "resource", nativeFormat };
}

/** OOXML natives that Import routes through the Spectra office lens. */
const OFFICE_NATIVE_EXTENSIONS = new Set(["docx", "xlsx", "pptx"]);

/**
 * True only for .docx / .xlsx / .pptx (case-insensitive). Text and Markdown
 * become documents too, but the office lens never reads them.
 */
export function isOfficeNativeImportFile(file: { name: string; type: string }): boolean {
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  return OFFICE_NATIVE_EXTENSIONS.has(extension);
}
