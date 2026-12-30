import { embedSections, embedShown, embedSize, shownSections, type EmbedSection } from "../../../../shared/embed-sections";

/*
 * What of a work an embed shows, and how big, read in one place from the
 * embed's own data. Every export asks here, so a new way of choosing a part
 * (a range of cells, a graph, one card) or a size reaches all of them at once.
 */

export type EmbedPart = {
  /** The parts drawn, in order; empty when the work has only one. */
  sections: EmbedSection[];
  /** The reader steps through the parts here; on paper only the first stands. */
  stepped: number;
  /** Cells of a sheet, with its name when it was said ("Results!A1:C9"). */
  range?: string;
  /** One graph of a sheet, by its id or its title. */
  chart?: string;
  /** The size it was given, in the page's own pixels. */
  width?: number;
  height?: number;
};

export function embedPart(embed: { displayPreferences?: unknown; source?: { blueprintKey?: string } }, content: unknown): EmbedPart {
  const shown = embedShown(embed.displayPreferences);
  const type = embed.source?.blueprintKey ?? "";
  // A file's pages are only known by opening it, so the ones chosen are kept by number.
  if (type === "resource") return { sections: shown.sections.map((id) => ({ id, name: `Page ${id}` })), stepped: 0, ...embedSize(embed.displayPreferences) };
  const { sections, step } = shownSections(embedSections(type, content), shown);
  const { range, chart } = shown;
  return {
    sections: step ? sections.slice(0, 1) : sections,
    // One graph or range is all it was asked to show.
    stepped: step && !range && !chart ? sections.length : 0,
    ...(range ? { range } : {}),
    ...(chart ? { chart } : {}),
    ...embedSize(embed.displayPreferences),
  };
}
