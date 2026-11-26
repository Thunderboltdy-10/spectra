import { ToolInputError } from "../types";

/* Which of an embedded artifact's parts show, as every embedding tool takes it. */

export type EmbedShowArgs = { show?: "one" | "all"; sections?: string[] };

export const embedShowProperties = {
  show: {
    type: "string",
    enum: ["one", "all"],
    description: "For an artifact of several parts (pages, slides, cards, questions, sheets, document sections): one (the default) shows one at a time with a stepper; all shows every part in order.",
  },
  sections: {
    type: "array",
    items: { type: "string" },
    description: "Show only these parts, in this order, by name, id or number (\"2\"). Takes the place of show.",
  },
};

export function parseEmbedShow(raw: Record<string, unknown>): EmbedShowArgs {
  const { show, sections } = raw;
  if (show !== undefined && show !== null && show !== "one" && show !== "all") throw new ToolInputError("show must be one or all.");
  if (sections !== undefined && sections !== null && !Array.isArray(sections)) throw new ToolInputError("sections must be a list of names, ids or numbers.");
  const named = (Array.isArray(sections) ? sections : [])
    .map((entry) => (typeof entry === "number" ? String(entry) : typeof entry === "string" ? entry.trim() : ""))
    .filter(Boolean)
    .map((entry) => entry.slice(0, 200));
  if (named.length > 60) throw new ToolInputError("Name at most 60 sections.");
  return { ...(show === "one" || show === "all" ? { show } : {}), ...(named.length ? { sections: named } : {}) };
}
