/**
 * The family package the Bridge exports (`bridge-core/src/onenote/package.rs`)
 * and the change set the lens sends back (`apply.rs`). See
 * docs/onenote/16-implementation-decisions.md §2.
 */
import { unzipSync, zipSync, type Zippable } from "fflate";
import { child, parseXml, type XmlElement } from "./xml";

export const FAMILY_PACKAGE = "spectra.onenote-family";
export const CHANGESET_PACKAGE = "spectra.onenote-changeset";

export class OnenotePackageError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

export type FamilyBlob = { sha256: string; size: number; kind: string; format?: string };
export type FamilyManifest = {
  package: typeof FAMILY_PACKAGE;
  version: 1;
  schema: string;
  complete: boolean;
  access: "read-only" | "read-write";
  title: string;
  pages: Array<{ entry: string; level: number; title: string }>;
  blobs: FamilyBlob[];
};
export type FamilyPage = {
  index: number;
  entry: string;
  level: number;
  title: string;
  /** OneNote's page id: device-local, never stored in the cloud as is. */
  id: string;
  xml: XmlElement;
};
export type FamilyPackage = {
  manifest: FamilyManifest;
  pages: FamilyPage[];
  blobs: Map<string, Uint8Array>;
};

const MAX_ENTRIES = 20_000;
const MAX_TOTAL_BYTES = 512 * 1024 * 1024;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function readFamilyPackage(bytes: Uint8Array): FamilyPackage {
  let entries: Record<string, Uint8Array>;
  try {
    let count = 0;
    let total = 0;
    entries = unzipSync(bytes, {
      filter: (file) => {
        count += 1;
        total += file.originalSize;
        if (count > MAX_ENTRIES || total > MAX_TOTAL_BYTES) throw new OnenotePackageError("ONENOTE_PACKAGE_TOO_LARGE", "The OneNote family is too large to open.");
        return true;
      },
    });
  } catch (error) {
    if (error instanceof OnenotePackageError) throw error;
    throw new OnenotePackageError("ONENOTE_PACKAGE_INVALID", "The OneNote family could not be read.");
  }
  const rawManifest = entries["manifest.json"];
  if (!rawManifest) throw new OnenotePackageError("ONENOTE_PACKAGE_INVALID", "The OneNote family has no manifest.");
  const manifest = record(JSON.parse(new TextDecoder().decode(rawManifest)));
  if (manifest.package !== FAMILY_PACKAGE || manifest.version !== 1 || !Array.isArray(manifest.pages) || !manifest.pages.length)
    throw new OnenotePackageError("ONENOTE_PACKAGE_INVALID", "The OneNote family is not one Spectra can read.");
  const decoder = new TextDecoder();
  const pages = (manifest.pages as unknown[]).map((raw, index): FamilyPage => {
    const page = record(raw);
    const entry = typeof page.entry === "string" ? page.entry : "";
    const data = entries[entry];
    if (!/^pages\/\d{3,}\.xml$/.test(entry) || !data)
      throw new OnenotePackageError("ONENOTE_PACKAGE_INVALID", "A page of the OneNote family is missing.");
    const xml = parseXml(decoder.decode(data));
    if (xml.name !== "one:Page") throw new OnenotePackageError("ONENOTE_PACKAGE_INVALID", "A page of the OneNote family is not a page.");
    return {
      index,
      entry,
      level: Math.max(1, Math.min(3, Math.round(Number(page.level) || 1))),
      title: typeof page.title === "string" ? page.title : "",
      id: xml.attrs.ID ?? `page-${index}`,
      xml,
    };
  });
  const blobs = new Map<string, Uint8Array>();
  for (const [name, data] of Object.entries(entries)) {
    const sha = /^blobs\/([a-f0-9]{64})$/.exec(name)?.[1];
    if (sha) blobs.set(sha, data);
  }
  return {
    manifest: {
      package: FAMILY_PACKAGE,
      version: 1,
      schema: typeof manifest.schema === "string" ? manifest.schema : "xs2013",
      complete: manifest.complete === true,
      access: manifest.access === "read-only" ? "read-only" : "read-write",
      title: typeof manifest.title === "string" ? manifest.title : pages[0]!.title,
      pages: pages.map(({ entry, level, title }) => ({ entry, level, title })),
      blobs: Array.isArray(manifest.blobs) ? (manifest.blobs as FamilyBlob[]) : [],
    },
    pages,
    blobs,
  };
}

/** The bytes an element's `<spectra:Blob/>` names, when the family holds them. */
export function blobOf(pkg: FamilyPackage, element: XmlElement) {
  // The Bridge puts the blob where the binary was: inside `one:Data`, or in
  // place of the `one:CallbackID` OneNote gave.
  const data = child(element, "one:Data");
  const blob = (data && child(data, "spectra:Blob")) ?? child(element, "spectra:Blob");
  const sha = blob?.attrs.sha256;
  return sha && pkg.blobs.has(sha) ? { sha, bytes: pkg.blobs.get(sha)! } : undefined;
}

export type PageRef = number | string;
export type ChangeStep =
  | { id: string; kind: "update"; page: PageRef; entry: string }
  | { id: string; kind: "delete"; page: PageRef; objectId: string }
  | { id: string; kind: "create-page"; key: string; after: PageRef; level: number }
  | { id: string; kind: "delete-page"; page: PageRef };

export type ChangeSetInput = {
  baseRevision: string;
  expectedDigest: string;
  steps: ChangeStep[];
  /** Step XML by entry name (`steps/0001.xml`). */
  xml: Map<string, string>;
  blobs: Map<string, Uint8Array>;
};

/** A deterministic ZIP: same steps, same bytes. */
export function writeChangeSet(input: ChangeSetInput): Uint8Array {
  const encoder = new TextEncoder();
  const files: Zippable = {};
  const fixed = { mtime: new Date(Date.UTC(1980, 0, 1)) };
  files["changeset.json"] = [encoder.encode(JSON.stringify({
    package: CHANGESET_PACKAGE,
    version: 1,
    baseRevision: input.baseRevision,
    expectedDigest: input.expectedDigest,
    steps: input.steps,
  })), { ...fixed, level: 6 }];
  for (const [entry, xml] of [...input.xml].sort(([a], [b]) => a.localeCompare(b)))
    files[entry] = [encoder.encode(xml), { ...fixed, level: 6 }];
  for (const [sha, bytes] of [...input.blobs].sort(([a], [b]) => a.localeCompare(b)))
    files[`blobs/${sha}`] = [bytes, { ...fixed, level: 0 }];
  return zipSync(files);
}
