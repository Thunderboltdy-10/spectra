import type { Id } from "../../../../../../convex/_generated/dataModel";
import { deviceFileName, MOST_FILE_BYTES } from "../../../../../../shared/device-jobs";
import type { ArtifactSnapshot, DataFile, DataFileAsk, MadeFile } from "@/features/spectra/ai/harness/backend";
import { readAuthored } from "@/features/spectra/ai/harness/authoring";
import { attachmentBytesAsInput } from "@/features/spectra/compute/files/attachment-retention";
import { ensureImportedNativePayload, fetchVerifiedNativePayload } from "@/features/spectra/lenses/native-payload-server";
import { sheetCsv } from "@/features/spectra/sheets/csv";
import { persistRunAttachments, type StoredAttachment } from "./attachments";

/*
 * Files for a program and from one. The model names what it wants read by id,
 * and the bytes go from where they are kept to the person's device without
 * passing through its words. What a program made is kept with the run, under
 * an id that later steps can name.
 */

type Finds = {
  artifact: (id: string) => Promise<ArtifactSnapshot | null>;
  /** A file in the Library Spectra has no page for. */
  stored: (id: string) => Promise<{ id: string; title: string; format: string } | null>;
  attachment: (id: string) => Promise<{ file: StoredAttachment | null; names: string[] }>;
};

const withEnding = (name: string, ending: string) => (/\.[a-z0-9]{1,5}$/i.test(name) ? name : `${name}.${ending}`);
const endingOf = (name: string) => /\.([a-z0-9]{1,5})$/i.exec(name)?.[1]?.toLowerCase() ?? "";
const EXCEL = new Set(["xlsx", "xlsm", "xlsb", "xls", "ods"]);

async function bytesFrom(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error("couldn't be read just now");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > MOST_FILE_BYTES) throw new Error("is too large for this");
  return bytes;
}

/** One file, or a sentence about why it isn't there. */
async function oneFile(ask: DataFileAsk, finds: Finds, signal: AbortSignal): Promise<DataFile | { problem: string }> {
  const text = (name: string, words: string, read: DataFile["read"], note?: string): DataFile => ({
    name: deviceFileName(name),
    mediaType: "text/plain",
    bytes: new TextEncoder().encode(words),
    read,
    ...(note ? { note } : {}),
  });
  /** An Excel file asked for under a CSV's name would fail to open, and the reason would be hard to see. */
  const real = (name: string, file: { title: string; id: string; bytes: Uint8Array; mediaType: string }): DataFile | { problem: string } => {
    const kept = endingOf(file.title);
    const asked = ask.as ? endingOf(ask.as) : "";
    if (kept && asked && kept !== asked && EXCEL.has(kept) !== EXCEL.has(asked))
      return { problem: `"${file.title}" is ${EXCEL.has(kept) ? "an Excel file: give it a name that ends in" : "not an Excel file: give it a name that ends in"} .${kept}${EXCEL.has(kept) ? " and open it with pandas.read_excel" : ""}.` };
    return { name: deviceFileName(name), mediaType: file.mediaType, bytes: file.bytes, read: { title: file.title, id: file.id } };
  };
  const stored = await finds.stored(ask.id);
  if (stored) {
    try {
      await ensureImportedNativePayload(stored.id as Id<"spectraArtifacts">).catch(() => undefined);
      const { payload, truth } = await fetchVerifiedNativePayload(stored.id as Id<"spectraArtifacts">, "cloud");
      const title = withEnding(stored.title, stored.format || "bin");
      return real(ask.as ?? title, { title, id: stored.id, bytes: payload, mediaType: truth.mediaType });
    } catch {
      return { problem: `"${stored.title}" is listed, but the file itself hasn't reached Spectra yet.` };
    }
  }
  const artifact = await finds.artifact(ask.id);
  if (artifact) {
    const read = { title: artifact.title, id: artifact.id };
    if (artifact.type === "sheets") {
      const sheet = sheetCsv(artifact.content, ask.sheet);
      if (!sheet) return { problem: ask.sheet ? `*${artifact.title}* has no sheet named "${ask.sheet}" with anything in it.` : `*${artifact.title}* is empty.` };
      if (ask.as && EXCEL.has(endingOf(ask.as))) return { problem: `*${artifact.title}* is handed over as CSV: give it a name that ends in .csv and open it with pandas.read_csv.` };
      return text(ask.as ?? `${artifact.title}.csv`, sheet.csv, read, sheet.others.length && !ask.sheet ? `This is the sheet "${sheet.name}". It also has ${sheet.others.map((name) => `"${name}"`).join(", ")}: name one with sheet.` : undefined);
    }
    if (artifact.type === "document") return text(withEnding(ask.as ?? artifact.title, "md"), readAuthored("document", artifact.content), read);
    return text(withEnding(ask.as ?? artifact.title, "json"), JSON.stringify(artifact.content), read);
  }
  const { file, names } = await finds.attachment(ask.id);
  if (file?.url) return real(ask.as ?? file.name, { title: file.name, id: file.runAttachmentId, bytes: await bytesFrom(file.url, signal), mediaType: file.mimeType });
  return { problem: `Nothing here has the id "${ask.id}"${names.length ? ` (attached in this conversation: ${names.map((name) => `"${name}"`).join(", ")})` : ""}.` };
}

export async function dataFiles(asks: DataFileAsk[], finds: Finds, signal: AbortSignal): Promise<{ files: DataFile[]; problems: string[] }> {
  const files: DataFile[] = [];
  const problems: string[] = [];
  const found = await Promise.all(asks.map((ask) => oneFile(ask, finds, signal).catch((error: unknown) => {
    signal.throwIfAborted();
    return { problem: `"${ask.id}" ${error instanceof Error && error.message ? error.message : "couldn't be read"}.` };
  })));
  for (const file of found)
    if ("problem" in file) problems.push(file.problem);
    else if (files.some(({ name }) => name === file.name)) problems.push(`Two files are both called "${file.name}": name them apart with as.`);
    else files.push(file);
  return { files, problems };
}

const HANDLING: Record<string, StoredAttachment["handling"]> = {
  "image/png": "image", "image/jpeg": "image", "application/pdf": "pdf",
  "image/svg+xml": "text", "text/csv": "text", "text/plain": "text", "text/markdown": "text", "text/tab-separated-values": "text", "application/json": "text",
};

/** Keeps what a program made with the run, where the rest of the conversation can name it. A file of a kind that isn't kept has no id. */
export async function keepMade(runId: string, executionId: string, files: MadeFile[]): Promise<Array<string | null>> {
  return Promise.all(files.map(async ({ name, mediaType, bytes }) => {
    const handling = HANDLING[mediaType];
    if (!handling) return null;
    const mimeType = handling === "text" ? "text/plain" : mediaType;
    const input = attachmentBytesAsInput(bytes, { name, mimeType, handling });
    const { ids } = await persistRunAttachments(runId, executionId, [input], [{ name, mimeType, size: bytes.byteLength, handling }], { made: true }).catch(() => ({ ids: [] as string[] }));
    return ids[0] ?? null;
  }));
}

/** The words of a kept file: a figure's drawing, a table. */
export async function keptText(file: StoredAttachment | null, signal: AbortSignal) {
  if (!file?.url || file.handling !== "text") return null;
  return new TextDecoder().decode(await bytesFrom(file.url, signal));
}
