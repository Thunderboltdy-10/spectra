import { MOST_DRAWN, readDrawAnswer, type DrawRequest } from "../../../../../../shared/drawn-pages";
import { imageMime } from "../../../compute/files/image-kind";
import { ToolInputError, type HarnessTool, type HarnessContentPart } from "../types";
import { plural, rememberTitle, requireString, titled, type HarnessSession } from "./shared";
import { lookedAt } from "./looked";
import { typeName } from "./artifacts";

type ViewArgs = { id: string; pages: number[] };

/** What a page of each type is called, and how many show when none are named. */
const PAGES: Record<string, { one: string; first: number }> = {
  document: { one: "page", first: 3 },
  presentation: { one: "slide", first: MOST_DRAWN },
  sheets: { one: "page", first: 2 },
  flashcard_deck: { one: "page", first: 1 },
  quiz: { one: "page", first: 2 },
  code: { one: "page", first: 1 },
};

/** Pixels across: enough to read, and closer when only one or two are looked at. */
const widthFor = (type: string, count: number) => (type === "presentation" ? (count <= 2 ? 1_400 : 900) : count === 1 ? 1_200 : 900);

function pageList(raw: unknown): number[] {
  if (raw === undefined || raw === null || raw === "") return [];
  const pages: number[] = [];
  for (const entry of Array.isArray(raw) ? raw : [raw]) {
    if (typeof entry === "number") pages.push(entry);
    else
      for (const part of String(entry).split(",")) {
        const [, from, to] = /^\s*(\d+)\s*(?:[-–]\s*(\d+))?\s*$/.exec(part) ?? [];
        if (!from) throw new ToolInputError('pages is a list of numbers such as [2, 3], or "2-5".');
        for (let page = Number(from); page <= Number(to ?? from) && pages.length <= MOST_DRAWN; page += 1) pages.push(page);
      }
  }
  const wanted = [...new Set(pages.map(Math.round))].filter((page) => page > 0);
  if (wanted.length > MOST_DRAWN) throw new ToolInputError(`At most ${MOST_DRAWN} pages in one look.`);
  return wanted;
}

/**
 * Looks at an artifact as the person sees it: its slides or pages, drawn on
 * their own device by what an export uses. Text read of it says what is
 * there; this shows whether it fits, overlaps and reads well.
 */
export function viewPagesTool(session: HarnessSession): HarnessTool<ViewArgs> {
  return {
    name: "view_pages",
    description:
      "Look at slides, or the pages of a document, spreadsheet, quiz or deck of cards, as pictures: just as the user sees them, with pictures, graphs and embeds. After making slides or changing how they look, look once and put right what is off: words cut off or too small, things on top of each other, empty space, a picture that doesn't fit. For a document look when its layout matters (pictures, tables, a cover, page breaks). Not after a change of a few words. A whiteboard has view_board.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", description: "The artifact's id." },
        pages: { type: "array", items: { type: "number" }, description: `Which slides or pages, from 1, at most ${MOST_DRAWN}. The first ones when left out; one alone is drawn larger.` },
      },
      required: ["id"],
      additionalProperties: false,
    },
    effect: "read",
    shows: (args) => args.id,
    label: (args) => `Looking at ${titled(session, args.id, "it")}`,
    parse: (raw) => ({ id: requireString(raw, "id", 200), pages: pageList(raw.pages) }),
    execute: async (args, ctx) => {
      if (!session.backend.device) return { ok: false, content: "Pages can't be looked at here." };
      const current = await session.backend.getArtifact(args.id, ctx.signal);
      if (!current) return { ok: false, content: `Nothing the user can open has id "${args.id}". Find it with list_library or search.` };
      rememberTitle(session, current.id, current.title, current.type);
      if (current.type === "whiteboard") return { ok: false, content: `*${current.title}* is a whiteboard: look at it with view_board.` };
      const kind = PAGES[current.type];
      if (!kind) return { ok: false, content: `A ${typeName(current.type)} has no pages to look at; read it with read_artifact.` };
      ctx.relabel?.(`Looking at *${current.title}*`);
      const request: DrawRequest = { artifactId: current.id, title: current.title, kind: current.type, pages: args.pages, first: kind.first, width: widthFor(current.type, args.pages.length || kind.first) };
      const answer = await session.backend.device({ kind: "draw", title: current.title, input: request, reads: [{ title: current.title, id: current.id }], said: ({ answer: came }) => { const drawn = readDrawAnswer(came); return drawn ? `${drawn.pages.length} of ${plural(drawn.of, kind.one)}` : ""; } }, ctx);
      if (!answer.ok) {
        if (answer.why === "later") return { ok: false, content: "", later: true };
        return {
          ok: false,
          content: answer.why === "nobody" ? "Not looked at: that needs a device of the user's with Spectra open, and none is now. What you wrote is saved all the same. Go on from the text read of it, and only mention this if they asked you to look." : answer.message,
          doneLabel: answer.why === "nobody" ? "Couldn't look: no device open" : `Couldn't look at *${current.title}*`,
          ...(answer.ran ? { ran: answer.ran } : {}),
        };
      }
      const drawn = readDrawAnswer(answer.answer);
      // Made on their device: only what is a picture is shown on.
      const pictures = answer.files.slice(0, MOST_DRAWN).flatMap(({ bytes }) => { const mime = imageMime(bytes); return mime === "image/jpeg" || mime === "image/png" ? [`data:${mime};base64,${bytes.toString("base64")}`] : []; });
      if (!drawn || pictures.length !== drawn.pages.length) return { ok: false, content: "The pages came back unreadable. Try once more.", ...(answer.ran ? { ran: answer.ran } : {}) };
      const seen = drawn.pages.map(({ page }) => page);
      const parts = pictures.flatMap((url, index): HarnessContentPart[] => [{ type: "text", text: `${kind.one === "slide" ? "Slide" : "Page"} ${seen[index]}:` }, { type: "image_url", image_url: { url } }]);
      return {
        ok: true,
        content: [
          `*${current.title}* (id ${current.id}): ${kind.one} ${seen.join(", ")} of ${drawn.of}, as the user sees ${seen.length === 1 ? "it" : "them"}.`,
          drawn.of > seen.length && !args.pages.length ? `The others are there by number.` : "",
          ...drawn.notes,
        ].filter(Boolean).join(" "),
        parts,
        doneLabel: `Looked at *${current.title}*${args.pages.length ? `, ${kind.one} ${seen.join(", ")}` : ""}`,
        sources: [{ id: current.id, title: current.title, workId: current.id }],
        ...(await lookedAt(session.backend, `Looked at ${current.title}`, pictures.map((url, index) => ({ title: `${current.title}, ${kind.one} ${seen[index]}`, url })), answer.ran)),
      };
    },
  };
}
