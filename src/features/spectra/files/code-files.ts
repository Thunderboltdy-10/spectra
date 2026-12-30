import { normalizeCodeContent } from "../code/model";
import type { MadeFile } from "./export-works";
import type { LoadedWork } from "./paper-load";

/** A code project's own files, each at its path: one file alone, or all of them in a zip. */
export async function codeFiles(loaded: LoadedWork): Promise<MadeFile[]> {
  const { files, project } = normalizeCodeContent(loaded.content);
  if (project) throw new Error(`This project is a folder on ${project.computer || "a computer"}: its files are there already.`);
  if (!files.length) throw new Error("There is no code in this yet.");
  return files.map((file) => {
    // Pictures and fonts of a project are kept as data addresses.
    const data = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/.exec(file.source);
    const bytes = data && file.mediaType ? (data[2] ? Uint8Array.from(atob(data[3]!), (letter) => letter.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(data[3]!))) : new TextEncoder().encode(file.source);
    return { name: file.path.replace(/^\/+/, "").replace(/(^|\/)\.\.(?=\/|$)/g, "$1") || "file.txt", mediaType: file.mediaType ?? "text/plain;charset=utf-8", bytes };
  });
}
