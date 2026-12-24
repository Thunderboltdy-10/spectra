import { isOneNoteFormat } from "./native-formats";

/**
 * The Library identity of a linked file is the path basename, not a document
 * heading. A OneNote page family travels as "Section/Title.onepage"; people
 * see its title.
 */
export function filenameFromRelativePath(relativePath: string, nativeFormat?: string) {
  const parts = relativePath.replaceAll("\\", "/").split("/").filter(Boolean);
  const name = parts.at(-1) ?? relativePath;
  return nativeFormat && isOneNoteFormat(nativeFormat) ? name.replace(/\.onepage$/i, "") : name;
}

/** A title as a file can carry it: "Energy: what is ATP?" is saved as "Energy - what is ATP". */
export function fileStemOf(title: string) {
  return title
    .replace(/[?*]/g, "")
    .replace(/"/g, "'")
    .replace(/:(?=\s)/g, " -")
    .replace(/[<>:/\\|\u0000-\u001f]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/[. ]+$/g, "")
    .trim();
}

/**
 * What a file-backed work is called where it is open. Its own title, as the
 * person wrote it, until the file is renamed somewhere else (in the Library,
 * on the computer): then the file's name. "Essay (2).docx" is still "Essay".
 */
export function openTitleOf(title: string, listedName: string, nativeFormat?: string) {
  if (!nativeFormat) return title;
  const extension = `.${nativeFormat.toLowerCase()}`;
  const listed = listedName.toLowerCase().endsWith(extension) ? listedName.slice(0, -extension.length) : listedName;
  const own = fileStemOf(title);
  return !listed.trim() || listed === own || listed === title || listed.replace(/ \(\d+\)$/, "") === own ? title : listed;
}
