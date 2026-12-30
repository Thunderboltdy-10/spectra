import { createContext, useContext } from "react";
import { CODE_AVAILABLE } from "../../code/projects/available";
import type { CodeContent, CodeFile } from "../../code/model";

/*
 * Where a code project is shown. The Library shows what it is: its app and its
 * README. The Code page has them in the panel beside its chat: "app" is the
 * app alone, "files" what it is made of. "code" is both in one editor, as it
 * was before this Spectra had a Code page.
 */
export type CodeHome = "library" | "app" | "files" | "code";

export const CodeHomeContext = createContext<CodeHome>(CODE_AVAILABLE ? "library" : "code");
export const useCodeHome = () => useContext(CodeHomeContext);

const README = /^readme(\.(md|markdown|txt))?$/i;

const makesPage = (content: CodeContent) => (content.runtime === "browser" || content.runtime === "react") && content.visualisation.enabled !== false;

/** What there is to read about a project: the file someone chose to show, or its README. */
export function wordsOf(content: CodeContent): CodeFile | null {
  const chosen = content.shows ? content.files.find((file) => file.path === content.shows) : undefined;
  // The page it makes is its app, also when it was chosen by name.
  if (chosen && !(makesPage(content) && chosen.id === content.entryFileId)) return chosen;
  return content.files.find((file) => README.test(file.path) && file.source.trim()) ?? null;
}

/** Whether there is something of it to start here. Python draws its charts and prints its answers when it runs. */
export const runsHere = (content: CodeContent) => !content.project && (makesPage(content) || content.runtime === "python");

export const readmeIn = (names: readonly string[]) => names.find((name) => README.test(name));
