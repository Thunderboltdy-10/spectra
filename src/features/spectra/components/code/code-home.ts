import { createContext, useContext } from "react";
import { CODE_AVAILABLE } from "../../code/projects/available";
import type { CodeContent, CodeFile } from "../../code/model";

/*
 * A code project has two homes. The Library shows what it is: what it makes,
 * its README, or the file someone chose. The Code page shows what it is made
 * of. Until this Spectra has a Code page, the code stays where it was.
 */
export type CodeHome = "library" | "code";

export const CodeHomeContext = createContext<CodeHome>(CODE_AVAILABLE ? "library" : "code");
export const useCodeHome = () => useContext(CodeHomeContext);

export type Face = { is: "made" } | { is: "file"; file: CodeFile } | { is: "folder" } | { is: "nothing" };

const README = /^readme(\.(md|markdown|txt))?$/i;

/** What the Library shows of a project. */
export function faceOf(content: CodeContent): Face {
  if (content.project) return { is: "folder" };
  const chosen = content.shows ? content.files.find((file) => file.path === content.shows) : undefined;
  const makes = (content.runtime === "browser" || content.runtime === "react") && content.visualisation.enabled !== false;
  // The page it makes is shown running, also when it was chosen by name.
  if (chosen && !(makes && chosen.id === content.entryFileId)) return { is: "file", file: chosen };
  if (makes) return { is: "made" };
  const readme = content.files.find((file) => README.test(file.path) && file.source.trim());
  if (readme) return { is: "file", file: readme };
  // Python draws its charts and prints its answers when it runs.
  if (content.runtime === "python") return { is: "made" };
  return { is: "nothing" };
}

export const readmeIn = (names: readonly string[]) => names.find((name) => README.test(name));
