import { sheetRange } from "../../../../../../shared/embed-sections";
import { ToolInputError } from "../types";

/* Which of an embedded artifact's parts show, as every embedding tool takes it. */

export type EmbedShowArgs = { show?: "one" | "all"; sections?: string[]; graph?: string; cells?: string };
export type EmbedSizeArgs = { width?: number; height?: number };

export const embedShowProperties = {
  show: {
    type: "string",
    enum: ["one", "all"],
    description: "For an artifact of several parts (pages, slides, cards, questions, sheets, document sections): one (the default) shows one at a time with a stepper; all shows every part in order.",
  },
  sections: {
    type: "array",
    items: { type: "string" },
    description: "Show only these parts, in this order, by name, id or number (\"2\"): one slide, one card, one question, the pages of a PDF by number. Takes the place of show.",
  },
  graph: { type: "string", description: "Of a spreadsheet (an imported Excel file too): only this graph, by its title. It stands there as the graph itself and follows the numbers." },
  cells: { type: "string", description: "Of a spreadsheet: only these cells, as a table, like \"Results!A1:C9\"." },
};

export const embedSizeProperties = {
  width: { type: "number", description: "How wide it stands: on a document's page in pixels (the text is about 640 wide), on a slide in its units (the slide is 1000 wide), on a board in its units." },
  height: { type: "number", description: "How tall, in the same units. Left out, it follows from what it shows." },
};

export function parseEmbedSize(raw: Record<string, unknown>): EmbedSizeArgs {
  const side = (name: "width" | "height") => {
    const value = raw[name];
    if (value === undefined || value === null) return {};
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > 4_000) throw new ToolInputError(`${name} must be a number from 1 to 4000.`);
    return { [name]: Math.round(value) };
  };
  return { ...side("width"), ...side("height") };
}

export function parseEmbedShow(raw: Record<string, unknown>): EmbedShowArgs {
  const { show, sections } = raw;
  if (show !== undefined && show !== null && show !== "one" && show !== "all") throw new ToolInputError("show must be one or all.");
  if (sections !== undefined && sections !== null && !Array.isArray(sections)) throw new ToolInputError("sections must be a list of names, ids or numbers.");
  const named = (Array.isArray(sections) ? sections : [])
    .map((entry) => (typeof entry === "number" ? String(entry) : typeof entry === "string" ? entry.trim() : ""))
    .filter(Boolean)
    .map((entry) => entry.slice(0, 200));
  if (named.length > 60) throw new ToolInputError("Name at most 60 sections.");
  const words = (name: "graph" | "cells") => (typeof raw[name] === "string" ? (raw[name] as string).trim().slice(0, 200) : "");
  const graph = words("graph");
  const cells = words("cells");
  if (graph && cells) throw new ToolInputError("Give graph or cells, not both. Embed it twice to show both.");
  if ((graph || cells) && named.length) throw new ToolInputError("graph and cells take the place of sections.");
  if (cells && !sheetRange(cells)) throw new ToolInputError(`"${cells}" names no cells. Write them as "Results!A1:C9".`);
  if (graph) return { graph };
  if (cells) return { cells };
  return { ...(show === "one" || show === "all" ? { show } : {}), ...(named.length ? { sections: named } : {}) };
}
