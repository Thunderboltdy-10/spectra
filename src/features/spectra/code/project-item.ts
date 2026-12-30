import { normalizeCodeContent } from "./model";

/**
 * What the Library keeps of a project in a folder on a computer: its name and
 * where it is, and nothing that is in it. Its files are read from the folder.
 */
export function projectItemContent(projectId: string, computer: string) {
  const words = `This project is in a folder on ${computer || "a computer"}. Open it on the Code page there.\n`;
  return {
    ...normalizeCodeContent({ runtime: "none", files: [{ id: "about", path: "README.md", source: words }], visualisation: { enabled: false } }),
    project: { id: projectId, computer },
  };
}
export const projectItemSummary = (computer: string) => `In a folder on ${computer || "a computer"}`;
