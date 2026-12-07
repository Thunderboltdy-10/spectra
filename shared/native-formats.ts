/**
 * The one place a native format is declared.
 *
 * A native format is something outside Spectra that a work can be bound to
 * and kept in sync with: a Word, Excel or PowerPoint file on disk, or a
 * OneNote page that OneNote keeps in its own store. Everything that needs to
 * know "which formats exist", "what opens this", "which lens route reads it",
 * "what app owns it" reads this file. `npm run check:native-formats` keeps the
 * Rust mirror (`bridge/bridge-core/src/native_formats.rs`) equal to it and
 * refuses new hand-written extension lists elsewhere.
 *
 * Importable from Convex, Next and scripts: no Node or DOM imports.
 */

export type NativeFormatKey = "docx" | "xlsx" | "pptx" | "onenote";
export type NativeTypeKey = "document" | "sheets" | "presentation" | "whiteboard";
export type NativeProvider = "file" | "onenote";
export type NativeWriteMode = "replace" | "changeset";
export type NativeOwnerApp = "Word" | "Excel" | "PowerPoint" | "OneNote";

export type NativeFormatDescriptor = {
  key: NativeFormatKey;
  family: "office-file" | "onenote-page";
  provider: NativeProvider;
  /** Every extension of the family, the canonical one first. OneNote's is virtual: never on disk. */
  extensions: readonly string[];
  /** The work type the format opens as. */
  typeKey: NativeTypeKey;
  /** Schema version the work type has when a native payload activates it. */
  nativeSchemaVersion: number;
  lensRoute: string;
  writeMode: NativeWriteMode;
  ownerApp: NativeOwnerApp;
  /** `completeWrite` error code for "the owning app has it busy". */
  busyCode: string;
  platforms: readonly ("windows" | "macos" | "linux")[];
};

export const NATIVE_FORMATS = {
  docx: {
    key: "docx", family: "office-file", provider: "file",
    extensions: ["docx", "docm", "dotx", "dotm"],
    typeKey: "document", nativeSchemaVersion: 2,
    lensRoute: "/api/spectra/lenses/docx", writeMode: "replace",
    ownerApp: "Word", busyCode: "office-locked", platforms: ["windows", "macos", "linux"],
  },
  xlsx: {
    key: "xlsx", family: "office-file", provider: "file",
    extensions: ["xlsx", "xlsm", "xltx", "xltm", "xlam"],
    typeKey: "sheets", nativeSchemaVersion: 4,
    lensRoute: "/api/spectra/lenses/office", writeMode: "replace",
    ownerApp: "Excel", busyCode: "office-locked", platforms: ["windows", "macos", "linux"],
  },
  pptx: {
    key: "pptx", family: "office-file", provider: "file",
    extensions: ["pptx", "pptm", "potx", "potm", "ppsx", "ppsm", "ppam"],
    typeKey: "presentation", nativeSchemaVersion: 1,
    lensRoute: "/api/spectra/lenses/office", writeMode: "replace",
    ownerApp: "PowerPoint", busyCode: "office-locked", platforms: ["windows", "macos", "linux"],
  },
  onenote: {
    key: "onenote", family: "onenote-page", provider: "onenote",
    extensions: ["onepage"],
    typeKey: "whiteboard", nativeSchemaVersion: 1,
    lensRoute: "/api/spectra/lenses/onenote", writeMode: "changeset",
    ownerApp: "OneNote", busyCode: "onenote-busy", platforms: ["windows"],
  },
} as const satisfies Record<NativeFormatKey, NativeFormatDescriptor>;

/** Media type per extension. Kept exact: a template is not a document. */
export const NATIVE_MEDIA_TYPES = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  docm: "application/vnd.ms-word.document.macroEnabled.12",
  dotx: "application/vnd.openxmlformats-officedocument.wordprocessingml.template",
  dotm: "application/vnd.ms-word.template.macroEnabled.12",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xlsm: "application/vnd.ms-excel.sheet.macroEnabled.12",
  xltx: "application/vnd.openxmlformats-officedocument.spreadsheetml.template",
  xltm: "application/vnd.ms-excel.template.macroEnabled.12",
  xlam: "application/vnd.ms-excel.addin.macroEnabled.12",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  pptm: "application/vnd.ms-powerpoint.presentation.macroEnabled.12",
  potx: "application/vnd.openxmlformats-officedocument.presentationml.template",
  potm: "application/vnd.ms-powerpoint.template.macroEnabled.12",
  ppsx: "application/vnd.openxmlformats-officedocument.presentationml.slideshow",
  ppsm: "application/vnd.ms-powerpoint.slideshow.macroEnabled.12",
  ppam: "application/vnd.ms-powerpoint.addin.macroEnabled.12",
  onepage: "application/vnd.spectra.onenote-family+zip",
  "spectra-pkg": "application/vnd.spectra.package+zip",
} as const;

/** Spectra's own package format: syncs to disk as a file but is not an app's format. */
export const SPECTRA_PACKAGE_EXTENSION = "spectra-pkg";

