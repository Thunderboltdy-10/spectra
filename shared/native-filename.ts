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