export const DOCX_EXTENSIONS = NATIVE_FORMATS.docx.extensions;
export const XLSX_EXTENSIONS = NATIVE_FORMATS.xlsx.extensions;
export const PPTX_EXTENSIONS = NATIVE_FORMATS.pptx.extensions;
/** Every Office extension, for validators (`z.enum(OFFICE_EXTENSIONS)`). */
export const OFFICE_EXTENSIONS = [...DOCX_EXTENSIONS, ...XLSX_EXTENSIONS, ...PPTX_EXTENSIONS] as const;
export type OfficeExtension = (typeof OFFICE_EXTENSIONS)[number];
export type DocxExtension = (typeof DOCX_EXTENSIONS)[number];
export type XlsxExtension = (typeof XLSX_EXTENSIONS)[number];
export type PptxExtension = (typeof PPTX_EXTENSIONS)[number];

const BY_EXTENSION = new Map<string, NativeFormatDescriptor>(
  Object.values(NATIVE_FORMATS).flatMap((format) => format.extensions.map((extension) => [extension, format] as const)),
);

function normalize(value: string | null | undefined) {
  return String(value ?? "").trim().toLowerCase().replace(/^\./, "");
}

/** The format an extension (or a stored `nativeFormat`) belongs to. */
export function nativeFormatFor(extension: string | null | undefined): NativeFormatDescriptor | null {
  return BY_EXTENSION.get(normalize(extension)) ?? null;
}

export function nativeFormatForPath(path: string): NativeFormatDescriptor | null {
  const match = /\.([A-Za-z0-9-]+)$/.exec(path);
  return match ? nativeFormatFor(match[1]) : null;
}

export function nativeFormatForType(typeKey: string): NativeFormatDescriptor | null {
  return Object.values(NATIVE_FORMATS).find((format) => format.typeKey === typeKey) ?? null;
}

/** "docm" → "docx"; anything unknown comes back lower-cased and unchanged. */
export function nativeFormatFamily(extension: string | null | undefined): string {
  return nativeFormatFor(extension)?.key ?? normalize(extension);
}

export function nativeTypeKeyFor(extension: string | null | undefined): NativeTypeKey | null {
  return nativeFormatFor(extension)?.typeKey ?? null;
}

export function isOfficeExtension(extension: string | null | undefined): extension is OfficeExtension {
  return nativeFormatFor(extension)?.family === "office-file";
}

export function isDocxExtension(extension: string | null | undefined): extension is DocxExtension {
  return nativeFormatFor(extension)?.key === "docx";
}

export function isSpreadsheetExtension(extension: string | null | undefined): extension is XlsxExtension {
  return nativeFormatFor(extension)?.key === "xlsx";
}

export function isPresentationExtension(extension: string | null | undefined): extension is PptxExtension {
  return nativeFormatFor(extension)?.key === "pptx";
}

export function isOneNoteFormat(extension: string | null | undefined) {
  return nativeFormatFor(extension)?.key === "onenote";
}

/**
 * Formats whose bytes travel to Spectra as a payload (and whose work is
 * kept in sync). The Spectra package rides along: it is a file Spectra wrote.
 */
export function carriesNativePayload(extension: string | null | undefined) {
  const value = normalize(extension);
  return value === SPECTRA_PACKAGE_EXTENSION || BY_EXTENSION.has(value);
}

/** A format with an app-backed lens (no Spectra package). */
export function isSyncableNativeFormat(extension: string | null | undefined) {
  return BY_EXTENSION.has(normalize(extension));
}

/**
 * PDFs and pictures in a synced folder come in as they are, one way: from the
 * source into Spectra (src/lib/connectors/folder-walk.ts for OneDrive and
 * Drive, bridge-core native_formats.rs for a computer). Spectra never writes
 * them back.
 */
export const KEPT_AS_IS_MEDIA_TYPES = {
  pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif",
  webp: "image/webp", heic: "image/heic", svg: "image/svg+xml",
} as const;

export function isKeptAsIsFormat(extension: string | null | undefined) {
  return Object.hasOwn(KEPT_AS_IS_MEDIA_TYPES, normalize(extension));
}

export function nativeMediaType(extension: string | null | undefined): string {
  const value = normalize(extension);
  return (NATIVE_MEDIA_TYPES as Record<string, string>)[value] ?? (KEPT_AS_IS_MEDIA_TYPES as Record<string, string>)[value] ?? "application/octet-stream";
}

export function nativeSchemaVersionFor(typeKey: string): number | null {
  return nativeFormatForType(typeKey)?.nativeSchemaVersion ?? null;
}

export function ownerAppFor(extension: string | null | undefined, fallback: NativeOwnerApp | "Office" = "Office") {
  return nativeFormatFor(extension)?.ownerApp ?? fallback;
}

/** The lens route that opens and writes this format. */
export function lensRouteFor(extension: string | null | undefined): string | null {
  return nativeFormatFor(extension)?.lensRoute ?? null;
}

/** Regex source matching any extension of the given families, for file pickers and filters. */
export function extensionPattern(keys: readonly NativeFormatKey[] = ["docx", "xlsx", "pptx"]) {
  return new RegExp(`\\.(${keys.flatMap((key) => NATIVE_FORMATS[key].extensions).join("|")})$`, "i");
}
